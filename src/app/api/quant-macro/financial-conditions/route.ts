// ─── /api/quant-macro/financial-conditions ───────────────────────────────────
//
// Per-currency financial-conditions impulse index v0: z of the 3m policy-rate
// change and the 3m 10Y-yield change (US daily, others OECD monthly), plus
// mean basket FX vol from stored bars as context.

import { NextResponse } from "next/server";
import { getFinancialConditions } from "@/lib/quant-macro/financial-conditions";

export const dynamic = "force-dynamic";
export const maxDuration = 90;

export async function GET() {
  try {
    return NextResponse.json(await getFinancialConditions());
  } catch (e: unknown) {
    return NextResponse.json(
      { asof: new Date().toISOString().slice(0, 10), rows: [], sources: [], error: e instanceof Error ? e.message : "financial-conditions failed" },
      { status: 200 }
    );
  }
}
