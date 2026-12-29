// ─── /api/quant-macro/usd-factor ─────────────────────────────────────────────
//
// Per-pair dollar factor: beta, share of variance explained (r2) and the
// stacked measurement on the trader's core pairs. Read-only; thin history
// leaves nulls, never invented numbers.

import { NextResponse } from "next/server";
import { getUsdFactorReport } from "@/lib/quant-macro/usd-factor";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    const report = await getUsdFactorReport();
    return NextResponse.json(report);
  } catch (e: unknown) {
    return NextResponse.json(
      {
        asof: new Date().toISOString().slice(0, 10),
        windowDays: 60,
        usdMove1dPct: null,
        rows: [],
        stacked: null,
        sources: [],
        error: e instanceof Error ? e.message : "usd-factor failed",
      },
      { status: 200 }
    );
  }
}
