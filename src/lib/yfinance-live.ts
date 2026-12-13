// ─────────────────────────────────────────────────────────────────────────────
// yfinance-live.ts — Lightweight yfinance live price fetcher
//
// Provides a simple getYfinanceLivePrice(symbol) function that returns the
// current market price for any supported symbol (forex, indices, metals,
// commodities, crypto, equities). Used by Paper Trading and Bot Dashboard
// to track real market prices instead of Gaussian random-walk simulation.
//
// Features:
//   • In-memory stale-while-revalidate cache (15s TTL)
//   • Symbol normalization (EURUSD → EURUSD=X, XAUUSD → GC=F, etc.)
//   • Graceful fallback: returns null on failure (caller falls back to simulation)
//   • Batch-friendly: concurrent calls for different symbols are deduped
// ─────────────────────────────────────────────────────────────────────────────

// ── Types ────────────────────────────────────────────────────────────────────

export interface LivePriceResult {
  symbol: string;        // Original symbol requested
  yahooSymbol: string;   // Resolved Yahoo Finance ticker
  price: number;         // Current/last traded price
  prevClose: number;     // Previous session close
  change: number;        // price - prevClose
  changePercent: number; // (change / prevClose) * 100
  currency: string;      // e.g. "USD"
  exchange: string;      // e.g. "FX", "NYQ"
  marketState: string;   // e.g. "REGULAR", "CLOSED", "PREPRE"
  fetchedAt: string;     // ISO timestamp
  fromCache: boolean;
}

// ── Symbol normalization ─────────────────────────────────────────────────────
// Reuses the same mapping logic as market-data.ts and market-data-router.ts

const SYMBOL_MAP: Record<string, string> = {
  // Forex pairs
  "EURUSD": "EURUSD=X", "GBPUSD": "GBPUSD=X", "USDJPY": "USDJPY=X",
  "AUDUSD": "AUDUSD=X", "USDCAD": "USDCAD=X", "USDCHF": "USDCHF=X",
  "NZDUSD": "NZDUSD=X", "EURGBP": "EURGBP=X", "EURJPY": "EURJPY=X",
  "GBPJPY": "GBPJPY=X", "GBPCHF": "GBPCHF=X", "EURAUD": "EURAUD=X",
  "EURCAD": "EURCAD=X", "EURNZD": "EURNZD=X", "GBPAUD": "GBPAUD=X",
  "GBPNZD": "GBPNZD=X", "AUDJPY": "AUDJPY=X", "AUDCAD": "AUDCAD=X",
  "AUDNZD": "AUDNZD=X", "AUDCHF": "AUDCHF=X", "EURCHF": "EURCHF=X", "NZDCHF": "NZDCHF=X", "CADJPY": "CADJPY=X", "CHFJPY": "CHFJPY=X",
  "NZDJPY": "NZDJPY=X",

  // Indices
  "US30": "^DJI", "US500": "^GSPC", "US100": "^IXIC", "NAS100": "^IXIC",
  "SPX500": "^GSPC", "UK100": "^FTSE", "GER40": "^GDAXI", "FRA40": "^GDAXI",
  "JAP225": "^N225", "HKG50": "^HSI", "AUS200": "^AXJO",

  // Commodities
  "XAUUSD": "GC=F", "XAGUSD": "SI=F", "GOLD": "GC=F", "SILVER": "SI=F",
  "OIL": "CL=F", "WTI": "CL=F", "BRENT": "BZ=F", "NGAS": "NG=F",
  "USOIL": "CL=F", "UKOIL": "BZ=F", "NATGAS": "NG=F",

  // Crypto
  "BTCUSD": "BTC-USD", "ETHUSD": "ETH-USD", "SOLUSD": "SOL-USD",
  "XRPUSD": "XRP-USD", "LTCUSD": "LTC-USD",
  "BTC": "BTC-USD", "ETH": "ETH-USD", "SOL": "SOL-USD",
};

function normalizeSymbol(symbol: string): string {
  const s = (symbol || "").toUpperCase().trim();

  // Direct match
  if (SYMBOL_MAP[s]) return SYMBOL_MAP[s];

  // Already in Yahoo format
  if (s.endsWith("=X")) return s;   // forex
  if (s.startsWith("^")) return s;   // index
  if (/^[A-Z]+-USD$/.test(s)) return s; // crypto

  // 6-char uppercase → forex pair
  if (/^[A-Z]{6}$/.test(s)) return `${s}=X`;

  // Passthrough (US equities: AAPL, SPY, MSFT)
  return s;
}

// ── Cache ────────────────────────────────────────────────────────────────────

const CACHE_TTL_MS = 15_000; // 15s — balances freshness with Yahoo rate limits

interface CacheEntry {
  result: LivePriceResult;
  expiresAt: number;
}

const _cache = new Map<string, CacheEntry>();

// Dedupe in-flight requests for the same symbol
const _inflight = new Map<string, Promise<LivePriceResult | null>>();

// ── Yahoo Finance v8 chart API fetch ─────────────────────────────────────────

async function fetchLivePriceFromYahoo(
  symbol: string,
  yahooSymbol: string,
): Promise<LivePriceResult | null> {
  const url =
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol)}` +
    `?interval=1d&range=2d&includePrePost=false`;

  try {
    const res = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36",
      },
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });

    if (!res.ok) {
      console.warn(`[yfinance-live] ${symbol} (${yahooSymbol}) HTTP ${res.status}`);
      return null;
    }

    const json = await res.json();
    const meta = json?.chart?.result?.[0]?.meta;

    if (!meta) {
      console.warn(`[yfinance-live] ${symbol} (${yahooSymbol}) no meta in response`);
      return null;
    }

    const price = typeof meta.regularMarketPrice === "number" ? meta.regularMarketPrice : null;
    const prevClose =
      typeof meta.chartPreviousClose === "number"
        ? meta.chartPreviousClose
        : typeof meta.previousClose === "number"
          ? meta.previousClose
          : null;

    if (price == null || prevClose == null) {
      console.warn(`[yfinance-live] ${symbol} (${yahooSymbol}) missing price/prevClose`);
      return null;
    }

    const change = price - prevClose;
    const changePercent = prevClose !== 0 ? (change / prevClose) * 100 : 0;

    return {
      symbol,
      yahooSymbol,
      price,
      prevClose,
      change,
      changePercent,
      currency: meta.currency || "USD",
      exchange: meta.exchangeName || "",
      marketState: meta.marketState || "UNKNOWN",
      fetchedAt: new Date().toISOString(),
      fromCache: false,
    };
  } catch (err) {
    console.warn(
      `[yfinance-live] ${symbol} (${yahooSymbol}) failed:`,
      err instanceof Error ? err.message : err,
    );
    return null;
  }
}

// ── Public API ───────────────────────────────────────────────────────────────

/**
 * Get the live market price for a symbol via Yahoo Finance.
 *
 * Uses a 15s stale-while-revalidate cache to avoid hitting Yahoo on every call.
 * Returns null if the price can't be fetched (caller should fall back to
 * simulated/Gaussian pricing).
 *
 * @example
 * const price = await getYfinanceLivePrice("EURUSD");
 * if (price) {
 *   console.log(`EUR/USD = ${price.price} (${price.changePercent.toFixed(2)}%)`);
 * }
 */
export async function getYfinanceLivePrice(symbol: string): Promise<LivePriceResult | null> {
  const yahooSymbol = normalizeSymbol(symbol);
  const cacheKey = yahooSymbol;

  // Check cache
  const cached = _cache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { ...cached.result, fromCache: true };
  }

  // Dedupe in-flight requests
  const existing = _inflight.get(cacheKey);
  if (existing) return existing;

  const promise = (async (): Promise<LivePriceResult | null> => {
    try {
      const result = await fetchLivePriceFromYahoo(symbol, yahooSymbol);
      if (result) {
        _cache.set(cacheKey, { result, expiresAt: Date.now() + CACHE_TTL_MS });
      }
      return result;
    } finally {
      _inflight.delete(cacheKey);
    }
  })();

  _inflight.set(cacheKey, promise);
  return promise;
}

/**
 * Batch-fetch live prices for multiple symbols.
 * Returns a Map of symbol → LivePriceResult (null for failures).
 */
export async function getYfinanceLivePrices(
  symbols: string[],
): Promise<Map<string, LivePriceResult | null>> {
  const results = await Promise.all(
    symbols.map(async (s) => {
      const result = await getYfinanceLivePrice(s);
      return [s, result] as const;
    }),
  );
  return new Map(results);
}

/**
 * Get just the numeric price for a symbol (convenience wrapper).
 * Returns null on failure.
 */
export async function getYfinancePrice(symbol: string): Promise<number | null> {
  const result = await getYfinanceLivePrice(symbol);
  return result?.price ?? null;
}

/** Clear the price cache (useful for testing or forced refresh). */
export function clearYfinancePriceCache(): void {
  _cache.clear();
}

/** Get cache stats for observability. */
export function getYfinancePriceCacheStats(): { entries: number; ttlMs: number } {
  return { entries: _cache.size, ttlMs: CACHE_TTL_MS };
}
