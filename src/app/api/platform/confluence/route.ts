// ─────────────────────────────────────────────────────────────────────────────
// /api/platform/confluence — Cross-workspace signal synthesis for the Hub.
//
// Joins the 3 independent signal sources (ICT scanner, macro best_pairs, QM
// ideas) and returns the highest-conviction opportunities where 2+ sources
// agree on a directional bias. See src/lib/platform/confluence.ts for the
// scoring logic.
//
// This endpoint never throws — on any error it returns an empty confluences
// array with sourcesAvailable flags set to false so the UI can degrade
// gracefully.
// ─────────────────────────────────────────────────────────────────────────────

import { NextResponse } from "next/server";
import { computeConfluences } from "@/lib/platform/confluence";

export const dynamic = "force-dynamic";
export const revalidate = 60; // cache for 60s — confluences don't change intra-minute

export async function GET() {
  try {
    const result = await computeConfluences();
    return NextResponse.json(result, {
      headers: {
        "Cache-Control": "public, max-age=30, stale-while-revalidate=60",
      },
    });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json(
      {
        confluences: [],
        topDirection: "FLAT",
        totalSignalsScanned: 0,
        generatedAt: new Date().toISOString(),
        sourcesAvailable: {
          ict_scanner: false,
          macro_best_pair: false,
          macro_regime: false,
          quant_mind_ideas: false,
        },
        error: msg,
      },
      { status: 200 } // 200 with empty array — graceful degradation
    );
  }
}
