// ─── yf-historical.ts — Historical OHLCV bars via Yahoo Finance v8 chart API ──
//
// Extends HUBB's existing src/lib/yfinance-live.ts (which only fetches spot
// prices) with the ability to fetch daily OHLCV bars for any symbol Yahoo
// supports. Used by the fractal Markov regime detector to compute log returns.
//
// Uses the SAME Yahoo Finance v8 chart endpoint as yfinance-live.ts, just
// with a longer `range` parameter. Same symbol normalization. Same caching
// strategy (in-memory, 5min TTL for historical — bars don't move intraday
// the way spot prices do).

export interface HistoricalBar {
  date: string; // ISO date (YYYY-MM-DD)
  open: number;
  high: number;
  low: number;
  close: number;
  adjClose?: number;
  volume: number;
}

export interface HistoricalBarsResult {
  symbol: string;
  yahooSymbol: string;
  bars: HistoricalBar[];
  range: string;
  interval: string;
  fetchedAt: string;
  fromCache: boolean;
}

// ─── Symbol normalization (mirrors yfinance-live.ts) ─────────────────────────

const SYMBOL_MAP: Record<string, string> = {
  // Forex
  EURUSD: "EURUSD=X", GBPUSD: "GBPUSD=X", USDJPY: "USDJPY=X",
  AUDUSD: "AUDUSD=X", USDCAD: "USDCAD=X", USDCHF: "USDCHF=X",
  NZDUSD: "NZDUSD=X", EURGBP: "EURGBP=X", EURJPY: "EURJPY=X",
  GBPJPY: "GBPJPY=X", GBPCHF: "GBPCHF=X", EURAUD: "EURAUD=X",
  EURCAD: "EURCAD=X", EURNZD: "EURNZD=X", GBPAUD: "GBPAUD=X",
  GBPNZD: "GBPNZD=X", AUDJPY: "AUDJPY=X", AUDCAD: "AUDCAD=X",
  AUDNZD: "AUDNZD=X", AUDCHF: "AUDCHF=X", EURCHF: "EURCHF=X", NZDCHF: "NZDCHF=X", CADJPY: "CADJPY=X", CHFJPY: "CHFJPY=X",
  NZDJPY: "NZDJPY=X",

  // Indices
  US30: "^DJI", US500: "^GSPC", US100: "^IXIC", NAS100: "^IXIC",
  SPX500: "^GSPC", UK100: "^FTSE", GER40: "^GDAXI", FRA40: "^GDAXI",
  JAP225: "^N225", HKG50: "^HSI", AUS200: "^AXJO",
  DOW: "^DJI", RUSSELL2K: "^RUT", SP500: "^GSPC", NASDAQ: "^IXIC",

  // Commodities
  XAUUSD: "GC=F", XAGUSD: "SI=F", GOLD: "GC=F", SILVER: "SI=F",
  OIL: "CL=F", WTI: "CL=F", BRENT: "BZ=F", NGAS: "NG=F",
  USOIL: "CL=F", UKOIL: "BZ=F", NATGAS: "NG=F",

  // Crypto
  BTCUSD: "BTC-USD", ETHUSD: "ETH-USD", SOLUSD: "SOL-USD",
  XRPUSD: "XRP-USD", LTCUSD: "LTC-USD",
  BTC: "BTC-USD", ETH: "ETH-USD", SOL: "SOL-USD",

  // VIX
  VIX: "^VIX",

  // Others used by V21 fractal module
  DXY: "DX-Y.NYB",
  TLT: "TLT", HYG: "HYG",
  AAPL: "AAPL", MSFT: "MSFT", NVDA: "NVDA", TSLA: "TSLA",
  AMZN: "AMZN", META: "META", GOOGL: "GOOGL",
  XLF: "XLF", XLE: "XLE", XLK: "XLK", XLY: "XLY", XLP: "XLP",
  XLV: "XLV", XLI: "XLI", XLB: "XLB", XLU: "XLU", XLRE: "XLRE",
};

function normalizeSymbol(symbol: string): string {
  const s = (symbol || "").toUpperCase().trim();
  if (SYMBOL_MAP[s]) return SYMBOL_MAP[s];
  if (s.endsWith("=X")) return s;
  if (s.startsWith("^")) return s;
  if (/^[A-Z]+-USD$/.test(s)) return s;
  if (/^[A-Z]{6}$/.test(s)) return `${s}=X`;
  return s;
}

// ─── In-memory cache (5min TTL) ──────────────────────────────────────────────

const CACHE_TTL_MS = 5 * 60_000;

interface CacheEntry {
  result: HistoricalBarsResult;
  expiresAt: number;
}

const _cache = new Map<string, CacheEntry>();
const _inflight = new Map<string, Promise<HistoricalBarsResult | null>>();

// ─── Yahoo Finance v8 chart API fetch ────────────────────────────────────────

async function fetchHistoricalBarsFromYahoo(
  symbol: string,
  yahooSymbol: string,
  range: string,
  interval: string,
): Promise<HistoricalBarsResult | null> {
  const url =
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol)}` +
    `?interval=${interval}&range=${range}&includePrePost=false`;

  try {
    const res = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36",
      },
      signal: AbortSignal.timeout(20_000),
      cache: "no-store",
    });

    if (!res.ok) {
      console.warn(`[yf-historical] ${symbol} (${yahooSymbol}) HTTP ${res.status}`);
      return null;
    }

    const json = await res.json();
    const result = json?.chart?.result?.[0];
    if (!result) return null;

    const timestamps: number[] = result.timestamp ?? [];
    const quote = result.indicators?.quote?.[0];
    const adjCloseArr: number[] | undefined =
      result.indicators?.adjclose?.[0]?.adjclose;
    if (!quote || !timestamps.length) return null;

    const bars: HistoricalBar[] = [];
    for (let i = 0; i < timestamps.length; i++) {
      const close = quote.close?.[i];
      if (close == null) continue;
      const open = quote.open?.[i] ?? close;
      const high = quote.high?.[i] ?? close;
      const low = quote.low?.[i] ?? close;
      const volume = quote.volume?.[i] ?? 0;
      const d = new Date(timestamps[i] * 1000);
      bars.push({
        date: d.toISOString().slice(0, 10),
        open, high, low, close,
        adjClose: adjCloseArr?.[i],
        volume,
      });
    }

    if (bars.length === 0) return null;
    return {
      symbol,
      yahooSymbol,
      bars,
      range,
      interval,
      fetchedAt: new Date().toISOString(),
      fromCache: false,
    };
  } catch (err) {
    console.warn(
      `[yf-historical] ${symbol} (${yahooSymbol}) failed:`,
      err instanceof Error ? err.message : err
    );
    return null;
  }
}

// ─── Public API ──────────────────────────────────────────────────────────────

export async function getYfHistoricalBars(
  symbol: string,
  range: string = "10y",
  interval: string = "1d"
): Promise<HistoricalBarsResult | null> {
  const yahooSymbol = normalizeSymbol(symbol);
  const cacheKey = `${yahooSymbol}|${range}|${interval}`;

  const cached = _cache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { ...cached.result, fromCache: true };
  }

  const existing = _inflight.get(cacheKey);
  if (existing) return existing;

  const promise = (async (): Promise<HistoricalBarsResult | null> => {
    try {
      const result = await fetchHistoricalBarsFromYahoo(symbol, yahooSymbol, range, interval);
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
 * Batch-fetch historical bars for multiple symbols concurrently.
 * Yahoo doesn't have a batch endpoint — this fires N parallel requests with
 * a concurrency cap of 8 (well within Yahoo's informal rate tolerance).
 */
export async function getYfHistoricalBarsBatch(
  symbols: string[],
  range: string = "10y",
  interval: string = "1d"
): Promise<Map<string, HistoricalBarsResult | null>> {
  const CONCURRENCY = 8;
  const results = new Map<string, HistoricalBarsResult | null>();
  for (let i = 0; i < symbols.length; i += CONCURRENCY) {
    const batch = symbols.slice(i, i + CONCURRENCY);
    const batchResults = await Promise.all(
      batch.map(async (s) => [s, await getYfHistoricalBars(s, range, interval)] as const)
    );
    for (const [s, r] of batchResults) results.set(s, r);
  }
  return results;
}

/**
 * Compute log returns: ln(close[t] / close[t-1]).
 * Filters NaN/Infinity — Markov fit needs clean input.
 */
export function computeLogReturns(bars: HistoricalBar[]): number[] {
  const closes = bars.map((b) => b.close);
  const returns: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    const prev = closes[i - 1];
    const curr = closes[i];
    if (prev <= 0 || curr <= 0) continue;
    const r = Math.log(curr / prev);
    if (Number.isFinite(r)) returns.push(r);
  }
  return returns;
}

export function clearYfHistoricalCache(): void {
  _cache.clear();
}

export function getYfHistoricalCacheStats(): { entries: number; ttlMs: number } {
  return { entries: _cache.size, ttlMs: CACHE_TTL_MS };
}

