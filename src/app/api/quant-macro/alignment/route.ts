// ─── /api/quant-macro/alignment ──────────────────────────────────────────────
//
// Alignment check per pair: relative-value lean vs three independent ticks
// (surprise spread, 20d 2Y-gap change, direction-state lean). Verdicts:
// clear (3/3), reduced (2/3), stand aside (≤1 or no lean). Descriptive.

import { NextResponse } from "next/server";
import { getAlignmentReport } from "@/lib/quant-macro/alignment";

export const dynamic = "force-dynamic";
export const maxDuration = 90;

export async function GET() {
  try {
    return NextResponse.json(await getAlignmentReport());
  } catch (e: unknown) {
    return NextResponse.json(
      { rows: [], asof: new Date().toISOString().slice(0, 10), error: e instanceof Error ? e.message : "alignment failed" },
      { status: 200 }
    );
  }
}
