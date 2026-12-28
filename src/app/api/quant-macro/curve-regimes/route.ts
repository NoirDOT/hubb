// ─── /api/quant-macro/curve-regimes ──────────────────────────────────────────
//
// US curve combinations classified bull/bear steepening/flattening (20d),
// 10Y nominal attribution (real + breakeven), breakevens incl. 5y5y forward,
// and the Fed-funds-minus-CPI restraint gauge vs GDPNow. Free FRED data.

import { NextResponse } from "next/server";
import { getCurveRegimes } from "@/lib/quant-macro/curve-regimes";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json({ curveRegimes: await getCurveRegimes() });
  } catch (e: unknown) {
    return NextResponse.json(
      { curveRegimes: null, error: e instanceof Error ? e.message : "curve-regimes failed" },
      { status: 200 }
    );
  }
}
