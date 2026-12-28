// ─── /api/quant-macro/uk-real ────────────────────────────────────────────────
//
// UK implied real gilt curve (official BoE daily zip) at 2.5Y/5Y/10Y plus the
// GBP−US 10Y real differential (DFII10). Null when the curve cannot be read.

import { NextResponse } from "next/server";
import { getUkRealCurve } from "@/lib/quant-macro/uk-real";

export const dynamic = "force-dynamic";
export const maxDuration = 90;

export async function GET() {
  try {
    return NextResponse.json({ ukReal: await getUkRealCurve() });
  } catch (e: unknown) {
    return NextResponse.json(
      { ukReal: null, error: e instanceof Error ? e.message : "uk-real failed" },
      { status: 200 }
    );
  }
}
