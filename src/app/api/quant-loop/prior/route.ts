// ─── GET /api/quant-loop/prior — Search prior heatmap data ──────────────────
//
// Query params:
//   ?regime=RISK_OFF  — filter by regime (default: return all)
//
// Returns: { priors: SearchPrior[] }

import { NextRequest, NextResponse } from "next/server";
import { getAllPriors, getPriorsForRegime } from "@/lib/quant-loop/thompson-sampler";
import type { RegimeLabel } from "@/lib/quant-loop/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const url = new URL(req.url);
    const regime = url.searchParams.get("regime") as RegimeLabel | null;

    const priors = regime
      ? await getPriorsForRegime(regime)
      : await getAllPriors();

    return NextResponse.json({ priors });
  } catch (e: unknown) {
    console.error("[/api/quant-loop/prior] failed:", e);
    return NextResponse.json(
      { error: (e instanceof Error ? e.message : "Prior query failed") },
      { status: 500 }
    );
  }
}
