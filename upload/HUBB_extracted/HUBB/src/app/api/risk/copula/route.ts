// ── /api/risk/copula ──────────────────────────────────────────────────────
//
// GET → loads daily returns for a curated set of "major" assets (FX majors +
//       equity index + gold + WTI), fits the specified copula type, and
//       returns per-pair tail-dependency coefficients + a portfolio
//       diversification score.
//
//       Returns: { pairs, copulaType, avgUpperTail, avgLowerTail,
//                  diversificationScore, recommendation, assets, n, _source }
//
// Query params (optional):
//   • type=gaussian  — "gaussian" | "student_t" | "clayton". Default "gaussian".
//   • days=90        — lookback window. Default 90, max 365, min 30.
//
// The default asset set is the same set used by the intermarket-correlation
// route (DXY, gold, WTI, VIX, S&P 500) PLUS three FX majors (EURUSD, GBPUSD,
// USDJPY) — these cover the typical macro book of an FX-first quant desk.
//
// Unauthenticated GET — matches /api/quant-macro/intermarket-correlation.
// Rate-limited at 10/min per IP since the route fires up to 8 upstream Yahoo
// fetches on a cold cache.

import { NextRequest, NextResponse } from "next/server";
import { rateLimit } from "@/lib/rate-limit";
import { fetchYahooCandles } from "@/lib/quant-macro/yahoo-fetch";
import {
  fitCopula,
  tailDependency,
  portfolioDiversificationScore,
  type CopulaType,
} from "@/lib/risk/copula";

export const dynamic = "force-dynamic";
export const revalidate = 300; // 5 min — Yahoo quotes don't change fast enough to refetch every request

// ── Asset registry ────────────────────────────────────────────────────────

interface AssetDef {
  key: string;
  label: string;
  ticker: string;
}

const ASSETS: AssetDef[] = [
  { key: "EURUSD", label: "EUR/USD", ticker: "EURUSD=X" },
  { key: "GBPUSD", label: "GBP/USD", ticker: "GBPUSD=X" },
  { key: "USDJPY", label: "USD/JPY", ticker: "USDJPY=X" },
  { key: "DXY", label: "US Dollar Index", ticker: "DX-Y.NYB" },
  { key: "GOLD", label: "Gold (GC=F)", ticker: "GC=F" },
  { key: "WTI", label: "WTI Crude (CL=F)", ticker: "CL=F" },
  { key: "VIX", label: "VIX", ticker: "^VIX" },
  { key: "SPX", label: "S&P 500", ticker: "^GSPC" },
];

// ── Helpers ────────────────────────────────────────────────────────────────

/** Convert Yahoo candles → daily log-returns keyed by asset. */
async function loadReturns(
  days: number
): Promise<{ returns: Record<string, number[]>; assetsUsed: string[] }> {
  const period2 = new Date();
  // Pad by 7 days on each side so we still get a full `days` of returns
  // after weekend/holiday gaps align across assets.
  const period1 = new Date(period2.getTime() - (days + 7) * 86_400_000);

  const fetched = await Promise.all(
    ASSETS.map(async (def) => {
      try {
        const candles = await fetchYahooCandles(def.ticker, {
          period1,
          period2,
          interval: "1d",
        });
        return { def, candles };
      } catch {
        return { def, candles: [] };
      }
    })
  );

  const returns: Record<string, number[]> = {};
  for (const { def, candles } of fetched) {
    const closes = candles
      .filter((c) => Number.isFinite(c.close) && c.close > 0)
      .map((c) => c.close);
    if (closes.length < 30) continue; // need at least 30 closes for a meaningful fit
    const ret: number[] = [];
    for (let i = 1; i < closes.length; i++) {
      const prev = closes[i - 1];
      const curr = closes[i];
      if (prev > 0 && curr > 0) {
        ret.push(Math.log(curr / prev));
      }
    }
    if (ret.length >= 30) {
      returns[def.key] = ret;
    }
  }

  return { returns, assetsUsed: Object.keys(returns) };
}

// ── GET handler ────────────────────────────────────────────────────────────

export async function GET(req: NextRequest) {
  const ip =
    (req.headers.get("x-forwarded-for") || "").split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "unknown";
  const rl = rateLimit(`get:risk-copula:${ip}`, 10);
  if (!rl.ok) {
    return NextResponse.json(
      {
        pairs: [],
        copulaType: "gaussian",
        avgUpperTail: 0,
        avgLowerTail: 0,
        diversificationScore: 100,
        recommendation: `Rate limit: max 10 requests/minute. Retry in ${Math.ceil(rl.retryAfterMs / 1000)}s.`,
        assets: [],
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
  const days = Math.min(Math.max(parseInt(sp.get("days") || "90", 10) || 90, 30), 365);
  const typeRaw = (sp.get("type") || "gaussian").toLowerCase();
  const copulaType: CopulaType =
    typeRaw === "student_t" || typeRaw === "clayton" ? typeRaw : "gaussian";

  try {
    const { returns, assetsUsed } = await loadReturns(days);

    if (Object.keys(returns).length < 2) {
      return NextResponse.json(
        {
          pairs: [],
          copulaType,
          avgUpperTail: 0,
          avgLowerTail: 0,
          diversificationScore: 100,
          recommendation:
            "No Yahoo price data available for the requested assets. Check network access to query1.finance.yahoo.com.",
          assets: [],
          n: 0,
          _source: "live",
          error: "No Yahoo price data available — at least 2 assets required.",
        },
        { status: 503 }
      );
    }

    const copulaResult = fitCopula(returns, copulaType);
    const tailDep = tailDependency(copulaResult);
    const divScore = portfolioDiversificationScore(copulaResult);

    return NextResponse.json({
      ...copulaResult,
      tailDependency: tailDep,
      diversification: divScore,
      assets: assetsUsed,
      days,
      _source: "live",
    });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[/api/risk/copula] GET failed:", msg);
    return NextResponse.json(
      {
        pairs: [],
        copulaType,
        avgUpperTail: 0,
        avgLowerTail: 0,
        diversificationScore: 100,
        recommendation: "Failed to fit copula.",
        assets: [],
        n: 0,
        _source: "live",
        error: msg,
      },
      { status: 200 } // 200 so the panel can show the error inline
    );
  }
}
