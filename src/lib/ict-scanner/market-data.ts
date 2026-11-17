// ─── ICT Scanner market data fetcher ────────────────────────────────────────
//
// Faithful port of the Python `fetch_data(symbol, period, interval)` used
// by `ict_backtest_framework.py` and `ict_agent.py.scan_market()`. The
// Python uses `yfinance.download(tickers, period="5d", interval="15m")`.
// We reuse the same Yahoo v8 chart endpoint as
// `/home/z/my-project/src/lib/quant-macro/yahoo-fetch.ts` — same Mozilla
// User-Agent, same 15s AbortController timeout, same JSON parsing shape.
//
// Mirrors the Python scanner's scan_market() call:
//   df = fetch_data(symbol=symbol, period="5d", interval="15m")
//   df = base_strategy.prepare_data(df)
//
// We compute ATR(14), EMA20, EMA50, and PDH/PDL (Previous Daily High /
// Low) — the indicators consumed by `_check_strategy_signal()` in
// `ict_agent.py`. Returns [] on any error (never throws — the scanner
// must degrade gracefully when Yahoo blocks us in sandboxed env).

import type { IctBar, IctEnrichedBar } from "@/types/ict-scanner";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

const FETCH_TIMEOUT_MS = 15000;

// ─── Period → seconds ─────────────────────────────────────────────────────
// Mirrors yfinance's `period` argument for the values used by the scanner.

const PERIOD_SECONDS: Record<string, number> = {
  "1d": 1 * 24 * 3600,
  "5d": 5 * 24 * 3600,
  "1mo": 30 * 24 * 3600,
  "3mo": 90 * 24 * 3600,
  "6mo": 180 * 24 * 3600,
  "1y": 365 * 24 * 3600,
  "2y": 2 * 365 * 24 * 3600,
};

// ─── Interval mapping ─────────────────────────────────────────────────────
// Yahoo v8 expects "1m", "5m", "15m", "1h", "1d", "1wk". Python uses the
// same strings, but yfinance maps "1H" → "1h" — we normalize here.

function normalizeInterval(interval: string): string {
  const m: Record<string, string> = {
    "15m": "15m",
    "30m": "30m",
    "1H": "1h",
    "1h": "1h",
    "4H": "1h", // Yahoo doesn't have 4H — fetch 1H and aggregate client-side
    "4h": "1h",
    "1D": "1d",
    "1d": "1d",
    "1wk": "1wk",
  };
  return m[interval] ?? "15m";
}

export interface FetchIctBarsOpts {
  period?: string; // default "5d"
  interval?: string; // default "15m"
}

/**
 * Fetch raw OHLCV bars for a Yahoo ticker — mirrors Python's
 * `fetch_data(symbol, period, interval)`.
 *
 * Returns `[]` on any error. Never throws.
 */
export async function fetchIctBars(
  ticker: string,
  opts: FetchIctBarsOpts = {}
): Promise<IctBar[]> {
  const period = opts.period ?? "5d";
  const interval = normalizeInterval(opts.interval ?? "15m");

  const periodSeconds = PERIOD_SECONDS[period] ?? PERIOD_SECONDS["5d"];
  const now = Math.floor(Date.now() / 1000);
  const period1 = now - periodSeconds;
  const period2 = now;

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
        `  [ICT-YAHOO] ${ticker} HTTP ${res.status} — returning empty`
      );
      return [];
    }

    const json = await res.json();
    const result = json?.chart?.result?.[0];
    if (!result) {
      console.warn(`  [ICT-YAHOO] ${ticker} — no chart result`);
      return [];
    }

    const timestamps: number[] = result.timestamp || [];
    const quote = result.indicators?.quote?.[0] || {};
    if (!timestamps.length) return [];

    const bars: IctBar[] = [];
    for (let i = 0; i < timestamps.length; i++) {
      const open = quote.open?.[i];
      const high = quote.high?.[i];
      const low = quote.low?.[i];
      const close = quote.close?.[i];
      const volume = quote.volume?.[i];

      if (open == null || high == null || low == null || close == null) {
        continue;
      }
      bars.push({
        timestamp: timestamps[i],
        date: new Date(timestamps[i] * 1000).toISOString(),
        open: Number(open),
        high: Number(high),
        low: Number(low),
        close: Number(close),
        volume: Number(volume || 0),
      });
    }

    return bars;
  } catch (e: unknown) {
    if ((e instanceof Error && e.name === "AbortError")) {
      console.warn(
        `  [ICT-YAHOO] ${ticker} timed out after ${FETCH_TIMEOUT_MS}ms`
      );
    } else {
      console.warn(`  [ICT-YAHOO] ${ticker} fetch error: ${(e instanceof Error ? e.message : String(e))}`);
    }
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

// ─── ATR(14) — mirrors `calc_atr` in ict_backtest_framework.py ────────────
//
// Average True Range over the prior 14 bars. True Range is the max of:
//   - high - low
//   - |high - prev_close|
//   - |low - prev_close|
// Uses Wilder's smoothing (RMA): ATR_t = (ATR_{t-1} × (n-1) + TR_t) / n.

export function calcAtr(bars: IctBar[], period = 14): number[] {
  const n = bars.length;
  if (n < period + 1) return new Array(n).fill(0);

  const tr: number[] = new Array(n).fill(0);
  for (let i = 1; i < n; i++) {
    const high = bars[i].high;
    const low = bars[i].low;
    const prevClose = bars[i - 1].close;
    tr[i] = Math.max(
      high - low,
      Math.abs(high - prevClose),
      Math.abs(low - prevClose)
    );
  }

  // Initial ATR = average of first `period` TR values (skipping index 0)
  const atr: number[] = new Array(n).fill(0);
  let sum = 0;
  for (let i = 1; i <= period; i++) sum += tr[i] || 0;
  atr[period] = sum / period;

  // Wilder smoothing
  for (let i = period + 1; i < n; i++) {
    atr[i] = (atr[i - 1] * (period - 1) + tr[i]) / period;
  }
  return atr;
}

// ─── EMA — mirrors `calc_ema` in ict_backtest_framework.py ─────────────────

export function calcEma(values: number[], period: number): number[] {
  const n = values.length;
  if (n === 0) return [];
  const k = 2 / (period + 1);
  const ema: number[] = new Array(n).fill(0);
  // Seed with SMA of the first `period` values
  if (n < period) {
    ema[0] = values[0];
    for (let i = 1; i < n; i++) ema[i] = values[i] * k + ema[i - 1] * (1 - k);
    return ema;
  }
  let seed = 0;
  for (let i = 0; i < period; i++) seed += values[i];
  seed /= period;
  ema[period - 1] = seed;
  for (let i = period; i < n; i++) {
    ema[i] = values[i] * k + ema[i - 1] * (1 - k);
  }
  // Fill the warm-up zone with the seed value (avoids NaN)
  for (let i = 0; i < period - 1; i++) ema[i] = ema[period - 1];
  return ema;
}

// ─── Daily levels — mirrors `get_daily_levels` in ict_backtest_framework ─
//
// Returns per-bar PDH/PDL: the previous *completed* trading day's high/low.
// We group bars by UTC date and roll forward.

function getDailyLevels(bars: IctBar[]): { pdh: number[]; pdl: number[] } {
  const n = bars.length;
  const pdh: number[] = new Array(n).fill(0);
  const pdl: number[] = new Array(n).fill(0);

  // Group bars by date (UTC)
  const byDay = new Map<string, { high: number; low: number }>();
  const dayList: string[] = [];
  for (const b of bars) {
    const d = new Date((b.timestamp ?? 0) * 1000).toISOString().slice(0, 10);
    const entry = byDay.get(d);
    if (!entry) {
      byDay.set(d, { high: b.high, low: b.low });
      dayList.push(d);
    } else {
      entry.high = Math.max(entry.high, b.high);
      entry.low = Math.min(entry.low, b.low);
    }
  }

  // For each bar, PDH/PDL = previous day's high/low
  let prevHigh = 0;
  let prevLow = 0;
  let curDay = "";
  for (let i = 0; i < n; i++) {
    const d = new Date((bars[i]?.timestamp ?? 0) * 1000).toISOString().slice(0, 10);
    if (d !== curDay) {
      // Day rollover — the previous day's high/low becomes our PDH/PDL
      if (curDay !== "") {
        const e = byDay.get(curDay);
        if (e) {
          prevHigh = e.high;
          prevLow = e.low;
        }
      }
      curDay = d;
    }
    pdh[i] = prevHigh;
    pdl[i] = prevLow;
  }

  // Edge case: if all bars are same-day, fall back to overall high/low
  if (prevHigh === 0 && prevLow === 0 && n > 0) {
    let hi = -Infinity;
    let lo = Infinity;
    for (const b of bars) {
      hi = Math.max(hi, b.high);
      lo = Math.min(lo, b.low);
    }
    for (let i = 0; i < n; i++) {
      pdh[i] = hi;
      pdl[i] = lo;
    }
  }

  return { pdh, pdl };
}

// ─── Premium/Discount zone — mirrors `check_premium_discount` ──────────────
//
// position = (close - PDL) / (PDH - PDL)
//   position < 0.30 → "discount"
//   position > 0.70 → "premium"
//   else            → "equilibrium"

function pdZone(
  pdh: number,
  pdl: number,
  close: number
): { position: number; zone: "premium" | "discount" | "equilibrium" } {
  if (pdh === pdl || pdh === 0) return { position: 0.5, zone: "equilibrium" };
  const position = (close - pdl) / (pdh - pdl);
  let zone: "premium" | "discount" | "equilibrium" = "equilibrium";
  if (position > 0.7) zone = "premium";
  else if (position < 0.3) zone = "discount";
  return { position, zone };
}

/**
 * Enrich raw bars with the indicators the scanner consumes — ATR(14),
 * EMA20, EMA50, PDH, PDL, premium/discount position + zone.
 *
 * Mirrors Python's `ICTStrategyBase.prepare_data(df)`.
 */
export function enrichBars(bars: IctBar[]): IctEnrichedBar[] {
  if (bars.length === 0) return [];

  const closes = bars.map((b) => b.close);
  const atr = calcAtr(bars, 14);
  const ema20 = calcEma(closes, 20);
  const ema50 = calcEma(closes, 50);
  const { pdh, pdl } = getDailyLevels(bars);

  return bars.map((b, i) => {
    const { position, zone } = pdZone(pdh[i], pdl[i], b.close);
    return {
      ...b,
      atr14: atr[i],
      atr: atr[i],
      ema20: ema20[i],
      ema50: ema50[i],
      pdh: pdh[i],
      pdl: pdl[i],
      pdPosition: position,
      pdZone: zone,
    } as IctEnrichedBar;
  });
}

// ─── Concurrency-limited multi-ticker fetch ──────────────────────────────
//
// Same pattern as `fetchYahooMulti` in yahoo-fetch.ts — Promise.all with
// a concurrency cap so we don't get rate-limited.

const DEFAULT_CONCURRENCY = 5;

export async function fetchIctBarsMulti(
  tickers: string[],
  opts: FetchIctBarsOpts = {},
  concurrency: number = DEFAULT_CONCURRENCY
): Promise<Record<string, IctBar[]>> {
  const result: Record<string, IctBar[]> = {};
  let cursor = 0;

  async function worker() {
    while (cursor < tickers.length) {
      const i = cursor++;
      result[tickers[i]] = await fetchIctBars(tickers[i], opts);
    }
  }

  const workers: Promise<void>[] = [];
  const n = Math.min(concurrency, tickers.length);
  for (let i = 0; i < n; i++) workers.push(worker());
  await Promise.all(workers);

  return result;
}
