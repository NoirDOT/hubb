// ─── Intermarket Ratios — cross-asset price ratios ─────────────────────────
//
// Computes a curated set of cross-asset ratios (Gold/Copper, Gold/Silver,
// BRENT/WTI, SPX/Gold, USD/Oil, Copper/Oil, BTC/Gold, 10Y/2Y) using daily
// closes from Yahoo Finance v8 chart API. For 10Y/2Y we use FRED DGS10/DGS2
// (treasury yield constant maturities, not tradeable Yahoo tickers).
//
// Each ratio yields a `RatioSeries` with:
//   - last 180 days of daily ratio values (for the sparkline)
//   - latest value
//   - 30-day % change
//   - 90-day % change
//   - 1-year percentile (0-100) showing where the latest ratio sits vs the
//     trailing 252-day window
//
// Reuses the same Yahoo fetch pattern as `yahoo-fetch.ts` (Mozilla UA, 15s
// timeout, graceful empty-array on error). FRED series go through the existing
// `fetchFredSeries()` helper which itself caches in Prisma `QmFredCache` (24h
// TTL).
//
// Module-level in-memory cache: 15 minutes (matches the API route `revalidate`
// of 900s). A single call can fire up to 14 upstream HTTP requests (7 Yahoo
// ratios × 2 symbols + 2 FRED series); the cache prevents thundering-herd on
// concurrent page renders.

import { fetchFredSeries } from "./fred";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const FETCH_TIMEOUT_MS = 15000;

// 1 year of trading days. We request `range=1y` from Yahoo which returns
// ~252 daily candles. We use the last 252 of whatever Yahoo returns for the
// percentile window.
const PERCENTILE_WINDOW = 252;
const HISTORY_DAYS = 180; // sparkline window
const CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes

export interface RatioPoint {
  date: string;       // ISO date (YYYY-MM-DD)
  ratio: number;
}

export interface RatioSeries {
  label: string;                    // "Gold/Copper"
  numerator_symbol: string;         // "GC=F"
  denominator_symbol: string;       // "HG=F"
  history: RatioPoint[];            // last 180 days
  latest: number;                   // most recent ratio value
  change_pct_30d: number;           // (latest / ratio_30d_ago - 1) * 100
  change_pct_90d: number;           // (latest / ratio_90d_ago - 1) * 100
  percentile_1y: number;            // 0-100, where latest sits vs last 252 days
  note: string;                     // one-line interpretation
}

interface RatioSpec {
  label: string;
  numerator_symbol: string;
  denominator_symbol: string;
  // Either both symbols come from Yahoo (default), or this is a "fred" pair
  // (used for 10Y/2Y — DGS10/DGS2 are not tradeable Yahoo tickers).
  source?: "yahoo" | "fred";
  note_high?: string;  // interpretation when percentile > 60
  note_low?: string;   // interpretation when percentile < 40
  note_mid?: string;   // interpretation when 40 <= percentile <= 60
}

// ─── Ratio definitions ────────────────────────────────────────────────────
const RATIO_SPECS: RatioSpec[] = [
  {
    label: "Gold/Copper",
    numerator_symbol: "GC=F",
    denominator_symbol: "HG=F",
    note_high: "Gold/Copper above 1-year average — risk-off pressure building",
    note_low: "Gold/Copper below average — risk-on / industrial demand firm",
    note_mid: "Gold/Copper near 1-year average — balanced risk tone",
  },
  {
    label: "Gold/Silver",
    numerator_symbol: "GC=F",
    denominator_symbol: "SI=F",
    note_high: "Gold/Silver elevated — monetary / safe-haven bid dominating",
    note_low: "Gold/Silver depressed — industrial demand for silver firm",
    note_mid: "Gold/Silver near average — monetary vs industrial balance",
  },
  {
    label: "BRENT/WTI",
    numerator_symbol: "BZ=F",
    denominator_symbol: "CL=F",
    note_high: "BRENT/WTI spread wide — Atlantic basin supply tightness",
    note_low: "BRENT/WTI spread narrow — US crude relative strength",
    note_mid: "BRENT/WTI near average — typical refining spread",
  },
  {
    label: "SPX/Gold",
    numerator_symbol: "^GSPC",
    denominator_symbol: "GC=F",
    note_high: "SPX/Gold elevated — equities outpacing safe haven",
    note_low: "SPX/Gold depressed — gold bid vs equities, defensive tone",
    note_mid: "SPX/Gold near average — risk preference balanced",
  },
  {
    label: "USD/Oil",
    numerator_symbol: "DX-Y.NYB",
    denominator_symbol: "CL=F",
    note_high: "USD/Oil elevated — strong dollar pressuring commodities",
    note_low: "USD/Oil depressed — commodity strength vs soft dollar",
    note_mid: "USD/Oil near average — typical dollar-commodity relationship",
  },
  {
    label: "Copper/Oil",
    numerator_symbol: "HG=F",
    denominator_symbol: "CL=F",
    note_high: "Copper/Oil elevated — industrial demand relative strength",
    note_low: "Copper/Oil depressed — energy complex outperforming industrial",
    note_mid: "Copper/Oil near average — industrial complex balanced",
  },
  {
    label: "BTC/Gold",
    numerator_symbol: "BTC-USD",
    denominator_symbol: "GC=F",
    note_high: "BTC/Gold elevated — digital risk appetite outpacing gold",
    note_low: "BTC/Gold depressed — traditional store of value favored",
    note_mid: "BTC/Gold near average — balanced digital-vs-traditional bid",
  },
  {
    label: "10Y/2Y",
    numerator_symbol: "DGS10",
    denominator_symbol: "DGS2",
    source: "fred",
    note_high: "10Y/2Y elevated — curve steepening, growth/inflation premium",
    note_low: "10Y/2Y depressed — curve flat / inverted, recession risk",
    note_mid: "10Y/2Y near average — typical yield-curve shape",
  },
];

// ─── Yahoo v8 chart fetch (1y daily, returns adjClose series) ──────────────
//
// We do NOT reuse `fetchYahooCandles` from yahoo-fetch.ts because that one
// uses the explicit period1/period2 form (which the v8 endpoint also supports,
// but `range=1y&interval=1d` is more reliable in sandboxed environments where
// clock drift can push period1 into the future). The pattern is otherwise
// identical: Mozilla UA, 15s AbortController, returns `[]` on any error.

interface YahooDailyPoint {
  date: string;  // YYYY-MM-DD
  close: number;
}

async function fetchYahooDaily1y(ticker: string): Promise<YahooDailyPoint[]> {
  const url =
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
      ticker
    )}?range=1y&interval=1d&includePrePost=false`;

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
        `  [RATIOS] YAHOO ${ticker} HTTP ${res.status} — returning empty`
      );
      return [];
    }

    const json = await res.json();
    const result = json?.chart?.result?.[0];
    if (!result) {
      console.warn(`  [RATIOS] YAHOO ${ticker} — no chart result`);
      return [];
    }

    const timestamps: number[] = result.timestamp || [];
    const adjCloseArr: Array<number | null> =
      result.indicators?.adjclose?.[0]?.adjclose || [];
    const quote = result.indicators?.quote?.[0] || {};

    const out: YahooDailyPoint[] = [];
    for (let i = 0; i < timestamps.length; i++) {
      // Prefer adjClose; fall back to quote.close (some symbols lack adjClose).
      const adj = adjCloseArr?.[i];
      const cls = quote.close?.[i];
      const close = adj != null ? Number(adj) : cls != null ? Number(cls) : null;
      if (close == null || !Number.isFinite(close)) continue;

      const d = new Date(timestamps[i] * 1000);
      // Format as YYYY-MM-DD in UTC to match FRED observation dates.
      const date = d.toISOString().slice(0, 10);
      out.push({ date, close });
    }

    return out;
  } catch (e: unknown) {
    if ((e instanceof Error && e.name === "AbortError")) {
      console.warn(`  [RATIOS] YAHOO ${ticker} timed out after ${FETCH_TIMEOUT_MS}ms`);
    } else {
      console.warn(`  [RATIOS] YAHOO ${ticker} fetch error: ${(e instanceof Error ? e.message : String(e))}`);
    }
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

// ─── FRED series fetch (returns { date, value }[]) ─────────────────────────
//
// `fetchFredSeries` already handles Prisma caching (24h TTL) and the
// FRED_API_KEY check. We need observations going back ~1 year, so we pass
// an observationStart 18 months ago (slack for weekends/holidays).

async function fetchFredDaily(seriesId: string): Promise<YahooDailyPoint[]> {
  const obsStart = new Date();
  obsStart.setMonth(obsStart.getMonth() - 18);
  const startStr = obsStart.toISOString().slice(0, 10);

  const series = await fetchFredSeries(seriesId, { observationStart: startStr });
  // FRED observations: { date: "YYYY-MM-DD", value: number }
  return series
    .filter((o) => Number.isFinite(o.value))
    .map((o) => ({ date: o.date, close: o.value }));
}

// ─── Helpers ──────────────────────────────────────────────────────────────

function pctChange(latest: number, past: number): number {
  if (!past || !Number.isFinite(past) || past === 0) return 0;
  return (latest / past - 1) * 100;
}

function percentile(values: number[], target: number): number {
  // Fraction of values strictly below `target`, plus 0.5 × fraction equal.
  // Returns 0-100.
  if (!values.length) return 50;
  let below = 0;
  let equal = 0;
  for (const v of values) {
    if (v < target) below++;
    else if (v === target) equal++;
  }
  const pct = (below + 0.5 * equal) / values.length;
  return Math.round(pct * 1000) / 10; // 1 decimal place
}

function buildNote(spec: RatioSpec, pct: number): string {
  if (pct > 60) return spec.note_high ?? `${spec.label} elevated vs 1-year range`;
  if (pct < 40) return spec.note_low ?? `${spec.label} depressed vs 1-year range`;
  return spec.note_mid ?? `${spec.label} near 1-year average`;
}

// Align two series by date (inner join), then compute the daily ratio.
// Both Yahoo and FRED return chronologically-ascending series.
function alignAndRatio(
  num: YahooDailyPoint[],
  den: YahooDailyPoint[]
): RatioPoint[] {
  const denMap = new Map<string, number>();
  for (const d of den) denMap.set(d.date, d.close);

  const out: RatioPoint[] = [];
  for (const n of num) {
    const dc = denMap.get(n.date);
    if (dc == null || dc === 0 || !Number.isFinite(dc)) continue;
    const r = n.close / dc;
    if (!Number.isFinite(r)) continue;
    out.push({ date: n.date, ratio: r });
  }
  return out;
}

// ─── Per-ratio computation ─────────────────────────────────────────────────

async function computeRatio(spec: RatioSpec): Promise<RatioSeries | null> {
  const isFred = spec.source === "fred";

  let num: YahooDailyPoint[] = [];
  let den: YahooDailyPoint[] = [];
  try {
    if (isFred) {
      [num, den] = await Promise.all([
        fetchFredDaily(spec.numerator_symbol),
        fetchFredDaily(spec.denominator_symbol),
      ]);
    } else {
      [num, den] = await Promise.all([
        fetchYahooDaily1y(spec.numerator_symbol),
        fetchYahooDaily1y(spec.denominator_symbol),
      ]);
    }
  } catch (e: unknown) {
    console.warn(
      `  [RATIOS] ${spec.label} fetch error: ${(e instanceof Error ? e.message : String(e))} — skipping`
    );
    return null;
  }

  if (!num.length || !den.length) {
    console.warn(
      `  [RATIOS] ${spec.label} — empty series (${num.length}/${den.length}) — skipping`
    );
    return null;
  }

  const series = alignAndRatio(num, den);
  if (series.length < 30) {
    console.warn(
      `  [RATIOS] ${spec.label} — only ${series.length} aligned points — skipping`
    );
    return null;
  }

  const latest = series[series.length - 1].ratio;
  if (!Number.isFinite(latest)) return null;

  // 30-day and 90-day % change — use position N days back from the end.
  const idx30 = Math.max(0, series.length - 1 - 22);  // ~22 trading days = 30 calendar
  const idx90 = Math.max(0, series.length - 1 - 63);  // ~63 trading days = 90 calendar
  const chg30 = pctChange(latest, series[idx30].ratio);
  const chg90 = pctChange(latest, series[idx90].ratio);

  // Percentile over the trailing PERCENTILE_WINDOW (or full series if shorter).
  const windowStart = Math.max(0, series.length - PERCENTILE_WINDOW);
  const windowVals = series.slice(windowStart).map((p) => p.ratio);
  const pct = percentile(windowVals, latest);

  // Sparkline history — last HISTORY_DAYS points.
  const histStart = Math.max(0, series.length - HISTORY_DAYS);
  const history = series.slice(histStart);

  return {
    label: spec.label,
    numerator_symbol: spec.numerator_symbol,
    denominator_symbol: spec.denominator_symbol,
    history,
    latest,
    change_pct_30d: Math.round(chg30 * 100) / 100,
    change_pct_90d: Math.round(chg90 * 100) / 100,
    percentile_1y: pct,
    note: buildNote(spec, pct),
  };
}

// ─── Concurrency-limited map ───────────────────────────────────────────────

async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const i = cursor++;
      results[i] = await fn(items[i]!);
    }
  }
  const n = Math.min(limit, items.length);
  const workers: Promise<void>[] = [];
  for (let i = 0; i < n; i++) workers.push(worker());
  await Promise.all(workers);
  return results;
}

// ─── Module-level 15-minute cache ──────────────────────────────────────────

let cachedAt = 0;
let cachedPayload: RatioSeries[] | null = null;

export async function fetchIntermarketRatios(): Promise<RatioSeries[]> {
  // Fresh enough?
  if (cachedPayload && Date.now() - cachedAt < CACHE_TTL_MS) {
    return cachedPayload;
  }

  // Compute fresh. Cap concurrency at 4 so we don't hammer Yahoo with 14
  // simultaneous requests (7 Yahoo ratios × 2 + 2 FRED). FRED goes through
  // its own Prisma cache so it's cheap; Yahoo is the rate-limiter.
  const t0 = Date.now();
  const results = await mapLimit(RATIO_SPECS, 4, (spec) => computeRatio(spec));
  const ratios = results.filter((r): r is RatioSeries => r !== null);

  cachedAt = Date.now();
  cachedPayload = ratios;

  console.log(
    `  [RATIOS] computed ${ratios.length}/${RATIO_SPECS.length} ratios in ${Date.now() - t0}ms`
  );

  return ratios;
}

/** Test-only: clear the module-level cache. */
export function _clearIntermarketRatiosCache(): void {
  cachedAt = 0;
  cachedPayload = null;
}
