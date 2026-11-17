// ── /api/edgelog/session-attribution ────────────────────────────────────────
//
// GET → loads all closed trades and attributes them to one of five ICT-style
//       liquidity kill zones (London Open, NY Open, London Close, Asia
//       Session, Off-hours) by the UTC hour:minute of their entry time.
//       Returns per-session stats (count, win rate, avg R, total P&L, avg
//       hold time) plus best/worst identification.
//
// Query params (optional):
//   • days=0 — filter to trades closed within the last N days. Default 0 = all.
//
// Unauthenticated GET — matches /api/edgelog/analytics. No rate-limiting
// (pure DB read, no upstream HTTP calls).

import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  attributeBySession,
  type SessionTrade,
} from "@/lib/edgelog/session-attribution";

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

    const rows = await db.trade.findMany({
      where,
      select: {
        id: true,
        openTime: true,
        closeTime: true,
        status: true,
        netProfit: true,
        rMultiple: true,
      },
      orderBy: { openTime: "asc" },
    });

    const trades: SessionTrade[] = rows.map((r) => ({
      id: r.id,
      openTime: r.openTime,
      closeTime: r.closeTime,
      status: r.status,
      netProfit: r.netProfit,
      rMultiple: r.rMultiple,
    }));

    const result = attributeBySession(trades);

    return NextResponse.json({ ...result, _source: "live" });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[/api/edgelog/session-attribution] GET failed:", msg);
    return NextResponse.json(
      {
        sessions: [],
        best: "",
        worst: "",
        negativeExpectancy: [],
        summary: "Failed to attribute trades by session.",
        _source: "live",
        error: msg,
      },
      { status: 200 } // 200 so the panel can show the error inline
    );
  }
}
