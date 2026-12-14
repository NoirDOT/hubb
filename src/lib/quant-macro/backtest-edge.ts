// ─── Feature Edge Backtest Engine ──────────────────────────────────────────
//
// Faithful TypeScript port of `python-engine/feature_edge_backtest.py`.
//
// Walk-forward backtest of 8 quant signals × 11 FX pairs × 4 hold periods
// (1/5/10/20 days) = up to 352 single-feature backtests. Per backtest we
// compute Sharpe / win-rate / CAGR / max-DD / t-stat / p-value / IC and a
// permutation p-value (100 shuffles, reduced from Python's 1000 for TS
// performance per spec §14).
//
// Outputs match `feature_edge_results.json` exactly, and each backtest row is
// upserted to Prisma `QmFeatureEdgeResult` (unique [pair, feature, holdDays]).
//
// Reuses Phase 1 modules:
//   - fetchYahooMulti / fetchYahooCandles (yahoo-fetch.ts)
//   - fetchFredSeries (fred.ts) — called directly with observationStart so we
//     get 2015+ history instead of the Phase 1 default 2018+ window.
//   - loadCot (cot.ts)
//   - FRED_SERIES / COT_CONTRACTS (constants.ts)
//   - saveMacroRun / updateMacroRun (persist.ts) for audit trail

import { db } from "@/lib/db";
import { fetchYahooMulti } from "./yahoo-fetch";
import { fetchFredSeries } from "./fred";
import { fetchFredFirstReleaseSeries } from "./fred-vintage";
import { loadCot } from "./cot";
import { COT_CONTRACTS, FRED_SERIES } from "./constants";
import { saveMacroRun, updateMacroRun } from "./persist";
import type { CotRecord, FredDataMap, FredFactor, FredSeries } from "./types";
import {
  alignObservations,
  clamp,
  computeStats,
  computeStrategyReturns,
  deoverlapStrategyReturns,
  BACKTEST_ROUND_TRIP_COST_RETURN,
  swapDiffDailyFromRates,
  probabilisticSharpe,
  secondHalfSharpe,
  forwardReturns,
  FRED_PUBLICATION_LAG_DAYS,
  shiftIsoDate,
  logReturns,
  mean,
  median,
  pctChange,
  benjaminiHochberg,
  permutationTestSharpe,
  permutationTestSignal,
  rollingMean,
  rollingRankPercentile,
  rollingStd,
  rollingZScore,
  round,
  shift,
  spearmanCorrelation,
  std,
  unixToDateString,
} from "./backtest-helpers";

// ─── CONFIG ─────────────────────────────────────────────────────────────────
const START_DATE = "2015-01-01";
const AS_OF_START = "2016-01-01";
// 1000, not 100: with only 100 permutations the p-value's own sampling
// error is roughly +/-0.02 at p=0.05 (a result right at the threshold is
// close to a coin flip), and the smallest reportable p-value is capped at
// 1/100 — too coarse for the FDR correction below, which needs the real
// p-value distribution, not one clipped at 0.01.
const N_PERMUTATIONS_DEFAULT = 1000;
const HOLD_DAYS_DEFAULT = [1, 5, 10, 20];
const MIN_OBSERVATIONS = 100;

// ─── 11 pairs × Yahoo tickers (port of Python PAIRS list) ─────────────────
const PAIRS: Array<[string, string]> = [
  ["EUR", "USD"],
  ["GBP", "USD"],
  ["AUD", "USD"],
  ["NZD", "USD"],
  ["USD", "JPY"],
  ["USD", "CAD"],
  ["USD", "CHF"],
  ["EUR", "GBP"],
  ["EUR", "JPY"],
  ["GBP", "JPY"],
  ["AUD", "JPY"],
];

function pairTicker(base: string, quote: string): string {
  return `${base}${quote}=X`;
}

function pairLabel(base: string, quote: string): string {
  return `${base}/${quote}`;
}

// ─── Output shape (matches feature_edge_results.json) ────────────────────────
export interface EdgeBacktestSummaryRow {
  feature: string;
  hold_days: number;
  pairs_tested: number;
  pairs_with_edge: number;
  mean_sharpe: number;
  mean_oos_sharpe: number;
  median_sharpe: number;
  mean_win_rate: number;
  mean_ic: number;
  mean_perm_p: number;
  mean_cagr: number;
  pct_significant: number;
  edge_rate: number;
}

export interface EdgeBacktestBestPerPair {
  pair: string;
  feature: string;
  sharpe: number;
  oos_sharpe: number | null;
  psr: number | null;
  win_rate: number;
  ic: number | null;
  perm_p: number;
  cagr: number;
  max_dd: number;
  edge: boolean;
}

export interface EdgeBacktestTopEdge {
  pair: string;
  feature: string;
  hold_days: number;
  sharpe: number;
  oos_sharpe: number | null;
  psr: number | null;
  win_rate: number;
  ic: number | null;
  perm_p: number;
  cagr: number;
  max_dd: number;
}

export interface EdgeBacktestRow {
  pair: string;
  feature: string;
  hold_days: number;
  n_obs: number;
  sharpe: number;
  win_rate: number;
  cagr: number;
  max_dd: number;
  mean_daily: number;
  t_stat: number;
  p_value: number;
  significant: boolean;
  ic: number | null;
  perm_p: number;
  q_value?: number;
  /** Second-half (out-of-sample) Sharpe on the de-overlapped series. */
  oos_sharpe: number | null;
  oos_n: number;
  /** Probabilistic Sharpe P(true SR > 0) on the de-overlapped series. */
  psr: number | null;
  edge: boolean;
}

export interface EdgeBacktestResult {
  generated_at: string;
  total_tests: number;
  pairs_tested: number;
  features_tested: number;
  edge_count: number;
  summary: EdgeBacktestSummaryRow[];
  best_per_pair: EdgeBacktestBestPerPair[];
  top_edges: EdgeBacktestTopEdge[];
}

// ─── FRED data loader for backtest ──────────────────────────────────────────
//   Fetches all rate / cpi / yield2y / yield10y series per currency, starting
//   2015-01-01. Bypasses the Phase 1 cache (useCache=false) so we always get
//   the longer history regardless of when Phase 1 last ran. The fetched
//   payload is written back to the same QmFredCache rows (key=seriesId), so
//   subsequent Phase 1 macro runs also benefit from the extended history.
async function loadFredDataForBacktest(): Promise<FredDataMap> {
  const data: FredDataMap = {};
  const factors: FredFactor[] = ["rate", "cpi", "yield2y", "yield10y"];

  // Build the task list. Skip factors not defined in FRED_SERIES for a ccy.
  const tasks: Array<{ ccy: string; factor: FredFactor; sid: string }> = [];
  for (const ccy of Object.keys(FRED_SERIES)) {
    const sm = FRED_SERIES[ccy]!;
    data[ccy] = {};
    for (const f of factors) {
      const sid = sm[f];
      if (sid) tasks.push({ ccy, factor: f, sid });
    }
  }

  // 5-way concurrent fetch.
  let cursor = 0;
  async function worker() {
    while (cursor < tasks.length) {
      const i = cursor++;
      const { ccy, factor, sid } = tasks[i]!;
      // CPI: point-in-time first-release (ALFRED vintage) series when the
      // free FRED key allows it — removes publication + revision lookahead.
      // Falls back to the plain series (publication-lag shifted at align).
      let series: FredSeries = [];
      if (factor === "cpi") {
        const vintage = await fetchFredFirstReleaseSeries(sid, { observationStart: START_DATE });
        if (vintage.length > 24) series = vintage;
      }
      if (series.length === 0) {
        series = await fetchFredSeries(sid, {
          observationStart: START_DATE,
          useCache: false, // bypass cache to ensure 2015+ window
        });
      }
      if (series.length > 0) {
        data[ccy]![factor] = series;
      }
    }
  }
  const workers: Promise<void>[] = [];
  const n = Math.min(5, tasks.length);
  for (let i = 0; i < n; i++) workers.push(worker());
  await Promise.all(workers);

  // For non-USD currencies where FRED_SERIES only defines yield10y, alias
  // yield10y → yield2y (Python source did this too — same IRLTLT01 series).
  for (const ccy of Object.keys(FRED_SERIES)) {
    if (!data[ccy]!.yield2y && data[ccy]!.yield10y) {
      data[ccy]!.yield2y = data[ccy]!.yield10y;
    }
  }
  return data;
}

// ─── 8 signal functions ─────────────────────────────────────────────────────

// 1. YieldSpread_Z: Z-score of (yield2y_base - yield2y_quote) over rolling 252d.
export function sigYieldSpreadZ(
  base: string,
  quote: string,
  fredData: FredDataMap,
  asOfDates: string[]
): number[] {
  const y2b = getFredSeriesAligned(base, "yield2y", fredData, asOfDates);
  const y2q = getFredSeriesAligned(quote, "yield2y", fredData, asOfDates);
  if (y2b.every((v) => !Number.isFinite(v)) || y2q.every((v) => !Number.isFinite(v))) {
    return new Array(asOfDates.length).fill(0);
  }
  const spread = y2b.map((v, i) => v - y2q[i]);
  const z = rollingZScore(spread, 252, 60);
  return z.map((v) => (Number.isFinite(v) ? v : 0));
}

// 2. PPP_Valuation: 0.25×PPP + 0.5×RateDiff + 0.25×InfDiff, Z-scored.
//    PPP = (CPI_base_yoy - CPI_quote_yoy) / 2
export function sigPppValuation(
  base: string,
  quote: string,
  fredData: FredDataMap,
  asOfDates: string[]
): number[] {
  const cpiB = getFredSeriesAligned(base, "cpi", fredData, asOfDates);
  const cpiQ = getFredSeriesAligned(quote, "cpi", fredData, asOfDates);
  const rateB = getFredSeriesAligned(base, "rate", fredData, asOfDates);
  const rateQ = getFredSeriesAligned(quote, "rate", fredData, asOfDates);

  // CPI YoY (12-period pct change × 100)
  const cpiB_yoy = pctChange(cpiB, 12).map((v) => (Number.isFinite(v) ? v * 100 : NaN));
  const cpiQ_yoy = pctChange(cpiQ, 12).map((v) => (Number.isFinite(v) ? v * 100 : NaN));

  const ppp = cpiB_yoy.map((v, i) => v - cpiQ_yoy[i]);
  const val = ppp.map((v, i) => 0.25 * v + 0.5 * (rateB[i] - rateQ[i]) + 0.25 * v);
  const z = rollingZScore(val, 252, 60);
  return z.map((v) => (Number.isFinite(v) ? v : 0));
}

// 3. CurveSlope_Z: (10Y-2Y)_base - (10Y-2Y)_quote, Z-scored.
export function sigCurveSlopeZ(
  base: string,
  quote: string,
  fredData: FredDataMap,
  asOfDates: string[]
): number[] {
  const y10b = getFredSeriesAligned(base, "yield10y", fredData, asOfDates);
  const y2b = getFredSeriesAligned(base, "yield2y", fredData, asOfDates);
  const y10q = getFredSeriesAligned(quote, "yield10y", fredData, asOfDates);
  const y2q = getFredSeriesAligned(quote, "yield2y", fredData, asOfDates);
  if (
    y10b.every((v) => !Number.isFinite(v)) ||
    y2b.every((v) => !Number.isFinite(v)) ||
    y10q.every((v) => !Number.isFinite(v)) ||
    y2q.every((v) => !Number.isFinite(v))
  ) {
    return new Array(asOfDates.length).fill(0);
  }
  const slopeB = y10b.map((v, i) => v - y2b[i]);
  const slopeQ = y10q.map((v, i) => v - y2q[i]);
  const diff = slopeB.map((v, i) => v - slopeQ[i]);
  const z = rollingZScore(diff, 252, 60);
  return z.map((v) => (Number.isFinite(v) ? v : 0));
}

// 4. RealRate_Z: (Rate - CPI_YoY)_base - (Rate - CPI_YoY)_quote, Z-scored.
export function sigRealRateZ(
  base: string,
  quote: string,
  fredData: FredDataMap,
  asOfDates: string[]
): number[] {
  const cpiB = getFredSeriesAligned(base, "cpi", fredData, asOfDates);
  const cpiQ = getFredSeriesAligned(quote, "cpi", fredData, asOfDates);
  const rateB = getFredSeriesAligned(base, "rate", fredData, asOfDates);
  const rateQ = getFredSeriesAligned(quote, "rate", fredData, asOfDates);
  if (
    cpiB.every((v) => !Number.isFinite(v)) ||
    rateB.every((v) => !Number.isFinite(v)) ||
    cpiQ.every((v) => !Number.isFinite(v)) ||
    rateQ.every((v) => !Number.isFinite(v))
  ) {
    return new Array(asOfDates.length).fill(0);
  }
  const cpiB_yoy = pctChange(cpiB, 12).map((v) => (Number.isFinite(v) ? v * 100 : NaN));
  const cpiQ_yoy = pctChange(cpiQ, 12).map((v) => (Number.isFinite(v) ? v * 100 : NaN));
  const realB = rateB.map((v, i) => v - cpiB_yoy[i]);
  const realQ = rateQ.map((v, i) => v - cpiQ_yoy[i]);
  const diff = realB.map((v, i) => v - realQ[i]);
  const z = rollingZScore(diff, 252, 60);
  return z.map((v) => (Number.isFinite(v) ? v : 0));
}

// 5. CarryRaw: raw 2Y yield spread (no Z-score).
export function sigCarryRaw(
  base: string,
  quote: string,
  fredData: FredDataMap,
  asOfDates: string[]
): number[] {
  const y2b = getFredSeriesAligned(base, "yield2y", fredData, asOfDates);
  const y2q = getFredSeriesAligned(quote, "yield2y", fredData, asOfDates);
  if (y2b.every((v) => !Number.isFinite(v)) || y2q.every((v) => !Number.isFinite(v))) {
    return new Array(asOfDates.length).fill(0);
  }
  return y2b.map((v, i) => (Number.isFinite(v) && Number.isFinite(y2q[i]) ? v - y2q[i] : 0));
}

// 6. COT_Percentile: 52-week rolling percentile rank of net positioning.
//    Signal = (base_pct - 0.5) - (quote_pct - 0.5), USD special-cased.
export function sigCotPercentile(
  base: string,
  quote: string,
  cotRecords: CotRecord[],
  asOfDates: string[]
): number[] {
  const pctB = cotPercentileSeries(base, cotRecords, asOfDates);
  const pctQ = cotPercentileSeries(quote, cotRecords, asOfDates);

  if (base === "USD") {
    return pctQ.map((v) => (Number.isFinite(v) ? -v + 0.5 : 0));
  }
  if (quote === "USD") {
    return pctB.map((v) => (Number.isFinite(v) ? v - 0.5 : 0));
  }
  return pctB.map((v, i) => {
    const q = pctQ[i];
    if (!Number.isFinite(v) || !Number.isFinite(q)) return 0;
    return v - 0.5 - (q - 0.5);
  });
}

function cotPercentileSeries(
  ccy: string,
  cotRecords: CotRecord[],
  asOfDates: string[]
): number[] {
  const kw = COT_CONTRACTS[ccy];
  if (!kw || cotRecords.length === 0) {
    return new Array(asOfDates.length).fill(0.5);
  }
  const kwUpper = kw.toUpperCase();
  const sub = cotRecords
    .filter(
      (r) =>
        r.market_name && r.market_name.toUpperCase().includes(kwUpper) && Number.isFinite(r.net_pct)
    )
    .map((r) => ({ date: r.date.slice(0, 10), net_pct: r.net_pct }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  if (sub.length < 5) {
    return new Array(asOfDates.length).fill(0.5);
  }

  // Compute rolling 52-week percentile rank on the net_pct series.
  const netPct = sub.map((s) => s.net_pct);
  const pct = rollingRankPercentile(netPct, 52, 10);

  // Forward-fill to asOfDates. We do this by aligning each sub-obs to its
  // asOfDate index (most recent obs <= asOfDate).
  const obsDates = sub.map((s) => s.date);
  const obsValues = pct.map((v) => (Number.isFinite(v) ? v : 0.5));
  // Use a generous forward-fill window (CFTC publishes weekly, so up to 14
  // days is fine; we use 30 to be safe for any reporting gaps).
  const aligned = alignObservations(obsDates, obsValues, asOfDates, 30);
  return aligned.map((v) => (Number.isFinite(v) ? v : 0.5));
}

// 7. Seasonality: mean same-month return over trailing 10 years.
export function sigSeasonality(
  base: string,
  quote: string,
  fxPrices: number[],
  asOfDates: string[],
  ticker: string
): number[] {
  void base;
  void quote;
  void ticker;
  if (fxPrices.length < 60) {
    return new Array(asOfDates.length).fill(0);
  }
  // Build monthly returns: take the LAST close per month, then pctChange(1).
  // We can't use a calendar map easily here; instead, we walk the prices and
  // bucket by year-month (as derived from asOfDates).
  // NOTE: asOfDates are aligned to fxPrices (same length, both indexed by
  // trading day). We derive monthly-end closes by taking the last close in
  // each year-month bucket.
  const monthBuckets = new Map<string, { lastIdx: number }>();
  for (let i = 0; i < asOfDates.length; i++) {
    const ym = asOfDates[i].slice(0, 7); // "YYYY-MM"
    const existing = monthBuckets.get(ym);
    if (!existing) {
      monthBuckets.set(ym, { lastIdx: i });
    } else {
      existing.lastIdx = i;
    }
  }
  const monthEnds: Array<{ date: string; close: number }> = [];
  for (const [ym, info] of monthBuckets.entries()) {
    const close = fxPrices[info.lastIdx];
    if (Number.isFinite(close)) {
      monthEnds.push({ date: ym + "-01", close });
    }
  }
  monthEnds.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  const monthlyReturns: Array<{ date: string; ret: number }> = [];
  for (let i = 1; i < monthEnds.length; i++) {
    const prev = monthEnds[i - 1]!.close;
    const cur = monthEnds[i]!.close;
    if (prev > 0) {
      monthlyReturns.push({ date: monthEnds[i]!.date, ret: (cur - prev) / prev });
    }
  }

  // For each asOfDate, find monthly returns in the same calendar month
  // occurring strictly before asOfDate, take the last 10, mean.
  const out = new Array<number>(asOfDates.length).fill(0);
  for (let i = 0; i < asOfDates.length; i++) {
    const asOf = asOfDates[i];
    const month = asOf.slice(5, 7); // "MM"
    const past = monthlyReturns.filter((m) => m.date.slice(5, 7) === month && m.date < asOf);
    const tail = past.slice(-10);
    if (tail.length >= 3) {
      out[i] = mean(tail.map((t) => t.ret));
    } else {
      out[i] = 0;
    }
  }
  return out;
}

// 8. PriceMomentum: 0.5*pct_change(20) + 0.5*pct_change(60), Z-scored.
export function sigPriceMomentum(
  fxPrices: number[],
  asOfDates: string[],
  fast = 20,
  slow = 60
): number[] {
  if (fxPrices.length < slow + 60) {
    return new Array(asOfDates.length).fill(0);
  }
  const rFast = pctChange(fxPrices, fast);
  const rSlow = pctChange(fxPrices, slow);
  const combo = rFast.map((v, i) => 0.5 * v + 0.5 * rSlow[i]);
  const z = rollingZScore(combo, 252, 60);
  return z.map((v) => (Number.isFinite(v) ? v : 0));
}

// ─── FRED series alignment helper ──────────────────────────────────────────
//   For a given currency × factor, returns an array aligned to asOfDates,
//   forward-filled from the FRED observation series (within 60-day window).
function getFredSeriesAligned(
  ccy: string,
  factor: FredFactor,
  fredData: FredDataMap,
  asOfDates: string[]
): number[] {
  const series = fredData[ccy]?.[factor];
  if (!series || series.length === 0) {
    return new Array(asOfDates.length).fill(NaN);
  }
  // Publication-lag shift: FRED observation dates are reference-period
  // dates, not release dates. Forward-filling from the reference date trades
  // on CPI/GDP weeks before they existed. Lag by factor (see
  // FRED_PUBLICATION_LAG_DAYS) before aligning.
  const lagDays = FRED_PUBLICATION_LAG_DAYS[factor] ?? 1;
  const dates = series.map((o) => shiftIsoDate(o.date, lagDays));
  const values = series.map((o) => o.value);
  return alignObservations(dates, values, asOfDates, 60);
}

// ─── Information Coefficient (port of information_coefficient) ───────────────
//   Rank correlation between lagged signal and 5-day forward return.
function informationCoefficient(
  signal: number[],
  priceReturns: number[]
): number | null {
  const sigLagged = shift(signal, 1);
  const fwd5 = (() => {
    // fwd = price_returns.rolling(5).sum().shift(-5)
    // fwd[i] = sum(returns[i+1 .. i+5])
    const n = priceReturns.length;
    const trailing = new Array<number>(n).fill(NaN);
    let s = 0;
    let c = 0;
    for (let k = 0; k < n; k++) {
      const v = priceReturns[k];
      if (Number.isFinite(v)) {
        s += v;
        c++;
      }
      if (k >= 5) {
        const old = priceReturns[k - 5];
        if (Number.isFinite(old)) {
          s -= old;
          c--;
        }
      }
      if (k >= 4 && c > 0) trailing[k] = s;
    }
    const out = new Array<number>(n).fill(NaN);
    for (let i = 0; i + 5 < n; i++) out[i] = trailing[i + 5];
    return out;
  })();

  // Find indices where both sigLagged[i] and fwd5[i] are finite.
  const x: number[] = [];
  const y: number[] = [];
  for (let i = 0; i < Math.min(sigLagged.length, fwd5.length); i++) {
    if (Number.isFinite(sigLagged[i]) && Number.isFinite(fwd5[i]!)) {
      x.push(sigLagged[i]!);
      y.push(fwd5[i]!);
    }
  }
  if (x.length < 50) return null;
  return round(spearmanCorrelation(x, y), 4);
}

// ─── Run a single backtest for {pair, feature, holdDays} ────────────────────
interface BacktestContext {
  fredData: FredDataMap;
  cotRecords: CotRecord[];
  fxPrices: Record<string, number[]>; // ticker → close prices aligned to asOfDates
  fxReturns: Record<string, number[]>; // ticker → log returns aligned to asOfDates
  asOfDates: string[];
  nPermutations: number;
}

interface FeatureBacktestInput {
  base: string;
  quote: string;
  feature: string;
  holdDays: number;
}

function runSingleFeatureBacktest(
  ctx: BacktestContext,
  input: FeatureBacktestInput
): EdgeBacktestRow | null {
  const { base, quote, feature, holdDays } = input;
  const ticker = pairTicker(base, quote);
  const pair = pairLabel(base, quote);

  const prices = ctx.fxPrices[ticker];
  if (!prices || prices.length < MIN_OBSERVATIONS) return null;
  const pxRets = ctx.fxReturns[ticker]!;

  // Compute the signal aligned to asOfDates.
  let signal: number[];
  switch (feature) {
    case "YieldSpread_Z":
      signal = sigYieldSpreadZ(base, quote, ctx.fredData, ctx.asOfDates);
      break;
    case "PPP_Valuation":
      signal = sigPppValuation(base, quote, ctx.fredData, ctx.asOfDates);
      break;
    case "CurveSlope_Z":
      signal = sigCurveSlopeZ(base, quote, ctx.fredData, ctx.asOfDates);
      break;
    case "RealRate_Z":
      signal = sigRealRateZ(base, quote, ctx.fredData, ctx.asOfDates);
      break;
    case "CarryRaw":
      signal = sigCarryRaw(base, quote, ctx.fredData, ctx.asOfDates);
      break;
    case "COT_Percentile":
      signal = sigCotPercentile(base, quote, ctx.cotRecords, ctx.asOfDates);
      break;
    case "Seasonality":
      signal = sigSeasonality(base, quote, prices, ctx.asOfDates, ticker);
      break;
    case "Momentum_20_60":
      signal = sigPriceMomentum(prices, ctx.asOfDates);
      break;
    default:
      return null;
  }

  const { returns: strategyRets, indices } = computeStrategyReturns(
    signal,
    pxRets,
    holdDays,
    MIN_OBSERVATIONS
  );
  if (strategyRets.length < MIN_OBSERVATIONS) return null;

  // De-overlapped, cost-adjusted series for stats + permutation test.
  // Overlapping hold-period returns treated as independent daily returns
  // inflate Sharpe/t-stats; sampling every holdDays-th trade fixes that,
  // and the round-trip cost constant stops 1-pip ghosts passing as edges.
  // Swap accrual from policy-rate differential (free FRED data already
  // loaded): long base earns ~(r_base − r_quote)/360 per day held.
  const swapDiff = swapDiffDailyFromRates(
    getFredSeriesAligned(base, "rate", ctx.fredData, ctx.asOfDates),
    getFredSeriesAligned(quote, "rate", ctx.fredData, ctx.asOfDates),
  );
  const deover = deoverlapStrategyReturns(signal, pxRets, holdDays, MIN_OBSERVATIONS, BACKTEST_ROUND_TRIP_COST_RETURN, swapDiff);
  if (deover.returns.length < MIN_OBSERVATIONS) return null;
  const stats = computeStats(deover.returns, { periodsPerYear: 252 / holdDays });
  if (!stats) return null;

  // IC: computed on the FULL (overlapping) index set as before — the IC
  // helper builds its own lagged signal + 5d forward returns internally.
  const signalAligned = indices.map((idx) => signal[idx] ?? 0);
  const pxRetsAligned = indices.map((idx) => pxRets[idx] ?? 0);
  const ic = informationCoefficient(signalAligned, pxRetsAligned);
  // Permutation inputs use the de-overlapped chain: lagged positions vs the
  // gross hold-period forward return at those same indices.
  const fwdByIdx = forwardReturns(pxRets, holdDays);
  const swapSums = forwardReturns(swapDiff, holdDays);
  const permSignal = deover.positions;
  const permForward = deover.indices.map((idx) => (fwdByIdx[idx] ?? 0) + (swapSums[idx] ?? 0));

  // Permutation test (skip when sharpe <= 0 — no edge possible).
  // Caught in audit-Q2: the old permutationTestSharpe shuffles RETURNS,
  // which is a no-op (Sharpe = mean/std is permutation-invariant → p=1.0
  // always). The new permutationTestSignal shuffles the SIGNAL series,
  // which is the correct test for signal-vs-return alignment. This makes
  // the edge flag actually responsive to real signal-vs-noise structure.
  let perm_p: number;
  if (stats.sharpe <= 0) {
    perm_p = 1.0;
  } else {
    try {
      // Signal-shuffling test on the de-overlapped chain: shuffles lagged
      // positions against gross hold-period forward returns — actually
      // testing signal-vs-return alignment without overlap inflation.
      perm_p = permutationTestSignal(permSignal, permForward, ctx.nPermutations);
    } catch {
      // Fallback to the (no-op) returns-shuffling test if signal/return
      // arrays don't align (e.g., signal is all zeros).
      perm_p = permutationTestSharpe(deover.returns, ctx.nPermutations);
    }
  }

  // Out-of-sample guard: second chronological half of the de-overlapped
  // series must also be positive — in-sample-only edges don't count.
  const oos = secondHalfSharpe(deover.returns, 252 / holdDays);
  const psr = probabilisticSharpe(deover.returns);
  const edge = perm_p < 0.05 && stats.sharpe > 0.3 && (oos.sharpe ?? 0) > 0;

  return {
    pair,
    feature,
    hold_days: holdDays,
    n_obs: stats.n_obs,
    sharpe: stats.sharpe,
    oos_sharpe: oos.sharpe,
    oos_n: oos.n,
    psr,
    win_rate: stats.win_rate,
    cagr: stats.cagr,
    max_dd: stats.max_dd,
    mean_daily: stats.mean_daily,
    t_stat: stats.t_stat,
    p_value: stats.p_value,
    significant: stats.significant,
    ic,
    perm_p: round(perm_p, 4),
    edge,
  };
}

// ─── Median helper for summary aggregation ──────────────────────────────────
// (median is imported from ./backtest-helpers above)

// ─── Main orchestrator ──────────────────────────────────────────────────────
export async function runFeatureEdgeBacktest(opts?: {
  nPermutations?: number;
  holdDaysList?: number[];
}): Promise<EdgeBacktestResult> {
  const nPerm = opts?.nPermutations ?? N_PERMUTATIONS_DEFAULT;
  const holdDaysList = opts?.holdDaysList ?? HOLD_DAYS_DEFAULT;
  const startedAt = Date.now();

  const runId = await saveMacroRun({
    pipeline: "feature-edge",
    fredApiKeyPresent: Boolean(process.env.FRED_API_KEY),
    status: "running",
    featuresTested: 8,
    pairsTested: 11,
  });

  console.log("=".repeat(65));
  console.log("  FEATURE EDGE BACKTEST — TS port");
  console.log(
    `  pairs=${PAIRS.length} features=8 holdDays=${JSON.stringify(holdDaysList)} nPerm=${nPerm}`
  );
  console.log("=".repeat(65));

  // ── Load data ────────────────────────────────────────────────────────────
  console.log("[1] Loading FX prices from Yahoo...");
  const period1 = new Date(START_DATE + "T00:00:00Z");
  const period2 = new Date();
  const tickers = PAIRS.map(([b, q]) => pairTicker(b, q));
  const candleMap = await fetchYahooMulti(tickers, { period1, period2 }, 5);
  const successfulTickers = Object.keys(candleMap).filter((t) => candleMap[t]!.length > 0);
  console.log(`  Yahoo: ${successfulTickers.length}/${tickers.length} tickers fetched`);

  console.log("[2] Loading FRED macro data (rate / cpi / yield2y / yield10y)...");
  const fredData = await loadFredDataForBacktest();
  const fredCcyCount = Object.keys(fredData).filter((c) => Object.keys(fredData[c]!).length > 0).length;
  console.log(`  FRED: ${fredCcyCount}/8 currencies have at least one series`);

  console.log("[3] Loading COT data...");
  const cotRecords = await loadCot();
  console.log(`  COT: ${cotRecords.length} records`);

  // ── Build asOfDates from the FIRST successfully-fetched ticker (proxy for
  //    FX trading days). All tickers share approximately the same trading days.
  const referenceTicker = successfulTickers[0] ?? tickers[0]!;
  const refCandles = candleMap[referenceTicker] ?? [];
  if (refCandles.length === 0) {
    console.error("  No FX price data available — aborting edge backtest");
    await updateMacroRun(runId, {
      status: "failed",
      durationMs: Date.now() - startedAt,
      error: "No FX price data fetched",
    });
    throw new Error("Edge backtest: no FX price data available");
  }
  const asOfDates = refCandles.map((c) => unixToDateString(c.timestamp));
  // Filter to dates >= AS_OF_START (need 1 year of history before computing
  // signals with rolling 252-day windows).
  const asOfStartFiltered = asOfDates.filter((d) => d >= AS_OF_START);
  const asOfFinal = asOfStartFiltered.length >= 100 ? asOfStartFiltered : asOfDates;
  console.log(`  asOfDates: ${asOfFinal.length} trading days (from ${asOfFinal[0]} to ${asOfFinal[asOfFinal.length - 1]})`);

  // ── Build aligned fxPrices / fxReturns maps ─────────────────────────────
  const fxPrices: Record<string, number[]> = {};
  const fxReturns: Record<string, number[]> = {};
  for (const ticker of tickers) {
    const candles = candleMap[ticker] ?? [];
    if (candles.length === 0) continue;
    // Build date → close map for this ticker
    const dateToClose = new Map<string, number>();
    for (const c of candles) {
      dateToClose.set(unixToDateString(c.timestamp), c.close);
    }
    // Forward-fill onto asOfDates
    let lastClose = NaN;
    const pricesAligned: number[] = [];
    for (const d of asOfFinal) {
      const v = dateToClose.get(d);
      if (v !== undefined && Number.isFinite(v)) {
        lastClose = v;
      }
      pricesAligned.push(lastClose);
    }
    // Trim leading NaN (where lastClose was never set)
    let firstValidIdx = 0;
    while (firstValidIdx < pricesAligned.length && !Number.isFinite(pricesAligned[firstValidIdx]!)) {
      firstValidIdx++;
    }
    const pricesTrimmed = pricesAligned.slice(firstValidIdx);
    const asOfTrimmed = asOfFinal.slice(firstValidIdx);
    const logRets = logReturns(pricesTrimmed);
    // Replace leading NaN logRets with 0
    const logRetsFilled = logRets.map((v) => (Number.isFinite(v) ? v : 0));
    // Align to asOfFinal (pad front with NaN if we trimmed)
    const pricesFull = new Array(firstValidIdx).fill(NaN).concat(pricesTrimmed);
    const retsFull = new Array(firstValidIdx).fill(NaN).concat(logRetsFilled);
    fxPrices[ticker] = pricesFull;
    fxReturns[ticker] = retsFull;
    void asOfTrimmed;
  }

  const ctx: BacktestContext = {
    fredData,
    cotRecords,
    fxPrices,
    fxReturns,
    asOfDates: asOfFinal,
    nPermutations: nPerm,
  };

  // ── Per (holdDays, pair, feature) backtest loop ─────────────────────────
  const allResults: EdgeBacktestRow[] = [];
  const features = [
    "YieldSpread_Z",
    "PPP_Valuation",
    "CurveSlope_Z",
    "RealRate_Z",
    "CarryRaw",
    "COT_Percentile",
    "Seasonality",
    "Momentum_20_60",
  ];

  let totalCounter = 0;
  const totalExpected = PAIRS.length * features.length * holdDaysList.length;
  for (const holdDays of holdDaysList) {
    for (let pairIdx = 0; pairIdx < PAIRS.length; pairIdx++) {
      const [base, quote] = PAIRS[pairIdx]!;
      const ticker = pairTicker(base, quote);
      const pair = pairLabel(base, quote);

      if (!fxPrices[ticker]) {
        console.log(`  ⚠ ${pair}: price data missing — skipping`);
        continue;
      }

      for (const feature of features) {
        totalCounter++;
        try {
          const row = runSingleFeatureBacktest(ctx, { base, quote, feature, holdDays });
          if (!row) continue;
          allResults.push(row);

          if (totalCounter % 10 === 0 || totalCounter === totalExpected) {
            console.log(
              `  [${totalCounter}/${totalExpected}] pair ${pairIdx + 1}/${PAIRS.length} ${pair} ` +
                `feature ${feature} hold ${holdDays}d — SR=${row.sharpe} perm_p=${row.perm_p} ` +
                `edge=${row.edge ? "✓" : "✗"}`
            );
          }
        } catch (e: unknown) {
          console.warn(`  ⚠ ${pair} ${feature}: ${(e instanceof Error ? e.message : String(e))}`);
        }
      }
    }
  }

  console.log(`[4] Backtest complete — ${allResults.length}/${totalExpected} rows generated`);

  // ── Multiple-testing correction ─────────────────────────────────────────
  // allResults has one perm_p per (pair, feature, holdDays) — up to 352 of
  // them in one run. Flagging `edge` off perm_p directly (as this used to)
  // ignores that testing that many hypotheses at once inflates the false
  // positive rate; Benjamini-Hochberg adjusts for it. This REPLACES the
  // `edge` value each row's runSingleFeatureBacktest() computed internally.
  {
    const qValues = benjaminiHochberg(allResults.map((r) => r.perm_p));
    allResults.forEach((row, i) => {
      row.q_value = round(qValues[i]!, 4);
      row.edge = qValues[i]! < 0.05 && row.sharpe > 0.3 && (row.oos_sharpe ?? 0) > 0;
    });
    const rawEdgeCount = allResults.filter((r) => r.perm_p < 0.05 && r.sharpe > 0.3).length;
    const correctedEdgeCount = allResults.filter((r) => r.edge).length;
    console.log(
      `  FDR correction: ${rawEdgeCount} would pass on raw p<0.05, ${correctedEdgeCount} pass after correction`
    );
  }

  // ── Persist to Prisma ─────────────────────────────────────────────────────
  console.log("[5] Persisting to Prisma...");
  const generatedAt = new Date()
    .toISOString()
    .replace("T", " ")
    .slice(0, 19) + " UTC";
  const generatedAtDate = new Date();
  let persisted = 0;
  for (const row of allResults) {
    try {
      await db.qmFeatureEdgeResult.upsert({
        where: {
          pair_feature_holdDays: {
            pair: row.pair,
            feature: row.feature,
            holdDays: row.hold_days,
          },
        },
        create: {
          pair: row.pair,
          feature: row.feature,
          holdDays: row.hold_days,
          nObs: row.n_obs,
          sharpe: row.sharpe,
          winRate: row.win_rate,
          cagr: row.cagr,
          maxDd: row.max_dd,
          meanDaily: row.mean_daily,
          tStat: row.t_stat,
          pValue: row.p_value,
          significant: row.significant,
          ic: row.ic,
          permP: row.perm_p,
          qValue: row.q_value,
          oosSharpe: row.oos_sharpe,
          oosN: row.oos_n,
          psr: row.psr,
          edge: row.edge,
          generatedAt: generatedAtDate,
        },
        update: {
          nObs: row.n_obs,
          sharpe: row.sharpe,
          winRate: row.win_rate,
          cagr: row.cagr,
          maxDd: row.max_dd,
          meanDaily: row.mean_daily,
          tStat: row.t_stat,
          pValue: row.p_value,
          significant: row.significant,
          ic: row.ic,
          permP: row.perm_p,
          qValue: row.q_value,
          oosSharpe: row.oos_sharpe,
          oosN: row.oos_n,
          psr: row.psr,
          edge: row.edge,
          generatedAt: generatedAtDate,
        },
      });
      persisted++;
    } catch (e: unknown) {
      console.warn(`  [PERSIST] upsert failed for ${row.pair}/${row.feature}/H${row.hold_days}: ${(e instanceof Error ? e.message : String(e))}`);
    }
  }
  console.log(`  persisted ${persisted}/${allResults.length} rows`);

  // ── Build summary, best_per_pair, top_edges ────────────────────────────
  const summary = buildSummary(allResults, features, holdDaysList);
  const bestPerPair = buildBestPerPair(allResults);
  const topEdges = buildTopEdges(allResults);
  const edgeCount = allResults.filter((r) => r.edge).length;

  const result: EdgeBacktestResult = {
    generated_at: generatedAt,
    total_tests: allResults.length,
    pairs_tested: new Set(allResults.map((r) => r.pair)).size,
    features_tested: new Set(allResults.map((r) => r.feature)).size,
    edge_count: edgeCount,
    summary,
    best_per_pair: bestPerPair,
    top_edges: topEdges,
  };

  await updateMacroRun(runId, {
    status: "success",
    pairsTested: PAIRS.length,
    featuresTested: features.length,
    durationMs: Date.now() - startedAt,
  });

  console.log(`[6] Done. edge_count=${edgeCount}, duration=${Date.now() - startedAt}ms`);
  return result;
}

function buildSummary(
  rows: EdgeBacktestRow[],
  features: string[],
  holdDaysList: number[]
): EdgeBacktestSummaryRow[] {
  const summary: EdgeBacktestSummaryRow[] = [];
  for (const feature of features) {
    for (const hold of holdDaysList) {
      const sub = rows.filter((r) => r.feature === feature && r.hold_days === hold);
      if (sub.length === 0) continue;
      const sharpes = sub.map((r) => r.sharpe);
      const pairsWithEdge = sub.filter((r) => r.edge).length;
      const ics = sub.map((r) => r.ic).filter((v): v is number => v != null);
      const permPs = sub.map((r) => r.perm_p);
      const cagrs = sub.map((r) => r.cagr);
      const sigs = sub.filter((r) => r.significant).length;
      summary.push({
        feature,
        hold_days: hold,
        pairs_tested: sub.length,
        pairs_with_edge: pairsWithEdge,
        mean_sharpe: round(mean(sharpes), 4),
        mean_oos_sharpe: round(mean(sub.map((r) => r.oos_sharpe ?? 0)), 4),
        median_sharpe: round(median(sharpes), 3),
        mean_win_rate: round(mean(sub.map((r) => r.win_rate)), 4),
        mean_ic: round(ics.length > 0 ? mean(ics) : 0, 4),
        mean_perm_p: round(mean(permPs), 4),
        mean_cagr: round(mean(cagrs), 4),
        pct_significant: round(sigs / sub.length, 4),
        edge_rate: round(pairsWithEdge / sub.length, 3),
      });
    }
  }
  // Sort by hold_days asc, then mean_sharpe desc (matches Python)
  summary.sort((a, b) => {
    if (a.hold_days !== b.hold_days) return a.hold_days - b.hold_days;
    return b.mean_sharpe - a.mean_sharpe;
  });
  return summary;
}

function buildBestPerPair(rows: EdgeBacktestRow[]): EdgeBacktestBestPerPair[] {
  // 1-day hold only, top Sharpe per pair.
  const d1 = rows.filter((r) => r.hold_days === 1);
  const byPair = new Map<string, EdgeBacktestRow>();
  for (const r of d1) {
    const cur = byPair.get(r.pair);
    if (!cur || r.sharpe > cur.sharpe) {
      byPair.set(r.pair, r);
    }
  }
  return Array.from(byPair.values())
    .map((r) => ({
      pair: r.pair,
      feature: r.feature,
      sharpe: r.sharpe,
      oos_sharpe: r.oos_sharpe,
      psr: r.psr,
      win_rate: r.win_rate,
      ic: r.ic,
      perm_p: r.perm_p,
      cagr: r.cagr,
      max_dd: r.max_dd,
      edge: r.edge,
    }))
    .sort((a, b) => b.sharpe - a.sharpe);
}

function buildTopEdges(rows: EdgeBacktestRow[]): EdgeBacktestTopEdge[] {
  return rows
    .filter((r) => r.edge)
    .sort((a, b) => b.sharpe - a.sharpe)
    .slice(0, 10)
    .map((r) => ({
      pair: r.pair,
      feature: r.feature,
      hold_days: r.hold_days,
      sharpe: r.sharpe,
      oos_sharpe: r.oos_sharpe,
      psr: r.psr,
      win_rate: r.win_rate,
      ic: r.ic,
      perm_p: r.perm_p,
      cagr: r.cagr,
      max_dd: r.max_dd,
    }));
}

// Unused imports kept for future rolling helpers (combo engine reuses them).
void rollingMean;
void rollingStd;
void rollingRankPercentile;
void clamp;
void std;


// MACROSYNERGY: Transaction Cost Checks (practical-transaction-cost-checks)
export interface TCCheckResult { spread: number; slippage: number; tcPerTrade: number; annualTC: number; netSharpe: number; survives: boolean; maxPosition: number; assessment: string; }
const SPREAD_ESTIMATES: Record<string, number> = { "FX_MAJOR": 1.5, "FX_CROSS": 3.0, "FX_EM": 8.0, "INDEX": 1.0, "COMMODITY": 5.0, "CRYPTO": 10.0 };
function classifyAsset(pair: string): string { const p = pair.toUpperCase(); const majors = ["EURUSD","USDJPY","GBPUSD","USDCHF","AUDUSD","USDCAD","NZDUSD"]; const crosses = ["EURJPY","GBPJPY","EURGBP","EURCHF","AUDJPY","CADJPY","NZDJPY","GBPAUD","EURAUD"]; if (majors.includes(p)) return "FX_MAJOR"; if (crosses.includes(p)) return "FX_CROSS"; if (p.includes("MXN")||p.includes("TRY")||p.includes("ZAR")) return "FX_EM"; if (p.includes("SPX")||p.includes("GER")||p.includes("JAP")) return "INDEX"; if (p.includes("XAU")||p.includes("OIL")||p.includes("WTI")) return "COMMODITY"; if (p.includes("BTC")||p.includes("ETH")) return "CRYPTO"; return "FX_MAJOR"; }
export function checkTransactionCosts(config: { pair: string; grossSharpe: number; tradesPerYear: number; avgHoldingDays: number; accountSize: number; }): TCCheckResult {
  const ac = classifyAsset(config.pair); const spread = SPREAD_ESTIMATES[ac] ?? 2.0; const slippage = spread * 0.5; const tcPerTrade = 2 * (spread / 2 + slippage); const pv = ac.startsWith("FX") ? 0.0001 : 0.001; const annualTC = tcPerTrade * pv * config.tradesPerYear; const tcDrag = annualTC * Math.sqrt(252 / (config.tradesPerYear * config.avgHoldingDays || 1)); const netSharpe = config.grossSharpe - tcDrag * 0.1; const survives = netSharpe > 0.5; const maxPosition = survives ? (config.accountSize * 0.1) / (annualTC * 10) : 0;
  const assessment = survives ? `Alpha SURVIVES. Net Sharpe: ${netSharpe.toFixed(2)} (gross: ${config.grossSharpe.toFixed(2)}). Annual TC: ${(annualTC*100).toFixed(2)}%.` : `Alpha FAILS TC. Net Sharpe: ${netSharpe.toFixed(2)}. TC too high: ${(annualTC*100).toFixed(2)}%.`;
  return { spread, slippage, tcPerTrade, annualTC, netSharpe, survives, maxPosition, assessment };
}
