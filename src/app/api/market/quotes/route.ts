/**
 * GET /api/market/quotes
 * ----------------------
 * Live ticker-tape quote feed. Returns price + daily change for a curated
 * list of ~19 instruments (forex majors, indices, metals, commodities, crypto).
 *
 * Strategy:
 *  - Uses Yahoo Finance v8 chart API with `interval=1d&range=2d` — this gives
 *    `meta.regularMarketPrice` (current) and `meta.chartPreviousClose` (prior
 *    session close) which we use to compute change & changePercent.
 *  - One HTTP request per symbol, batched via `Promise.all` with a 15s
 *    per-symbol timeout. Failures are silently dropped (we just return what
 *    we have rather than 500-ing the whole tape).
 *  - Result is cached in module-scope memory for 60s (stale-while-revalidate).
 *    If a request hits while a fetch is in-flight, it gets the stale cache
 *    immediately and the new fetch refreshes in the background.
 *
 * Response shape:
 *   {
 *     quotes: [{
 *       symbol:          string,   // friendly key, e.g. "EURUSD"
 *       displaySymbol:   string,   // human label, e.g. "EUR/USD"
 *       name:            string,   // long name, e.g. "Euro / US Dollar"
 *       price:           number,
 *       change:          number,
 *       changePercent:   number,
 *       currency:        string,
 *       category:        "forex" | "index" | "metal" | "commodity" | "crypto"
 *     }],
 *     fetchedAt: string  // ISO timestamp
 *   }
 */

import { NextResponse } from "next/server";

/* ── Types ─────────────────────────────────────────────────────────────── */

export interface TickerQuote {
  symbol: string;
  displaySymbol: string;
  name: string;
  price: number;
  change: number;
  changePercent: number;
  currency: string;
  category: "forex" | "index" | "metal" | "commodity" | "crypto";
}

interface QuoteResponse {
  quotes: TickerQuote[];
  fetchedAt: string;
  source: "cache" | "live";
}

/* ── Symbol catalogue ────────────────────────────────────────────────────
 * Curated list of ~19 instruments spanning forex majors, indices, metals,
 * commodities, and crypto. `yahoo` is the v8 chart ticker, `displaySymbol`
 * is the friendly short label shown in the tape, `name` is the long form.
 */

interface CatalogEntry {
  symbol: string;
  yahoo: string;
  displaySymbol: string;
  name: string;
  category: TickerQuote["category"];
  /** Decimal precision for the price display (default 2). */
  precision?: number;
}

const CATALOG: CatalogEntry[] = [
  // ── Forex majors ──
  { symbol: "EURUSD", yahoo: "EURUSD=X", displaySymbol: "EUR/USD", name: "Euro / US Dollar", category: "forex", precision: 4 },
  { symbol: "GBPUSD", yahoo: "GBPUSD=X", displaySymbol: "GBP/USD", name: "British Pound / US Dollar", category: "forex", precision: 4 },
  { symbol: "USDJPY", yahoo: "USDJPY=X", displaySymbol: "USD/JPY", name: "US Dollar / Japanese Yen", category: "forex", precision: 2 },
  { symbol: "AUDUSD", yahoo: "AUDUSD=X", displaySymbol: "AUD/USD", name: "Australian Dollar / US Dollar", category: "forex", precision: 4 },
  { symbol: "USDCAD", yahoo: "USDCAD=X", displaySymbol: "USD/CAD", name: "US Dollar / Canadian Dollar", category: "forex", precision: 4 },
  { symbol: "USDCHF", yahoo: "USDCHF=X", displaySymbol: "USD/CHF", name: "US Dollar / Swiss Franc", category: "forex", precision: 4 },
  { symbol: "NZDUSD", yahoo: "NZDUSD=X", displaySymbol: "NZD/USD", name: "NZ Dollar / US Dollar", category: "forex", precision: 4 },
  { symbol: "AUDCHF", yahoo: "AUDCHF=X", displaySymbol: "AUD/CHF", name: "Australian Dollar / Swiss Franc", category: "forex", precision: 4 },

  // ── Indices ──
  { symbol: "US30",   yahoo: "^DJI",   displaySymbol: "US30",   name: "Dow Jones 30",          category: "index" },
  { symbol: "US500",  yahoo: "^GSPC",  displaySymbol: "US500",  name: "S&P 500",               category: "index" },
  { symbol: "US100",  yahoo: "^IXIC",  displaySymbol: "US100",  name: "NASDAQ 100",            category: "index" },
  { symbol: "GER40",  yahoo: "^GDAXI", displaySymbol: "GER40",  name: "DAX 40",                category: "index" },
  { symbol: "JAP225", yahoo: "^N225",  displaySymbol: "JAP225", name: "Nikkei 225",            category: "index" },

  // ── Metals ──
  { symbol: "XAUUSD", yahoo: "GC=F", displaySymbol: "Gold",   name: "Gold Futures",       category: "metal", precision: 2 },
  { symbol: "XAGUSD", yahoo: "SI=F", displaySymbol: "Silver", name: "Silver Futures",     category: "metal", precision: 3 },

  // ── Commodities ──
  { symbol: "WTI",    yahoo: "CL=F", displaySymbol: "WTI Crude",  name: "WTI Crude Oil",      category: "commodity", precision: 2 },
  { symbol: "BRENT",  yahoo: "BZ=F", displaySymbol: "Brent Crude", name: "Brent Crude Oil",  category: "commodity", precision: 2 },
  { symbol: "NGAS",   yahoo: "NG=F", displaySymbol: "Nat Gas",    name: "Natural Gas",       category: "commodity", precision: 3 },

  // ── Crypto ──
  { symbol: "BTCUSD", yahoo: "BTC-USD", displaySymbol: "BTC/USD", name: "Bitcoin",  category: "crypto", precision: 0 },
  { symbol: "ETHUSD", yahoo: "ETH-USD", displaySymbol: "ETH/USD", name: "Ethereum", category: "crypto", precision: 2 },
];

/* ── In-memory cache (stale-while-revalidate) ─────────────────────────── */

const CACHE_TTL_MS = 60 * 1000; // 60s

interface CacheEntry {
  payload: QuoteResponse;
  expiresAt: number;
}

let _cache: CacheEntry | null = null;
let _inflight: Promise<QuoteResponse> | null = null;

/* ── Yahoo Finance fetch ──────────────────────────────────────────────── */

async function fetchOne(entry: CatalogEntry): Promise<TickerQuote | null> {
  const url =
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(entry.yahoo)}` +
    `?interval=1d&range=2d&includePrePost=false`;

  try {
    const res = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36",
      },
      signal: AbortSignal.timeout(15000),
      // Don't cache at the fetch layer — we have our own memory cache.
      cache: "no-store",
    });

    if (!res.ok) {
      console.warn(`[market/quotes] ${entry.symbol} HTTP ${res.status}`);
      return null;
    }

    const json = await res.json();
    const meta = json?.chart?.result?.[0]?.meta;
    if (!meta) {
      console.warn(`[market/quotes] ${entry.symbol} no meta`);
      return null;
    }

    const price = typeof meta.regularMarketPrice === "number"
      ? meta.regularMarketPrice
      : null;
    const prevClose = typeof meta.chartPreviousClose === "number"
      ? meta.chartPreviousClose
      : (typeof meta.previousClose === "number" ? meta.previousClose : null);

    if (price == null || prevClose == null || prevClose === 0) {
      console.warn(`[market/quotes] ${entry.symbol} missing price/prevClose`);
      return null;
    }

    const change = price - prevClose;
    const changePercent = (change / prevClose) * 100;

    return {
      symbol: entry.symbol,
      displaySymbol: entry.displaySymbol,
      name: entry.name,
      price,
      change,
      changePercent,
      currency: meta.currency || "USD",
      category: entry.category,
    };
  } catch (err) {
    console.warn(
      `[market/quotes] ${entry.symbol} failed:`,
      err instanceof Error ? err.message : err
    );
    return null;
  }
}

async function fetchAllQuotes(): Promise<QuoteResponse> {
  const results = await Promise.all(CATALOG.map((e) => fetchOne(e)));
  const quotes = results.filter((q): q is TickerQuote => q !== null);

  // Preserve catalogue order (so the tape reads top-down by asset class).
  const orderMap = new Map(CATALOG.map((e, i) => [e.symbol, i]));
  quotes.sort((a, b) => (orderMap.get(a.symbol) ?? 0) - (orderMap.get(b.symbol) ?? 0));

  return {
    quotes,
    fetchedAt: new Date().toISOString(),
    source: "live",
  };
}

async function getQuotes(): Promise<QuoteResponse> {
  const now = Date.now();

  // Fresh cache hit.
  if (_cache && _cache.expiresAt > now) {
    return { ..._cache.payload, source: "cache" };
  }

  // If a fetch is already in flight, await it (dedupes concurrent requests).
  if (_inflight) {
    return _inflight;
  }

  _inflight = (async () => {
    try {
      const payload = await fetchAllQuotes();
      _cache = { payload, expiresAt: Date.now() + CACHE_TTL_MS };
      return { ...payload, source: "live" };
    } finally {
      _inflight = null;
    }
  })();

  return _inflight;
}

/* ── Route handler ─────────────────────────────────────────────────────── */

export const dynamic = "force-dynamic";
export const revalidate = 60;

export async function GET() {
  try {
    const payload = await getQuotes();
    return NextResponse.json(payload, {
      headers: {
        // Let the browser and the edge cache briefly, so a second tab or a
        // reload does not start a new function run. stale-while-revalidate
        // lets the CDN answer at once and refresh in the background.
        // The two CDN-* headers are what Vercel reads for its own cache, so
        // the CDN keeps the answer even when the route is dynamic.
        "Cache-Control": "public, max-age=30, s-maxage=60, stale-while-revalidate=300",
        "CDN-Cache-Control": "max-age=60, stale-while-revalidate=300",
        "Vercel-CDN-Cache-Control": "max-age=60, stale-while-revalidate=300",
      },
    });
  } catch (err) {
    console.error("[market/quotes] fatal:", err);
    return NextResponse.json(
      {
        quotes: [],
        fetchedAt: new Date().toISOString(),
        source: "live",
        error: err instanceof Error ? err.message : "Unknown error",
      },
      { status: 200 } // 200 with empty quotes — the UI shows a graceful fallback
    );
  }
}
