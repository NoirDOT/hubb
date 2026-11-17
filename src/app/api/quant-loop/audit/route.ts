// ─── GET /api/quant-loop/audit — Trade audit stats (live-vs-backtest gap) ───
//
// Query params:
//   ?limit=100  — max rows to aggregate over (default 100)
//
// Returns: AuditStats (see src/lib/quant-loop/twin-replay.ts)
//
// POST: Trigger an audit backfill (audit all unaudited closed trades)

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { auditAllUnauditedTrades, getAuditStats } from "@/lib/quant-loop/twin-replay";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(req: NextRequest) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  try {
    const url = new URL(req.url);
    const limit = parseInt(url.searchParams.get("limit") ?? "100", 10);
    const stats = await getAuditStats(limit);
    return NextResponse.json(stats);
  } catch (e: unknown) {
    console.error("[/api/quant-loop/audit] GET failed:", e);
    return NextResponse.json(
      { error: (e instanceof Error ? e.message : "Audit query failed") },
      { status: 500 }
    );
  }
}

export async function POST() {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  try {
    const audited = await auditAllUnauditedTrades();
    return NextResponse.json({ audited, ok: true });
  } catch (e: unknown) {
    console.error("[/api/quant-loop/audit] POST failed:", e);
    return NextResponse.json(
      { error: (e instanceof Error ? e.message : "Audit backfill failed") },
      { status: 500 }
    );
  }
}
