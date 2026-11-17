// ── /api/edgelog/adherence ──────────────────────────────────────────────────
//
// GET → loads all closed trades (with their playbook) + all playbooks, and
//       runs the playbook rule-adherence analysis via computeAdherence().
//
// Query params (optional):
//   • days=0 — filter to trades closed within the last N days. Default 0 = all.
//
// Unauthenticated GET — matches /api/edgelog/analytics. No rate-limiting
// (the route only reads from the DB; no upstream HTTP calls).

import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  computeAdherence,
  type AdherencePlaybook,
  type AdherenceTrade,
} from "@/lib/edgelog/playbook-adherence";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams;
    const days = Math.min(Math.max(parseInt(sp.get("days") || "0", 10) || 0, 0), 365);

    const where: { status: string; closeTime?: { gte: Date } } = { status: "closed" };
    if (days > 0) {
      const since = new Date(Date.now() - days * 86400000);
      where.closeTime = { gte: since };
    }

    const [tradeRows, playbookRows] = await Promise.all([
      db.trade.findMany({
        where,
        select: {
          id: true,
          playbookId: true,
          netProfit: true,
          rMultiple: true,
          status: true,
          mistakes: true,
          rating: true,
          notes: true,
        },
        orderBy: { openTime: "asc" },
      }),
      db.playbook.findMany({
        select: {
          id: true,
          name: true,
          rules: true,
        },
        orderBy: { createdAt: "asc" },
      }),
    ]);

    const trades: AdherenceTrade[] = tradeRows.map((r) => ({
      id: r.id,
      playbookId: r.playbookId,
      netProfit: r.netProfit,
      rMultiple: r.rMultiple,
      status: r.status,
      mistakes: r.mistakes,
      rating: r.rating,
      notes: r.notes,
    }));

    const playbooks: AdherencePlaybook[] = playbookRows.map((p) => ({
      id: p.id,
      name: p.name,
      rules: p.rules,
    }));

    const result = computeAdherence(trades, playbooks);

    return NextResponse.json({ ...result, _source: "live" });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[/api/edgelog/adherence] GET failed:", msg);
    return NextResponse.json(
      {
        playbooks: [],
        summary: "Failed to compute adherence.",
        totals: {
          compliantTrades: 0,
          breakingTrades: 0,
          compliantWinRate: 0,
          breakingWinRate: 0,
          gap: 0,
          unassignedTrades: 0,
        },
        _source: "live",
        error: msg,
      },
      { status: 200 } // 200 so the panel can show the error inline
    );
  }
}
