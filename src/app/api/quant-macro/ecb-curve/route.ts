// ─── /api/quant-macro/ecb-curve ──────────────────────────────────────────────
//
// ECB euro-area AAA spot curve (official SDMX YC dataset, free, no key):
// spot tenors + curve-implied changes vs 3M. Govt-spot proxy for the €STR
// OIS path — labelled as such, never presented as OIS itself.

import { NextResponse } from "next/server";
import { getEcbCurve } from "@/lib/quant-macro/ecb-curve";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json({ ecbCurve: await getEcbCurve() });
  } catch (e: unknown) {
    return NextResponse.json(
      { ecbCurve: null, error: e instanceof Error ? e.message : "ecb-curve failed" },
      { status: 200 }
    );
  }
}
