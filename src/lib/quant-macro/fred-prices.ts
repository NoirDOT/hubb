// ─── Free price fallback: daily closes from FRED ─────────────────────────────
//
// Why this file exists: Yahoo Finance is free but it rate-limits (HTTP 429)
// and it blocks many servers. FRED is free, needs only the free API key we
// already use, and carries daily closes for FX and several assets.
//
// When Yahoo returns nothing, `fetchYahooCandles` calls this module and gets
// a daily close series with the same shape. The engine then keeps working
// with no paid feed.
//
// Limits (accepted):
//   - FRED closes are reference rates (once a day), not intraday bars.
//   - Open/high/low are set equal to the close. Range-based rules still work
//     but the range is not the real one.
//   - Some series are quoted the other way round (JPY per USD, not USD per
//     JPY). `invert` flips them so "up" always means the asset is stronger.
//   - Gold has no current free FRED series. It stays empty.
//   - Copper on FRED is monthly (3 rows in 130 days), too short for a 20-day
//     change, so it is not mapped. The engine skips it as before.
//   - FRED revises nothing here, but a value can print a day late.

import type { MarketCandle } from "@/lib/market-data";

const FRED_BASE = "https://api.stlouisfed.org/fred/series/observations";
const TIMEOUT_MS = 20000;

/** Yahoo ticker → FRED series. `invert` means the FRED quote is upside down. */
export const FRED_PRICE_PROXY: Record<
  string,
  { series: string; invert?: boolean; note: string }
> = {
  // ── dollar and the 8 currencies (momentum pillar) ──────────────────────
  UUP: { series: "DTWEXBGS", note: "broad trade-weighted dollar index" },
  "DX-Y.NYB": { series: "DTWEXBGS", note: "broad trade-weighted dollar index" },
  FXE: { series: "DEXUSEU", note: "USD per EUR" },
  FXB: { series: "DEXUSUK", note: "USD per GBP" },
  FXA: { series: "DEXUSAL", note: "USD per AUD" },
  "NZDUSD=X": { series: "DEXUSNZ", note: "USD per NZD" },
  FXY: { series: "DEXJPUS", invert: true, note: "JPY per USD, inverted" },
  FXC: { series: "DEXCAUS", invert: true, note: "CAD per USD, inverted" },
  FXF: { series: "DEXSZUS", invert: true, note: "CHF per USD, inverted" },
  // ── assets used by the intermarket and regime blocks ───────────────────
  "CL=F": { series: "DCOILWTICO", note: "WTI spot" },
  "NG=F": { series: "DHHNGSP", note: "Henry Hub gas" },
  "^VIX": { series: "VIXCLS", note: "VIX close" },
  "^GSPC": { series: "SP500", note: "S&P 500 close" },
};

interface FredObs {
  date: string;
  value: number;
}

function toCandle(date: string, value: number): MarketCandle {
  return {
    timestamp: Math.floor(Date.parse(date + "T00:00:00Z") / 1000),
    open: value,
    high: value,
    low: value,
    close: value,
    volume: 0,
  };
}

async function fetchObservations(
  seriesId: string,
  start: string,
  end: string,
  apiKey: string
): Promise<FredObs[]> {
  const url =
    `${FRED_BASE}?series_id=${encodeURIComponent(seriesId)}` +
    `&observation_start=${start}&observation_end=${end}` +
    `&api_key=${encodeURIComponent(apiKey)}&file_type=json`;
  try {
    const res = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": "MacroBiasBot/1.0" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      console.warn(`  [FRED-PX] ${seriesId} HTTP ${res.status}`);
      return [];
    }
    const json = await res.json();
    const obs: Array<{ date: string; value: string }> = json?.observations ?? [];
    return obs
      .filter((o) => o.value && o.value !== ".")
      .map((o) => ({ date: o.date, value: Number(o.value) }))
      .filter((o) => Number.isFinite(o.value) && o.value > 0);
  } catch (e: unknown) {
    console.warn(
      `  [FRED-PX] ${seriesId} fetch failed: ${e instanceof Error ? e.message : String(e)}`
    );
    return [];
  }
}

/**
 * Daily candles for a Yahoo ticker, from FRED. Empty when the ticker has no
 * free FRED proxy or the key is missing. Never throws.
 */
export async function fetchFredCandles(
  ticker: string,
  start: Date,
  end: Date
): Promise<MarketCandle[]> {
  const apiKey = process.env.FRED_API_KEY;
  if (!apiKey) return [];
  const proxy = FRED_PRICE_PROXY[ticker];
  if (!proxy) return [];

  const startStr = start.toISOString().slice(0, 10);
  const endStr = end.toISOString().slice(0, 10);
  const obs = await fetchObservations(proxy.series, startStr, endStr, apiKey);
  if (obs.length === 0) return [];

  const candles = obs.map((o) =>
    proxy.invert ? toCandle(o.date, 1 / o.value) : toCandle(o.date, o.value)
  );
  console.log(
    `  [FRED-PX] ${ticker} ← ${proxy.series} (${proxy.note}): ${candles.length} days`
  );
  return candles;
}
