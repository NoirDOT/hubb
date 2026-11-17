// ── /api/edgelog/excursions ──────────────────────────────────────────────────
//
// GET → loads all closed trades with SL/TP/R-multiple fields, fetches the
//       per-symbol Yahoo Finance daily price history covering the trades'
//       open→close window, and computes MAE/MFE excursions via
//       computeExcursions() in src/lib/edgelog/excursion-analysis.ts.
//
// Query params (optional):
//   • days=90 — load trades whose close time falls within the last N days
//               (default 90, max 365). 0 = all closed trades.
//
// Unauthenticated GET — matches the existing /api/edgelog/analytics pattern.
// Rate-limited at 5/min per IP because each request can fan out to several
// Yahoo Finance fetches (one per distinct symbol in the trade set).

import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { rateLimit } from "@/lib/rate-limit";
import { fetchYahooMulti } from "@/lib/quant-macro/yahoo-fetch";
import {
  computeExcursions,
  type ExcursionBar,
  type ExcursionTrade,
} from "@/lib/edgelog/excursion-analysis";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// ── Symbol normalization (EdgeLog MT4/MT5 symbols → Yahoo tickers) ──────────
//
// The Trade table stores broker-style symbols (EURUSD, XAUUSD, BTCUSD, US30,
// NAS100, etc.) — Yahoo expects EURUSD=X, GC=F, BTC-USD, ^DJI, ^NDX. We
// normalize here. Unknown symbols are silently dropped (the trade is still
// reported with mae=0/mfe=0/maeR=null and counted in `summary.skipped`).

const SYMBOL_TO_YAHOO: Record<string, string> = {
  // FX majors
  EURUSD: "EURUSD=X",
  GBPUSD: "GBPUSD=X",
  USDJPY: "USDJPY=X",
  AUDUSD: "AUDUSD=X",
  USDCAD: "USDCAD=X",
  NZDUSD: "NZDUSD=X",
  USDCHF: "USDCHF=X",
  EURGBP: "EURGBP=X",
  EURJPY: "EURJPY=X",
  GBPJPY: "GBPJPY=X",
  // Metals
  XAUUSD: "GC=F",
  XAGUSD: "SI=F",
  GOLD: "GC=F",
  SILVER: "SI=F",
  // Commodities
  WTI: "CL=F",
  USOIL: "CL=F",
  UKOIL: "BZ=F",
  // Indices
  US30: "^DJI",
  DJI: "^DJI",
  NAS100: "^NDX",
  NDX: "^NDX",
  NASDAQ: "^IXIC",
  SP500: "^GSPC",
  SPX: "^GSPC",
  US500: "^GSPC",
  // Crypto
  BTCUSD: "BTC-USD",
  ETHUSD: "ETH-USD",
};

function resolveYahooTicker(symbol: string): string | null {
  const upper = symbol.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (SYMBOL_TO_YAHOO[upper]) return SYMBOL_TO_YAHOO[upper];
  // Pass-through for already-Yahoo-style tickers (e.g. user typed "GC=F").
  if (symbol.includes("=") || symbol.startsWith("^") || symbol.endsWith("=F")) {
    return symbol;
  }
  return null;
}

export async function GET(req: NextRequest) {
  const ip =
    (req.headers.get("x-forwarded-for") || "").split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "unknown";
  const rl = rateLimit(`get:excursions:${ip}`, 5);
  if (!rl.ok) {
    return NextResponse.json(
      {
        trades: [],
        summary: null,
        recommendations: [],
        _source: "live",
        error: `Rate limit: max 5 requests/minute. Retry in ${Math.ceil(rl.retryAfterMs / 1000)}s.`,
      },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) },
      }
    );
  }

  try {
    const sp = req.nextUrl.searchParams;
    const days = Math.min(Math.max(parseInt(sp.get("days") || "90", 10) || 90, 0), 365);

    // Load closed trades. We include `playbook` so the lib can use it later
    // if needed; the excursion computation itself only needs price-related fields.
    const where: { status: string; closeTime?: { gte: Date } } = { status: "closed" };
    if (days > 0) {
      const since = new Date(Date.now() - days * 86400000);
      where.closeTime = { gte: since };
    }

    const rows = await db.trade.findMany({
      where,
      orderBy: { openTime: "asc" },
    });

    if (rows.length === 0) {
      return NextResponse.json({
        trades: [],
        summary: {
          avgMaeWinners: null,
          avgMaeLosers: null,
          avgMfeWinners: null,
          avgMfeLosers: null,
          prematureStops: { count: 0, tradeIds: [] },
          prematureTargets: { count: 0, tradeIds: [] },
          totalTrades: 0,
          skipped: 0,
        },
        recommendations: [
          "No closed trades in the selected window. Import trades or expand the days filter.",
        ],
        _source: "live",
      });
    }

    // Build the canonical trade list for the lib.
    const trades: ExcursionTrade[] = rows.map((r) => ({
      id: r.id,
      symbol: r.symbol,
      direction: (r.direction === "buy" || r.direction === "sell"
        ? r.direction
        : r.direction === "long" ? "long" : "short") as ExcursionTrade["direction"],
      openPrice: r.openPrice,
      closePrice: r.closePrice,
      sl: r.sl,
      tp: r.tp,
      netProfit: r.netProfit,
      rMultiple: r.rMultiple,
      openTime: r.openTime,
      closeTime: r.closeTime,
      status: r.status,
    }));

    // ── Determine the price fetch window ──────────────────────────────────
    // We need bars covering the earliest openTime to the latest closeTime
    // across all loaded trades. Yahoo fetches by date range, so we compute
    // the union window here.
    let earliestMs = Infinity;
    let latestMs = -Infinity;
    for (const t of trades) {
      const o = new Date(t.openTime).getTime();
      const c = t.closeTime ? new Date(t.closeTime).getTime() : o;
      if (Number.isFinite(o) && o < earliestMs) earliestMs = o;
      if (Number.isFinite(c) && c > latestMs) latestMs = c;
    }
    if (!Number.isFinite(earliestMs)) earliestMs = Date.now() - 90 * 86400000;
    if (!Number.isFinite(latestMs)) latestMs = Date.now();

    // Pad by 1 day on each side so the entry/exit bars are included.
    const period1 = new Date(earliestMs - 86400000);
    const period2 = new Date(latestMs + 86400000);

    // ── Resolve distinct symbols → Yahoo tickers ──────────────────────────
    const symbolToTicker = new Map<string, string>();
    for (const t of trades) {
      if (symbolToTicker.has(t.symbol)) continue;
      const ticker = resolveYahooTicker(t.symbol);
      if (ticker) symbolToTicker.set(t.symbol, ticker);
    }

    // Fetch each ticker's daily bars. Concurrency cap of 5 (matches Yahoo
    // fetchYahooMulti default).
    const tickers = Array.from(new Set(symbolToTicker.values()));
    const tickerToBars = await fetchYahooMulti(tickers, {
      period1,
      period2,
      interval: "1d",
    });

    // Map Yahoo bars → ExcursionBar[], keyed by the original EdgeLog symbol.
    const priceSeries: Record<string, ExcursionBar[]> = {};
    for (const [symbol, ticker] of symbolToTicker) {
      const candles = tickerToBars[ticker] ?? [];
      priceSeries[symbol] = candles
        .filter((c) => Number.isFinite(c.high) && Number.isFinite(c.low))
        .map((c) => ({
          time: c.timestamp * 1000,
          high: c.high,
          low: c.low,
          close: c.close,
        }));
    }

    // ── Compute excursions ───────────────────────────────────────────────
    const result = computeExcursions(trades, priceSeries);

    return NextResponse.json({ ...result, _source: "live" });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[/api/edgelog/excursions] GET failed:", msg);
    return NextResponse.json(
      {
        trades: [],
        summary: null,
        recommendations: [],
        _source: "live",
        error: msg,
      },
      { status: 200 } // 200 so the panel can show the error inline
    );
  }
}
