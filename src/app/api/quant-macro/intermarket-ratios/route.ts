import { NextResponse } from "next/server";
import { fetchIntermarketRatios } from "@/lib/quant-macro/intermarket-ratios";

export const dynamic = "force-dynamic";
export const revalidate = 900; // 15 minutes

export async function GET() {
  try {
    const ratios = await fetchIntermarketRatios();

    if (!ratios.length) {
      // All upstream fetches failed (likely Yahoo rate-limit in sandbox).
      // Return a 503 so the UI shows the retry state rather than an empty grid.
      return NextResponse.json(
        {
          ratios: [],
          _source: "live",
          error: "No ratio data available — upstream fetches failed.",
        },
        { status: 503 }
      );
    }

    return NextResponse.json({
      ratios,
      _source: "live",
      timestamp: new Date().toISOString(),
    });
  } catch (e: unknown) {
    return NextResponse.json(
      {
        ratios: [],
        _source: "live",
        error: (e instanceof Error ? e.message : "Intermarket ratios fetch failed"),
      },
      { status: 500 }
    );
  }
}
