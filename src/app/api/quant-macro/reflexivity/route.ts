// ─── /api/quant-macro/reflexivity ────────────────────────────────────────────
//
// Rolling 20d vs 60d correlations between linked markets (stored daily bars):
// flip/shift reads flag reflexive regime changes. Descriptive only.

import { NextResponse } from "next/server";
import { getReflexivityReport } from "@/lib/quant-macro/reflexivity";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    return NextResponse.json({ rows: await getReflexivityReport() });
  } catch (e: unknown) {
    return NextResponse.json(
      { rows: [], error: e instanceof Error ? e.message : "reflexivity failed" },
      { status: 200 }
    );
  }
}
