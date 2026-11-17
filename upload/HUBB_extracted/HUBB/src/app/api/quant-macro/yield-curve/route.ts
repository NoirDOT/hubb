import { NextResponse } from "next/server";
import { fetchYieldCurve } from "@/lib/quant-macro/yield-curve";

export const dynamic = "force-dynamic";
export const revalidate = 900; // 15 min

export async function GET() {
  // Detect missing FRED_API_KEY up front so we can return a structured
  // "keyMissing" response instead of a generic 500-style error.
  // The YieldCurvePage UI checks for `keyMissing` and renders a config
  // card with a link to obtain a FRED API key.
  const fredKey = process.env.FRED_API_KEY;
  if (!fredKey) {
    return NextResponse.json({
      keyMissing: true,
      error: "FRED_API_KEY environment variable is not set. Yield curve data cannot be fetched.",
      _source: "live",
      curve: [],
      spread_2y10y: null,
      spread_3m10y: null,
      spread_2y30y: null,
      is_inverted: false,
      date: "",
      history: [],
    });
  }

  try {
    const snapshot = await fetchYieldCurve();
    return NextResponse.json({ ...snapshot, _source: "live", keyMissing: false });
  } catch (e: unknown) {
    // Return 200 with error field so the UI can show a graceful message
    // instead of crashing. The YieldCurvePage checks for the `error` field.
    return NextResponse.json({
      error: (e instanceof Error ? e.message : "Failed to fetch yield curve data"),
      _source: "live",
      keyMissing: false,
      rates: {},
      spread: null,
      inverted: false,
      lastUpdated: null,
    });
  }
}
