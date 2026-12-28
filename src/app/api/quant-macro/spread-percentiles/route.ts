// ─── /api/quant-macro/spread-percentiles ─────────────────────────────────────
//
// Percentile position of yield levels and differentials: US 2Y/10Y daily 1Y
// percentile + 28-cross 10Y differential percentiles (OECD monthly legs).
// Read-only; missing legs are null, never invented.

import { NextResponse } from "next/server";
import { getSpreadPercentiles } from "@/lib/quant-macro/spread-percentiles";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    return NextResponse.json(await getSpreadPercentiles());
  } catch (e: unknown) {
    return NextResponse.json(
      { asof: new Date().toISOString().slice(0, 10), us: { y2: null, y10: null }, pairs: [], sources: [], error: e instanceof Error ? e.message : "spread-percentiles failed" },
      { status: 200 }
    );
  }
}
