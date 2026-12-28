// ─── /api/quant-macro/real-yields ────────────────────────────────────────────
//
// Market-implied real yields: US TIPS curve (DFII5/DFII10) + breakevens with
// 20d/60d changes and the 3Y percentile of the 10Y real yield, paired with
// the BoE UK real curve and the GBP−US 10Y real differential.

import { NextResponse } from "next/server";
import { getRealYieldMonitor } from "@/lib/quant-macro/real-yields-market";

export const dynamic = "force-dynamic";
export const maxDuration = 90;

export async function GET() {
  try {
    return NextResponse.json(await getRealYieldMonitor());
  } catch (e: unknown) {
    return NextResponse.json(
      { asof: new Date().toISOString().slice(0, 10), us: null, uk: null, notes: [], sources: [], error: e instanceof Error ? e.message : "real-yields failed" },
      { status: 200 }
    );
  }
}
