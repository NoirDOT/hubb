// ─── /api/fractal/v2-year-round ─────────────────────────────────────────────
//
// GET — returns the full Year-Round Investment Framework v2 catalog:
//   • 6 base strategies with metrics
//   • 18 portfolio variations (6 variations × 3 account types) with gates
//   • 12 chart URLs
//   • Latest daily signals (CSV + JSON URLs)
//   • PDF report link
//   • 3 MQL5 EA download links
//   • Dashboard HTML link
//
// The catalog is built server-side by reading static JSON files from
// /public/v8-backtest-lab/v2-year-round/data/. No DB writes; pure read.

import { NextResponse } from "next/server";
import { getV2YearRoundCatalog } from "@/lib/fractal/v2-year-round-gallery";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const catalog = getV2YearRoundCatalog();
    return NextResponse.json({ ...catalog, _source: "static" });
  } catch (e: unknown) {
    return NextResponse.json(
      {
        error: e instanceof Error ? e.message : String(e),
        strategies: [],
        portfolios: [],
        charts: [],
        _source: "static",
      },
      { status: 500 }
    );
  }
}
