// ─── /api/quant-macro/fx-models ──────────────────────────────────────────────
//
// One read-only payload for the FX Models page:
//   fairValue        BEER-style statistical fair value for the 28 G8 crosses
//   ratesMispricing  FX vs 2Y rate differential mispricing for the 28 crosses
//   policyPaths      market-implied / proxy policy expectations for G8
//   inflation        US TIPS and UK RPI breakevens + 5y5y forwards
//
// Free data only. Missing legs are null (never invented). Always returns 200
// with the error string so the page can show a plain message.

import { NextResponse } from "next/server";
import { getFxValuation } from "@/lib/quant-macro/fair-value";
import { getPolicyPaths } from "@/lib/quant-macro/policy-path";
import { getInflationExpectations } from "@/lib/quant-macro/inflation-expectations";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET() {
  const asof = new Date().toISOString().slice(0, 10);
  try {
    const [valuation, policyPaths, inflation] = await Promise.all([
      getFxValuation(),
      getPolicyPaths(),
      getInflationExpectations(),
    ]);
    return NextResponse.json({
      asof,
      fairValue: valuation.fairValue,
      ratesMispricing: valuation.ratesMispricing,
      policyPaths,
      inflation,
    });
  } catch (e: unknown) {
    return NextResponse.json(
      {
        asof,
        fairValue: { asof, rows: [], notes: [] },
        ratesMispricing: { asof, rows: [], notes: [] },
        policyPaths: null,
        inflation: null,
        error: e instanceof Error ? e.message : "fx-models failed",
      },
      { status: 200 }
    );
  }
}
