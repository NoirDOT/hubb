// ─── Yahoo Finance v8 chart fetcher ─────────────────────────────────────────
//
// Reuses the same Yahoo v8 pattern as `src/lib/market-data.ts` but with a
// date-range API designed for the macro engine (we need daily candles with
// explicit period1/period2 control, not a trade-window relative range).
//
// Faithful port of `yf.download(tickers, period="120d")` etc. used in
// macro_engine_v12.py for:
//   - compute_momentum_scores  (8 FX ETFs, period 120d, 1d candles)
//   - compute_commodity_scores (5 commodity tickers, period 60d, 1d candles)
//   - compute_intermarket      (6 tickers, period 35d, 1d candles)
//   - compute_regime           (^VIX, ^GSPC, GC=F, period 10d, 1d candles)
//
// All fetches use a 15s AbortController timeout, set a Mozilla User-Agent,
// and return `[]` on any error (we never throw — the engine must degrade
// gracefully when Yahoo blocks us in sandboxed environments).

import type { MarketCandle } from "@/lib/market-data";
import { fetchFredCandles } from "./fred-prices";

export type { MarketCandle };

/**
 * Free backup when Yahoo gives nothing (HTTP 429, block, empty payload).
 * FRED needs only the free key we already use. See `fred-prices.ts`.
 */
async function fredFallback(
  ticker: string,
  period1: Date,
  period2: Date
): Promise<MarketCandle[]> {
  const candles = await fetchFredCandles(ticker, period1, period2);
  if (candles.length > 0) {
    console.warn(`  [YAHOO] ${ticker} unavailable — used the free FRED backup`);
  }
  return candles;
}

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

const FETCH_TIMEOUT_MS = 15000;

export interface FetchYahooCandlesOpts {
  period1: Date;
  period2: Date;
  interval?: "1d" | "1wk" | "1h" | "60m" | "15m";
}

/**
 * Fetch daily candles for a single Yahoo ticker between two dates.
 *
 * Returns `[]` on any error (network, HTTP, parse, empty). Never throws.
 */
export async function fetchYahooCandles(
  ticker: string,
  opts: FetchYahooCandlesOpts
): Promise<MarketCandle[]> {
  const interval = opts.interval ?? "1d";
  const period1 = Math.floor(opts.period1.getTime() / 1000);
  const period2 = Math.floor(opts.period2.getTime() / 1000);

  const url =
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
      ticker
    )}?` +
    new URLSearchParams({
      interval,
      period1: period1.toString(),
      period2: period2.toString(),
      includePrePost: "false",
    }).toString();

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": USER_AGENT,
      },
      signal: controller.signal,
    });

    if (!res.ok) {
      console.warn(
        `  [YAHOO] ${ticker} HTTP ${res.status} — trying the FRED backup`
      );
      return await fredFallback(ticker, opts.period1, opts.period2);
    }

    const json = await res.json();
    const result = json?.chart?.result?.[0];
    if (!result) {
      console.warn(`  [YAHOO] ${ticker} — no chart result`);
      return [];
    }

    const timestamps: number[] = result.timestamp || [];
    const quote = result.indicators?.quote?.[0] || {};
    if (!timestamps.length) return [];

    const candles: MarketCandle[] = [];
    for (let i = 0; i < timestamps.length; i++) {
      const open = quote.open?.[i];
      const high = quote.high?.[i];
      const low = quote.low?.[i];
      const close = quote.close?.[i];
      const volume = quote.volume?.[i];

      if (open == null || high == null || low == null || close == null) {
        continue;
      }
      candles.push({
        timestamp: timestamps[i],
        open: Number(open),
        high: Number(high),
        low: Number(low),
        close: Number(close),
        volume: Number(volume || 0),
        adjClose: quote.adjclose?.[i] != null
          ? Number(quote.adjclose[i])
          : undefined,
      });
    }

    if (candles.length === 0) {
      return await fredFallback(ticker, opts.period1, opts.period2);
    }
    return candles;
  } catch (e: unknown) {
    if ((e instanceof Error && e.name === "AbortError")) {
      console.warn(`  [YAHOO] ${ticker} timed out after ${FETCH_TIMEOUT_MS}ms`);
    } else {
      console.warn(`  [YAHOO] ${ticker} fetch error: ${(e instanceof Error ? e.message : String(e))}`);
    }
    return await fredFallback(ticker, opts.period1, opts.period2);
  } finally {
    clearTimeout(timeout);
  }
}

// ─── Concurrency-limited multi-ticker fetch ──────────────────────────────────
//
// Promise.all with a concurrency cap so we don't get rate-limited by Yahoo.
// Default concurrency = 5 (matches Python's implicit parallelism via yfinance).

const DEFAULT_CONCURRENCY = 5;

export async function fetchYahooMulti(
  tickers: string[],
  opts: FetchYahooCandlesOpts,
  concurrency: number = DEFAULT_CONCURRENCY
): Promise<Record<string, MarketCandle[]>> {
  const result: Record<string, MarketCandle[]> = {};
  let cursor = 0;

  async function worker() {
    while (cursor < tickers.length) {
      const i = cursor++;
      const ticker = tickers[i];
      result[ticker] = await fetchYahooCandles(ticker, opts);
    }
  }

  const workers: Promise<void>[] = [];
  const n = Math.min(concurrency, tickers.length);
  for (let i = 0; i < n; i++) workers.push(worker());
  await Promise.all(workers);

  return result;
}
