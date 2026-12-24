// ─── /api/quant-macro/surprise-index ─────────────────────────────────────────
//
// Decayed 30-day surprise momentum per currency (-1..+1), built from stored
// QmEvent surprises. One kind per currency (consensus preferred, proxy
// labelled); unit-unsure events contribute sign only. Read-only.

import { NextResponse } from "next/server";
import { getSurpriseMomentumIndex } from "@/lib/quant-macro/surprise-index";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const indices = await getSurpriseMomentumIndex();
    return NextResponse.json({
      generatedAt: new Date().toISOString(),
      windowDays: 30,
      halfLifeDays: 10,
      indices,
    });
  } catch (e: unknown) {
    return NextResponse.json(
      {
        generatedAt: new Date().toISOString(),
        indices: [],
        error: e instanceof Error ? e.message : "surprise-index failed",
      },
      { status: 200 }
    );
  }
}
