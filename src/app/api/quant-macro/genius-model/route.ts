// ─── /api/quant-macro/genius-model ───────────────────────────────────────────
//
// EXPERIMENTAL prototype (for fun, not a signal): walk-forward ridge model of
// next month's 10Y yield change on macro features, with honest out-of-sample
// R² vs a zero-change baseline and feature contributions.

import { NextResponse } from "next/server";
import { getGeniusModel, getGeniusHoldout } from "@/lib/quant-macro/genius-model";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET() {
  try {
    const [genius, holdout] = await Promise.all([
      getGeniusModel(),
      getGeniusHoldout().catch(() => null),
    ]);
    return NextResponse.json({ genius, holdout });
  } catch (e: unknown) {
    return NextResponse.json(
      { genius: null, holdout: null, error: e instanceof Error ? e.message : "genius-model failed" },
      { status: 200 }
    );
  }
}
