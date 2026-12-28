// ─── /api/quant-macro/nowcast ────────────────────────────────────────────────
//
// US GDPNow growth nowcast (Atlanta Fed via FRED). Read-only; null when the
// FRED series is unavailable — never a substitute published figure.

import { NextResponse } from "next/server";
import { getGrowthNowcast } from "@/lib/quant-macro/nowcast-growth";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json({ nowcast: await getGrowthNowcast() });
  } catch (e: unknown) {
    return NextResponse.json({
      nowcast: null,
      error: e instanceof Error ? e.message : "nowcast failed",
    });
  }
}
