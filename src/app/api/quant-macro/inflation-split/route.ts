// ─── /api/quant-macro/inflation-split ────────────────────────────────────────
//
// Heuristic demand/supply split of current US inflation pressure: WTI 3-month
// change (supply) vs unemployment 6-month change (demand). Descriptive label
// with both inputs shown; thresholds stated in inflation-split.ts.

import { NextResponse } from "next/server";
import { getInflationSplit } from "@/lib/quant-macro/inflation-split";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json({ inflationSplit: await getInflationSplit() });
  } catch (e: unknown) {
    return NextResponse.json(
      { inflationSplit: null, error: e instanceof Error ? e.message : "inflation-split failed" },
      { status: 200 }
    );
  }
}
