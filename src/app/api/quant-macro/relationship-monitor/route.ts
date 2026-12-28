// ─── /api/quant-macro/relationship-monitor ───────────────────────────────────
//
// The implications map made measurable: gold vs real yields, USDJPY vs the
// US−JP 10Y spread, EURUSD vs OAT−Bund, USDCAD vs crude, S&P vs HY spreads,
// GBPUSD vs gilts, AUDUSD vs China GDP. Each leg z-scored on its own 3Y
// history; state = stretched / aligned / quiet / insufficient.

import { NextResponse } from "next/server";
import { getRelationshipMonitor } from "@/lib/quant-macro/relationship-monitor";

export const dynamic = "force-dynamic";
export const maxDuration = 90;

export async function GET() {
  try {
    return NextResponse.json({ asof: new Date().toISOString(), rows: await getRelationshipMonitor() });
  } catch (e: unknown) {
    return NextResponse.json(
      { asof: new Date().toISOString(), rows: [], error: e instanceof Error ? e.message : "relationship-monitor failed" },
      { status: 200 }
    );
  }
}
