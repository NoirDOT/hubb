// ─── /api/quant-macro/rates-regime ───────────────────────────────────────────
//
// Front-end regime: 3m2y pricing gap (DGS2 − DGS3MO) vs CPI inflation pace
// (YoY vs 3-month annualised). Descriptive agreement label, not a prediction.

import { NextResponse } from "next/server";
import { getRatesRegime } from "@/lib/quant-macro/rates-regime";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json({ ratesRegime: await getRatesRegime() });
  } catch (e: unknown) {
    return NextResponse.json(
      { ratesRegime: null, error: e instanceof Error ? e.message : "rates-regime failed" },
      { status: 200 }
    );
  }
}
