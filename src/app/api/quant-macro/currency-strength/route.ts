import { NextResponse } from "next/server";
import { getCurrencyStrengthFromBars } from "@/lib/quant-macro/currency-strength";

export const dynamic = "force-dynamic";

// Spot-based currency strength from stored QmPriceBar daily closes (all 28
// G8 crosses). Each currency is the average signed move against the other 7.
// Uses only stored bars, so it is as fresh as the last daily price sync.
export async function GET() {
  try {
    const rows = await getCurrencyStrengthFromBars();
    return NextResponse.json({ rows, generatedAt: new Date().toISOString() });
  } catch (e: unknown) {
    return NextResponse.json(
      { rows: [], error: e instanceof Error ? e.message : String(e) },
      { status: 500 }
    );
  }
}
