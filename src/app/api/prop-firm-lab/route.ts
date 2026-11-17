// ─── /api/prop-firm-lab ─────────────────────────────────────────────────────
//
// GET — returns the full Prop Firm Strategy Bundle catalog:
//   • 8 phases/audits (Phase 1-5 + HORC + ChartFanatics-HMM + Passing Portfolio)
//   • 6 PDF reports
//   • 9+ MQL5 EAs (categorized: passing / phase4 / reference)
//   • 11 Python scripts
//   • Total cells tested: 9,984
//   • Passing portfolio headline metrics

import { NextResponse } from "next/server";
import { getPropFirmCatalog } from "@/lib/prop-firm/gallery";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const catalog = getPropFirmCatalog();
    return NextResponse.json({ ...catalog, _source: "static" });
  } catch (e: unknown) {
    return NextResponse.json(
      {
        error: e instanceof Error ? e.message : String(e),
        phases: [],
        reports: [],
        eas: [],
        pythonScripts: [],
        totalCellsTested: 0,
        passingPortfolio: null,
        _source: "static",
      },
      { status: 500 }
    );
  }
}
