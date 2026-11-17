// ─── GET /api/quant-loop/quantmind-ideas — Fresh QuantMind ideas for QuantLoop ──
//
// Query params:
//   ?regime=RISK_OFF        — filter by regime
//   ?family=mean_reversion  — filter by mechanism family
//   ?minConfidence=0.6      — minimum confidence threshold
//   ?limit=10               — max ideas to return
//
// Returns: { ideas, totalAvailable, filteredBy }

import { NextRequest, NextResponse } from "next/server";
import { getFreshIdeas } from "@/lib/quant-loop/quant-mind-bridge";
import type { MechanismFamily, RegimeLabel } from "@/lib/quant-loop/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const url = new URL(req.url);
    const regimeLabel = url.searchParams.get("regime") as RegimeLabel | null;
    const targetFamily = url.searchParams.get("family") as MechanismFamily | null;
    const minConfidence = parseFloat(url.searchParams.get("minConfidence") ?? "0.6");
    const limit = parseInt(url.searchParams.get("limit") ?? "10", 10);

    const result = await getFreshIdeas({
      minConfidence,
      regimeLabel: regimeLabel ?? undefined,
      targetFamily: targetFamily ?? undefined,
      limit,
      excludeUsed: true,
    });

    return NextResponse.json(result);
  } catch (e: unknown) {
    console.error("[/api/quant-loop/quantmind-ideas] failed:", e);
    return NextResponse.json(
      { error: (e instanceof Error ? e.message : "Failed to fetch QuantMind ideas") },
      { status: 500 }
    );
  }
}
