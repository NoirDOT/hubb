// ─── /api/quant-macro/genius-model ───────────────────────────────────────────
//
// EXPERIMENTAL prototype (for fun, not a signal): walk-forward ridge model of
// next month's 10Y yield change on macro features, with honest out-of-sample
// R² vs a zero-change baseline and feature contributions.

import { NextResponse } from "next/server";
import {
  getGeniusHoldout,
  getGeniusModel,
  getLatestGeniusSnapshot,
} from "@/lib/quant-macro/genius-model";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET() {
  try {
    const [frozen, holdout] = await Promise.all([
      getLatestGeniusSnapshot().catch(() => null),
      getGeniusHoldout().catch(() => null),
    ]);
    if (frozen) {
      const { trainedAt, ...genius } = frozen;
      return NextResponse.json({ genius, trained: true, trainedAt, holdout });
    }
    return NextResponse.json({ genius: await getGeniusModel(), trained: false, trainedAt: null, holdout });
  } catch (e: unknown) {
    return NextResponse.json(
      { genius: null, trained: false, trainedAt: null, holdout: null, error: e instanceof Error ? e.message : "genius-model failed" },
      { status: 200 }
    );
  }
}
