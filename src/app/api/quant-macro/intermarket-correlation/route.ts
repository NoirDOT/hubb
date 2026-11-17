// ── /api/quant-macro/intermarket-correlation ──────────────────────────────
//
// GET → computes the Pearson correlation matrix across the 6 default
//       intermarket assets (real yields, DXY, gold, WTI, VIX, S&P 500) over
//       the last N days, plus a stability matrix (std dev of rolling 30-day
//       correlations).
//
// Query params (optional):
//   • days=30  — lookback window (default 30, max 365).
//                Set days ≥ 90 to get a meaningful stability signal.
//
// Unauthenticated GET — matches yield-curve / intermarket-ratios. Rate-limited
// at 10/min per IP since the route fires up to 6 upstream HTTP fetches
// (5 Yahoo + 1 FRED) on a cold cache.

import { NextRequest, NextResponse } from "next/server";
import { rateLimit } from "@/lib/rate-limit";
import {
  computeCorrelationMatrix,
  DEFAULT_INTERMARKET_ASSETS,
} from "@/lib/quant-macro/intermarket-correlation";

export const dynamic = "force-dynamic";
export const revalidate = 300; // 5 min — underlying FRED cache is 24h

export async function GET(req: NextRequest) {
  const ip =
    (req.headers.get("x-forwarded-for") || "").split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "unknown";
  const rl = rateLimit(`get:intermarket-corr:${ip}`, 10);
  if (!rl.ok) {
    return NextResponse.json(
      {
        assets: [],
        labels: [],
        matrix: [],
        significant: [],
        strength: [],
        stability: [],
        n: 0,
        _source: "live",
        error: `Rate limit: max 10 requests/minute. Retry in ${Math.ceil(rl.retryAfterMs / 1000)}s.`,
      },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) },
      }
    );
  }

  const sp = req.nextUrl.searchParams;
  const days = Math.min(Math.max(parseInt(sp.get("days") || "30", 10) || 30, 5), 365);

  try {
    const result = await computeCorrelationMatrix(DEFAULT_INTERMARKET_ASSETS, days);
    if (result.assets.length === 0) {
      return NextResponse.json(
        {
          ...result,
          _source: "live",
          error:
            "No intermarket price data available — Yahoo Finance + FRED both failed. Check FRED_API_KEY and network access.",
        },
        { status: 503 }
      );
    }
    return NextResponse.json({ ...result, _source: "live" });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[/api/quant-macro/intermarket-correlation] GET failed:", msg);
    return NextResponse.json(
      {
        assets: [],
        labels: [],
        matrix: [],
        significant: [],
        strength: [],
        stability: [],
        n: 0,
        _source: "live",
        error: msg,
      },
      { status: 200 }
    );
  }
}
