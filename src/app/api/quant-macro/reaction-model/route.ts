// ─── /api/quant-macro/reaction-model ─────────────────────────────────────────
//
// Reaction model v0 (experimental): conditional +1d direction hit rates by
// surprise sign × regime stance (shrunk), walk-forward scored vs baselines.
// Read-only; empty buckets when stored history is too thin — never invented.

import { NextResponse } from "next/server";
import { getReactionModel } from "@/lib/quant-macro/reaction-model";

export const dynamic = "force-dynamic";
export const maxDuration = 90;

export async function GET() {
  try {
    return NextResponse.json({ reactionModel: await getReactionModel() });
  } catch (e: unknown) {
    return NextResponse.json(
      { reactionModel: null, error: e instanceof Error ? e.message : "reaction-model failed" },
      { status: 200 }
    );
  }
}
