// ─── Feature Combination Backtest Engine ──────────────────────────────────
//
// Faithful TypeScript port of `python-engine/feature_combination_backtest.py`.
//
// Extends the single-feature edge backtest with composite-signal testing:
//   1. Build signal matrix (all 8 features) per pair
//   2. Greedy correlation filter (drop features >0.60 correlated)
//   3. Top-N feature selector (best Sharpe per pair × hold_days from edge results)
//   4. Build composite signals via equal_weight / rank_average
//   5. Walk-forward backtest with permutation test + IC
//   6. Regime-conditional Sharpe (RISK_ON vs RISK_OFF via VIX)
//   7. Lift vs best single feature
//
// Persist to Prisma `QmFeatureComboResult` (unique [pair, comboName, method, holdDays]).

import { db } from "@/lib/db";
import { fetchYahooCandles } from "./yahoo-fetch";
import { loadCot } from "./cot";
import {
  COT_CONTRACTS,
  FRED_SERIES,
  MAJOR_PAIRS,
} from "./constants";
import { saveMacroRun, updateMacroRun } from "./persist";
import type { CotRecord, FredDataMap, FredFactor, FredSeries } from "./types";
import {
  alignObservations,
  benjaminiHochberg,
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
  pctChange,
  permutationTestSharpe,
  permutationTestSignal,
  rollingRankPercentile,
  rollingStd,
  rollingZScore,
  round,
  shift,
  spearmanCorrelation,
  std,
  unixToDateString,
} from "./backtest-helpers";
import {
  sigCarryRaw,
  sigCotPercentile,
  sigCurveSlopeZ,
  sigPppValuation,
  sigPriceMomentum,
  sigRealRateZ,
  sigSeasonality,
  sigYieldSpreadZ,
  type EdgeBacktestBestPerPair,
  type EdgeBacktestResult,
} from "./backtest-edge";
import { fetchFredSeries } from "./fred";
import { fetchFredFirstReleaseSeries } from "./fred-vintage";

// ─── CONFIG ─────────────────────────────────────────────────────────────────
const CORR_THRESHOLD = 0.60;
const MIN_FEATURES = 2;
const MAX_FEATURES = 5;
const HOLD_DAYS_FOCUS_DEFAULT = [5, 10, 20];
// See backtest-edge.ts for why this moved from 100 to 1000 — same
// reasoning, and the combo engine runs roughly 3x more tests per run
// (~1,100 vs ~350), so imprecise p-values here are, if anything, worse.
const N_PERMUTATIONS_DEFAULT = 1000;
const MIN_OBS = 100;
const START_DATE = "2015-01-01";
const AS_OF_START = "2016-01-01";

// Pairs to test (matches the 11-pair list from feature_edge_backtest.py)
const COMBO_PAIRS: Array<[string, string]> = [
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

// Use MAJOR_PAIRS import to silence unused-var lint (Phase 1 module re-exports it).
void MAJOR_PAIRS;

// ─── Output shape (matches feature_combo_results.json) ──────────────────────
export interface ComboBacktestRow {
  pair: string;
  combo_name: string;
  features: string;
  n_features: number;
  method: string;
  hold_days: number;
  sharpe: number;
  oos_sharpe: number | null;
  oos_n: number;
  psr: number | null;
  win_rate: number;
  cagr: number;
  max_dd: number;
  t_stat: number;
  p_value: number;
  significant: boolean;
  ic: number;
  perm_p: number;
  q_value?: number;
  edge: boolean;
  beats_single: boolean;
  best_single_sharpe: number;
  lift: number;
  sharpe_risk_on: number | null;
  sharpe_risk_off: number | null;
  sharpe_neutral: number | null;
  n_risk_on: number;
  n_risk_off: number;
}

export interface ComboBacktestBestPerPair {
  pair: string;
  best_combo: string;
  features: string[];
  method: string;
  hold_days: number;
  sharpe: number;
  oos_sharpe: number | null;
  psr: number | null;
  best_single_sharpe: number;
  lift: number;
  ic: number;
  perm_p: number;
  edge: boolean;
  sharpe_risk_on: number | null;
  sharpe_risk_off: number | null;
}

export interface ComboBacktestTop {
  pair: string;
  combo_name: string;
  features: string[];
  method: string;
  hold_days: number;
  sharpe: number;
  oos_sharpe: number | null;
  psr: number | null;
  best_single_sharpe: number;
  ic: number;
  perm_p: number;
  edge: boolean;
}

export interface ComboBacktestResult {
  generated_at: string;
  total_combos_tested: number;
  combos_beating_single: number;
  confirmed_edges: number;
  improvement_rate: number;
  best_per_pair: ComboBacktestBestPerPair[];
  top_combos: ComboBacktestTop[];
}

// ─── FRED loader (backtest-specific, observationStart=2015) ────────────────
async function loadFredDataForCombo(): Promise<FredDataMap> {
  const data: FredDataMap = {};
  const factors: FredFactor[] = ["rate", "cpi", "yield2y", "yield10y"];
  const tasks: Array<{ ccy: string; factor: FredFactor; sid: string }> = [];
  for (const ccy of Object.keys(FRED_SERIES)) {
    const sm = FRED_SERIES[ccy]!;
    data[ccy] = {};
    for (const f of factors) {
      const sid = sm[f];
      if (sid) tasks.push({ ccy, factor: f, sid });
    }
  }
  let cursor = 0;
  async function worker() {
    while (cursor < tasks.length) {
      const i = cursor++;
      const { ccy, factor, sid } = tasks[i]!;
      // CPI: ALFRED first-release vintage series when available (free),
      // else plain series with publication-lag alignment downstream.
      let series: FredSeries = [];
      if (factor === "cpi") {
        const vintage = await fetchFredFirstReleaseSeries(sid, { observationStart: START_DATE });
        if (vintage.length > 24) series = vintage;
      }
      if (series.length === 0) {
        series = await fetchFredSeries(sid, {
          observationStart: START_DATE,
          useCache: false,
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
  // Alias yield10y → yield2y for non-USD currencies (Python source did this).
  for (const ccy of Object.keys(FRED_SERIES)) {
    if (!data[ccy]!.yield2y && data[ccy]!.yield10y) {
      data[ccy]!.yield2y = data[ccy]!.yield10y;
    }
  }
  return data;
}

// ─── FRED series alignment (mirrors backtest-edge.ts) ──────────────────────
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
  const lagDays = FRED_PUBLICATION_LAG_DAYS[factor] ?? 1;
  const dates = series.map((o) => shiftIsoDate(o.date, lagDays));
  const values = series.map((o) => o.value);
  return alignObservations(dates, values, asOfDates, 60);
}

// ─── Build signal matrix (all 8 features) for a pair ────────────────────────
function buildSignalMatrix(
  base: string,
  quote: string,
  fredData: FredDataMap,
  cotRecords: CotRecord[],
  fxPrices: number[],
  asOfDates: string[],
  ticker: string
): Record<string, number[]> {
  const matrix: Record<string, number[]> = {};
  try {
    matrix["YieldSpread_Z"] = sigYieldSpreadZ(base, quote, fredData, asOfDates);
  } catch (e: unknown) {
    void e;
  }
  try {
    matrix["PPP_Valuation"] = sigPppValuation(base, quote, fredData, asOfDates);
  } catch (e: unknown) {
    void e;
  }
  try {
    matrix["CurveSlope_Z"] = sigCurveSlopeZ(base, quote, fredData, asOfDates);
  } catch (e: unknown) {
    void e;
  }
  try {
    matrix["RealRate_Z"] = sigRealRateZ(base, quote, fredData, asOfDates);
  } catch (e: unknown) {
    void e;
  }
  try {
    matrix["CarryRaw"] = sigCarryRaw(base, quote, fredData, asOfDates);
  } catch (e: unknown) {
    void e;
  }
  try {
    matrix["COT_Percentile"] = sigCotPercentile(base, quote, cotRecords, asOfDates);
  } catch (e: unknown) {
    void e;
  }
  try {
    matrix["Seasonality"] = sigSeasonality(base, quote, fxPrices, asOfDates, ticker);
  } catch (e: unknown) {
    void e;
  }
  try {
    matrix["Momentum_20_60"] = sigPriceMomentum(fxPrices, asOfDates);
  } catch (e: unknown) {
    void e;
  }
  return matrix;
}

// ─── Correlation filter (greedy, by variance) ──────────────────────────────
function filterCorrelatedFeatures(
  matrix: Record<string, number[]>,
  threshold: number
): string[] {
  const features = Object.keys(matrix);
  if (features.length < 2) return features.slice();

  // Rank features by variance (descending) — Python: `signal_matrix.var().sort_values(ascending=False)`
  const varianceByFeature = features.map((f) => {
    const arr = matrix[f]!.filter((v) => Number.isFinite(v));
    const m = mean(arr);
    const variance = arr.reduce((s, v) => s + (v - m) * (v - m), 0) / Math.max(1, arr.length);
    return { feature: f, variance };
  });
  varianceByFeature.sort((a, b) => b.variance - a.variance);
  const ranked = varianceByFeature.map((v) => v.feature);

  // Pearson correlation matrix (absolute value)
  const corrMatrix: Record<string, Record<string, number>> = {};
  for (const f1 of features) {
    corrMatrix[f1] = {};
    for (const f2 of features) {
      if (f1 === f2) {
        corrMatrix[f1]![f2] = 1.0;
      } else {
        corrMatrix[f1]![f2] = Math.abs(pearson(matrix[f1]!, matrix[f2]!));
      }
    }
  }

  // Greedy keep: for each feature (in variance order), keep if its max corr
  // with already-kept features < threshold.
  const kept: string[] = [];
  for (const feat of ranked) {
    if (kept.length === 0) {
      kept.push(feat);
      continue;
    }
    let maxCorr = 0;
    for (const k of kept) {
      const c = corrMatrix[feat]![k]!;
      if (c > maxCorr) maxCorr = c;
    }
    if (maxCorr < threshold) kept.push(feat);
  }
  return kept;
}

function pearson(x: number[], y: number[]): number {
  const n = Math.min(x.length, y.length);
  if (n < 2) return 0;
  // Build finite pairs
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(x[i]) && Number.isFinite(y[i])) {
      xs.push(x[i]!);
      ys.push(y[i]!);
    }
  }
  const m = xs.length;
  if (m < 2) return 0;
  const mx = mean(xs);
  const my = mean(ys);
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < m; i++) {
    const a = xs[i]! - mx;
    const b = ys[i]! - my;
    num += a * b;
    dx += a * a;
    dy += b * b;
  }
  const denom = Math.sqrt(dx * dy);
  return denom > 0 ? num / denom : 0;
}

// ─── Composite signal builder ──────────────────────────────────────────────
function buildCompositeSignal(
  matrix: Record<string, number[]>,
  features: string[],
  method: string,
  asOfDatesLength: number
): number[] {
  if (features.length === 0) return new Array(asOfDatesLength).fill(0);

  if (method === "equal_weight") {
    // Normalize each feature by rolling 252-day std, then average.
    const normed: number[][] = [];
    for (const f of features) {
      const col = matrix[f]!;
      const rstd = rollingStd(col, 252, 60);
      const norm = col.map((v, i) => {
        const s = rstd[i];
        if (Number.isFinite(v) && Number.isFinite(s) && s > 0) return v / s;
        return 0;
      });
      normed.push(norm);
    }
    const out = new Array<number>(asOfDatesLength).fill(0);
    for (let i = 0; i < asOfDatesLength; i++) {
      let sum = 0;
      let count = 0;
      for (const col of normed) {
        if (Number.isFinite(col[i])) {
          sum += col[i]!;
          count++;
        }
      }
      out[i] = count > 0 ? sum / count : 0;
    }
    return out;
  }

  if (method === "rank_average") {
    // Convert each feature to its rolling 252-day percentile rank (centered 0.5),
    // then average. Port of Python `rolling_rank` lambda.
    const ranked: number[][] = [];
    for (const f of features) {
      const col = matrix[f]!;
      const pct = rollingRankPercentile(col, 252, 60);
      const centered = pct.map((v) => (Number.isFinite(v) ? v - 0.5 : 0));
      ranked.push(centered);
    }
    const out = new Array<number>(asOfDatesLength).fill(0);
    for (let i = 0; i < asOfDatesLength; i++) {
      let sum = 0;
      let count = 0;
      for (const col of ranked) {
        if (Number.isFinite(col[i])) {
          sum += col[i]!;
          count++;
        }
      }
      out[i] = count > 0 ? sum / count : 0;
    }
    return out;
  }

  // Unknown method → fall back to equal-weight
  return buildCompositeSignal(matrix, features, "equal_weight", asOfDatesLength);
}

// ─── Information coefficient (port of ic_combo) ─────────────────────────────
function icCombo(signal: number[], priceReturns: number[]): number {
  const sigLagged = shift(signal, 1);
  // fwd = price_returns.rolling(5).sum().shift(-5)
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
  const fwd = new Array<number>(n).fill(NaN);
  for (let i = 0; i + 5 < n; i++) fwd[i] = trailing[i + 5]!;

  const x: number[] = [];
  const y: number[] = [];
  for (let i = 0; i < Math.min(sigLagged.length, fwd.length); i++) {
    if (Number.isFinite(sigLagged[i]) && Number.isFinite(fwd[i]!)) {
      x.push(sigLagged[i]!);
      y.push(fwd[i]!);
    }
  }
  if (x.length < 50) return 0;
  return round(spearmanCorrelation(x, y), 4);
}

// ─── Regime series (VIX-based) ─────────────────────────────────────────────
//   Fetches ^VIX from Yahoo. regime = +1 if VIX<16, -1 if VIX>25, 0 otherwise.
async function computeRegimeSeries(asOfDates: string[]): Promise<number[]> {
  const period1 = new Date(START_DATE + "T00:00:00Z");
  const period2 = new Date();
  const candles = await fetchYahooCandles("^VIX", { period1, period2, interval: "1d" });
  if (candles.length === 0) {
    console.warn("  [REGIME] VIX fetch failed — using neutral regime");
    return new Array(asOfDates.length).fill(0);
  }
  const dateToClose = new Map<string, number>();
  for (const c of candles) {
    dateToClose.set(unixToDateString(c.timestamp), c.close);
  }
  let lastVix = NaN;
  const out = new Array<number>(asOfDates.length).fill(0);
  for (let i = 0; i < asOfDates.length; i++) {
    const d = asOfDates[i];
    const v = dateToClose.get(d);
    if (v !== undefined && Number.isFinite(v)) {
      lastVix = v;
    }
    if (Number.isFinite(lastVix)) {
      if (lastVix < 16) out[i] = 1;
      else if (lastVix > 25) out[i] = -1;
      else out[i] = 0;
    } else {
      out[i] = 0;
    }
  }
  return out;
}

// ─── Regime-conditional stats (split by regime) ────────────────────────────
function regimeConditionalStats(
  strategyReturns: number[],
  indices: number[],
  regime: number[]
): {
  sharpe_risk_on: number | null;
  sharpe_risk_off: number | null;
  sharpe_neutral: number | null;
  n_risk_on: number;
  n_risk_off: number;
} {
  const rOn: number[] = [];
  const rOff: number[] = [];
  const rNeutral: number[] = [];
  for (let i = 0; i < strategyReturns.length; i++) {
    const idx = indices[i]!;
    const reg = regime[idx];
    if (!Number.isFinite(reg)) continue;
    const r = strategyReturns[i]!;
    if (reg === 1) rOn.push(r);
    else if (reg === -1) rOff.push(r);
    else rNeutral.push(r);
  }
  function sharpe(vals: number[]): number | null {
    if (vals.length < 20) return null;
    const m = mean(vals);
    const s = std(vals, 0);
    if (s <= 0) return 0;
    return round((m / s) * Math.sqrt(252), 3);
  }
  return {
    sharpe_risk_on: sharpe(rOn),
    sharpe_risk_off: sharpe(rOff),
    sharpe_neutral: sharpe(rNeutral),
    n_risk_on: rOn.length,
    n_risk_off: rOff.length,
  };
}

// ─── Main orchestrator ──────────────────────────────────────────────────────
export async function runFeatureComboBacktest(
  edgeResult: EdgeBacktestResult | null,
  opts?: {
    nPermutations?: number;
    holdDaysList?: number[];
    methods?: string[];
  }
): Promise<ComboBacktestResult> {
  const nPerm = opts?.nPermutations ?? N_PERMUTATIONS_DEFAULT;
  const holdDaysList = opts?.holdDaysList ?? HOLD_DAYS_FOCUS_DEFAULT;
  const methods = opts?.methods ?? ["equal_weight", "rank_average"];
  const startedAt = Date.now();

  const runId = await saveMacroRun({
    pipeline: "feature-combo",
    fredApiKeyPresent: Boolean(process.env.FRED_API_KEY),
    status: "running",
    pairsTested: COMBO_PAIRS.length,
  });

  console.log("=".repeat(65));
  console.log("  FEATURE COMBINATION BACKTEST — TS port");
  console.log(
    `  pairs=${COMBO_PAIRS.length} holdDays=${JSON.stringify(holdDaysList)} methods=${JSON.stringify(methods)} nPerm=${nPerm}`
  );
  console.log("=".repeat(65));

  // ── Load FX prices ─────────────────────────────────────────────────────────
  console.log("[1] Loading FX prices from Yahoo...");
  const period1 = new Date(START_DATE + "T00:00:00Z");
  const period2 = new Date();
  const tickers = COMBO_PAIRS.map(([b, q]) => `${b}${q}=X`);
  // Use dynamic import to avoid circular dep with yahoo-fetch (we already import fetchYahooCandles above)
  const { fetchYahooMulti } = await import("./yahoo-fetch");
  const candleMap = await fetchYahooMulti(tickers, { period1, period2 }, 5);
  const successfulTickers = Object.keys(candleMap).filter((t) => candleMap[t]!.length > 0);
  console.log(`  Yahoo: ${successfulTickers.length}/${tickers.length} tickers fetched`);

  console.log("[2] Loading FRED data...");
  const fredData = await loadFredDataForCombo();
  console.log(`  FRED: ${Object.keys(fredData).filter((c) => Object.keys(fredData[c]!).length > 0).length}/8 currencies have data`);

  console.log("[3] Loading COT data...");
  const cotRecords = await loadCot();
  console.log(`  COT: ${cotRecords.length} records`);

  // Build asOfDates from first ticker
  const refTicker = successfulTickers[0] ?? tickers[0]!;
  const refCandles = candleMap[refTicker] ?? [];
  if (refCandles.length === 0) {
    console.error("  No FX price data available — aborting combo backtest");
    await updateMacroRun(runId, {
      status: "failed",
      durationMs: Date.now() - startedAt,
      error: "No FX price data fetched",
    });
    throw new Error("Combo backtest: no FX price data available");
  }
  const asOfDates = refCandles.map((c) => unixToDateString(c.timestamp));
  const asOfStartFiltered = asOfDates.filter((d) => d >= AS_OF_START);
  const asOfFinal = asOfStartFiltered.length >= 100 ? asOfStartFiltered : asOfDates;
  console.log(`  asOfDates: ${asOfFinal.length} trading days`);

  // ── Build aligned fxPrices / fxReturns ──────────────────────────────────────
  const fxPrices: Record<string, number[]> = {};
  const fxReturns: Record<string, number[]> = {};
  for (const ticker of tickers) {
    const candles = candleMap[ticker] ?? [];
    if (candles.length === 0) continue;
    const dateToClose = new Map<string, number>();
    for (const c of candles) {
      dateToClose.set(unixToDateString(c.timestamp), c.close);
    }
    let lastClose = NaN;
    const pricesAligned: number[] = [];
    for (const d of asOfFinal) {
      const v = dateToClose.get(d);
      if (v !== undefined && Number.isFinite(v)) {
        lastClose = v;
      }
      pricesAligned.push(lastClose);
    }
    let firstValidIdx = 0;
    while (firstValidIdx < pricesAligned.length && !Number.isFinite(pricesAligned[firstValidIdx]!)) {
      firstValidIdx++;
    }
    const pricesTrimmed = pricesAligned.slice(firstValidIdx);
    const logRets = logReturns(pricesTrimmed);
    const logRetsFilled = logRets.map((v) => (Number.isFinite(v) ? v : 0));
    fxPrices[ticker] = new Array(firstValidIdx).fill(NaN).concat(pricesTrimmed);
    fxReturns[ticker] = new Array(firstValidIdx).fill(NaN).concat(logRetsFilled);
  }

  // ── Build regime series (VIX) ──────────────────────────────────────────────
  console.log("[4] Loading VIX for regime series...");
  const regime = await computeRegimeSeries(asOfFinal);
  const nRiskOn = regime.filter((v) => v === 1).length;
  const nRiskOff = regime.filter((v) => v === -1).length;
  console.log(`  regime: ${nRiskOn} RISK_ON / ${nRiskOff} RISK_OFF days`);

  // ── Build best_single_sharpe lookup from Prisma ───────────────────────────
  //   For each (pair, hold_days), the max single-feature Sharpe.
  const bestSingleSharpeMap = new Map<string, number>();
  if (edgeResult) {
    try {
      const rows = await db.qmFeatureEdgeResult.findMany({
        where: { pair: { in: COMBO_PAIRS.map(([b, q]) => `${b}/${q}`) } },
      });
      for (const r of rows) {
        const key = `${r.pair}|${r.holdDays}`;
        const existing = bestSingleSharpeMap.get(key);
        if (existing === undefined || r.sharpe > existing) {
          bestSingleSharpeMap.set(key, r.sharpe);
        }
      }
      console.log(`  best_single_sharpe: ${bestSingleSharpeMap.size} (pair × holdDays) entries`);
    } catch (e: unknown) {
      console.warn(`  [PERSIST] failed to load edge rows: ${(e instanceof Error ? e.message : String(e))}`);
    }
  }

  // ── Main loop: per pair × hold_days × combo × method ──────────────────────
  const comboResults: ComboBacktestRow[] = [];
  let comboCounter = 0;
  for (let pairIdx = 0; pairIdx < COMBO_PAIRS.length; pairIdx++) {
    const [base, quote] = COMBO_PAIRS[pairIdx]!;
    const ticker = `${base}${quote}=X`;
    const pair = `${base}/${quote}`;
    const prices = fxPrices[ticker];
    const pxRets = fxReturns[ticker];
    if (!prices || !pxRets) {
      console.log(`  ⚠ ${pair}: price data missing — skipping`);
      continue;
    }

    console.log(`\n── ${pair} ──────────────────────────────────────────`);

    // Swap accrual from the policy-rate differential (free FRED series).
    const swapDiff = swapDiffDailyFromRates(
      getFredSeriesAligned(base, "rate", fredData, asOfFinal),
      getFredSeriesAligned(quote, "rate", fredData, asOfFinal),
    );

    const matrix = buildSignalMatrix(base, quote, fredData, cotRecords, prices, asOfFinal, ticker);
    if (Object.keys(matrix).length === 0) {
      console.log(`  ⚠ No signals built for ${pair} — skipping`);
      continue;
    }

    const uncorrelated = filterCorrelatedFeatures(matrix, CORR_THRESHOLD);
    const dropped = Object.keys(matrix).filter((f) => !uncorrelated.includes(f));
    console.log(`  uncorrelated (${uncorrelated.length}): ${uncorrelated.join(", ")}`);
    if (dropped.length > 0) {
      console.log(`  dropped (corr > ${CORR_THRESHOLD}): ${dropped.join(", ")}`);
    }

    for (const holdDays of holdDaysList) {
      // Top-N features by single-feature Sharpe (corr-filtered).
      // We need all edge rows for this pair × hold_days to pick top 4 by Sharpe.
      let topBySharpe: string[] = [];
      try {
        const edgeRows = await db.qmFeatureEdgeResult.findMany({
          where: { pair, holdDays },
          orderBy: { sharpe: "desc" },
          take: 4,
        });
        topBySharpe = edgeRows
          .filter((r) => r.sharpe > 0)
          .map((r) => r.feature);
        if (topBySharpe.length < MIN_FEATURES) {
          topBySharpe = edgeRows.map((r) => r.feature);
        }
      } catch (e: unknown) {
        void e;
      }

      let topUncorr = topBySharpe.filter((f) => uncorrelated.includes(f));
      if (topUncorr.length < MIN_FEATURES) {
        topUncorr = uncorrelated.slice(0, MAX_FEATURES);
      }

      // Build combos_to_test map (preserves insertion order)
      const combosToTest: Record<string, string[]> = {};
      combosToTest[`top_uncorr_${topUncorr.length}`] = topUncorr;
      combosToTest[`all_uncorr_${uncorrelated.length}`] = uncorrelated.slice(0, MAX_FEATURES);

      // All 2-feature combos from first 6 uncorrelated features (brute force).
      if (uncorrelated.length >= 2) {
        const top6 = uncorrelated.slice(0, 6);
        for (let i = 0; i < top6.length; i++) {
          for (let j = i + 1; j < top6.length; j++) {
            const f1 = top6[i]!;
            const f2 = top6[j]!;
            const comboName = `pair_${f1.slice(0, 6)}_${f2.slice(0, 6)}`;
            combosToTest[comboName] = [f1, f2];
          }
        }
      }

      const bestSingleKey = `${pair}|${holdDays}`;
      const bestSingleSharpe = bestSingleSharpeMap.get(bestSingleKey) ?? 0;

      for (const [comboName, featList] of Object.entries(combosToTest)) {
        if (featList.length < MIN_FEATURES) continue;
        const available = featList.filter((f) => matrix[f]);
        if (available.length < MIN_FEATURES) continue;

        for (const method of methods) {
          comboCounter++;
          try {
            const composite = buildCompositeSignal(matrix, available, method, asOfFinal.length);
            const { returns: fullReturns, indices: fullIndices } = computeStrategyReturns(
              composite,
              pxRets,
              holdDays,
              MIN_OBS
            );
            if (fullReturns.length < MIN_OBS) continue;

            // De-overlapped, cost-adjusted chain for stats/permutation/regime
            // splits (see deoverlapStrategyReturns in backtest-helpers).
            const deover = deoverlapStrategyReturns(composite, pxRets, holdDays, MIN_OBS, BACKTEST_ROUND_TRIP_COST_RETURN, swapDiff);
            if (deover.returns.length < MIN_OBS) continue;
            const stats = computeStats(deover.returns, { periodsPerYear: 252 / holdDays });
            if (!stats) continue;

            // IC stays on the full index set (its helper builds lagged
            // signal + 5d forward returns internally).
            const compositeAligned = fullIndices.map((idx) => composite[idx] ?? 0);
            const pxRetsAligned = fullIndices.map((idx) => pxRets[idx] ?? 0);
            const icVal = icCombo(compositeAligned, pxRetsAligned);
            const fwdAll = forwardReturns(pxRets, holdDays);
            const swapSums = forwardReturns(swapDiff, holdDays);
            const permForward = deover.indices.map((idx) => (fwdAll[idx] ?? 0) + (swapSums[idx] ?? 0));

            // Permutation test.
            // Caught in audit-Q2: the old permutationTestSharpe shuffles RETURNS,
            // a no-op (Sharpe is permutation-invariant → p=1.0 always). Now
            // uses permutationTestSignal which shuffles the SIGNAL series —
            // the correct test for signal-vs-return alignment.
            let perm_p: number;
            if (stats.sharpe <= 0) {
              perm_p = 1.0;
            } else {
              try {
                perm_p = permutationTestSignal(deover.positions, permForward, nPerm);
              } catch {
                perm_p = permutationTestSharpe(deover.returns, nPerm);
              }
            }

            const regStats = regimeConditionalStats(deover.returns, deover.indices, regime);
            const oos = secondHalfSharpe(deover.returns, 252 / holdDays);
            const psr = probabilisticSharpe(deover.returns);

            const isEdge = perm_p < 0.05 && stats.sharpe > 0.3 && (oos.sharpe ?? 0) > 0;
            const beatsSingle = stats.sharpe > bestSingleSharpe;

            const row: ComboBacktestRow = {
              pair,
              combo_name: comboName,
              features: available.join("|"),
              n_features: available.length,
              method,
              hold_days: holdDays,
              sharpe: stats.sharpe,
              oos_sharpe: oos.sharpe,
              oos_n: oos.n,
              psr,
              win_rate: stats.win_rate,
              cagr: stats.cagr,
              max_dd: stats.max_dd,
              t_stat: stats.t_stat,
              p_value: stats.p_value,
              significant: stats.significant,
              ic: icVal,
              perm_p: round(perm_p, 4),
              edge: isEdge,
              beats_single: beatsSingle,
              best_single_sharpe: round(bestSingleSharpe, 3),
              lift: round(stats.sharpe - bestSingleSharpe, 3),
              sharpe_risk_on: regStats.sharpe_risk_on,
              sharpe_risk_off: regStats.sharpe_risk_off,
              sharpe_neutral: regStats.sharpe_neutral,
              n_risk_on: regStats.n_risk_on,
              n_risk_off: regStats.n_risk_off,
            };
            comboResults.push(row);

            const flag = isEdge
              ? "✅ EDGE"
              : beatsSingle
                ? "📈 BEATS"
                : "❌";
            console.log(
              `  ${flag} H${holdDays}d ${method.padEnd(14)} [${comboName.padEnd(28)}] ` +
                `SR=${stats.sharpe >= 0 ? "+" : ""}${stats.sharpe.toFixed(3)} ` +
                `(best=${bestSingleSharpe >= 0 ? "+" : ""}${bestSingleSharpe.toFixed(3)}) ` +
                `IC=${icVal >= 0 ? "+" : ""}${icVal.toFixed(3)} p=${perm_p.toFixed(3)}`
            );
          } catch (e: unknown) {
            console.warn(`  ⚠ ${comboName} ${method}: ${(e instanceof Error ? e.message : String(e))}`);
          }
        }
      }
    }
  }

  console.log(`\n[5] Combo backtest complete — ${comboResults.length} rows`);

  // ── Multiple-testing correction ─────────────────────────────────────────
  // Same reasoning as backtest-edge.ts, larger scale here: up to ~1,100
  // tests per run (11 pairs x ~17 combos x up to 3 hold-days x 2 methods).
  // beats_single is left untouched — it's a direct Sharpe comparison, not
  // a p-value claim, so FDR correction doesn't apply to it.
  {
    const qValues = benjaminiHochberg(comboResults.map((r) => r.perm_p));
    comboResults.forEach((row, i) => {
      row.q_value = round(qValues[i]!, 4);
      row.edge = qValues[i]! < 0.05 && row.sharpe > 0.3 && (row.oos_sharpe ?? 0) > 0;
    });
    const rawEdgeCount = comboResults.filter((r) => r.perm_p < 0.05 && r.sharpe > 0.3).length;
    const correctedEdgeCount = comboResults.filter((r) => r.edge).length;
    console.log(
      `  FDR correction: ${rawEdgeCount} would pass on raw p<0.05, ${correctedEdgeCount} pass after correction`
    );
  }

  // ── Persist to Prisma ─────────────────────────────────────────────────────
  console.log("[6] Persisting to Prisma...");
  const generatedAt = new Date()
    .toISOString()
    .replace("T", " ")
    .slice(0, 19) + " UTC";
  const generatedAtDate = new Date();
  let persisted = 0;
  for (const row of comboResults) {
    try {
      await db.qmFeatureComboResult.upsert({
        where: {
          pair_comboName_method_holdDays: {
            pair: row.pair,
            comboName: row.combo_name,
            method: row.method,
            holdDays: row.hold_days,
          },
        },
        create: {
          pair: row.pair,
          comboName: row.combo_name,
          features: row.features,
          nFeatures: row.n_features,
          method: row.method,
          holdDays: row.hold_days,
          sharpe: row.sharpe,
          bestSingleSharpe: row.best_single_sharpe,
          lift: row.lift,
          ic: row.ic,
          permP: row.perm_p,
          qValue: row.q_value,
          oosSharpe: row.oos_sharpe,
          oosN: row.oos_n,
          psr: row.psr,
          edge: row.edge,
          beatsSingle: row.beats_single,
          sharpeRiskOn: row.sharpe_risk_on,
          sharpeRiskOff: row.sharpe_risk_off,
          sharpeNeutral: row.sharpe_neutral,
          nRiskOn: row.n_risk_on,
          nRiskOff: row.n_risk_off,
          generatedAt: generatedAtDate,
        },
        update: {
          features: row.features,
          nFeatures: row.n_features,
          sharpe: row.sharpe,
          bestSingleSharpe: row.best_single_sharpe,
          lift: row.lift,
          ic: row.ic,
          permP: row.perm_p,
          qValue: row.q_value,
          oosSharpe: row.oos_sharpe,
          oosN: row.oos_n,
          psr: row.psr,
          edge: row.edge,
          beatsSingle: row.beats_single,
          sharpeRiskOn: row.sharpe_risk_on,
          sharpeRiskOff: row.sharpe_risk_off,
          sharpeNeutral: row.sharpe_neutral,
          nRiskOn: row.n_risk_on,
          nRiskOff: row.n_risk_off,
          generatedAt: generatedAtDate,
        },
      });
      persisted++;
    } catch (e: unknown) {
      console.warn(`  [PERSIST] upsert failed for ${row.pair}/${row.combo_name}/${row.method}/H${row.hold_days}: ${(e instanceof Error ? e.message : String(e))}`);
    }
  }
  console.log(`  persisted ${persisted}/${comboResults.length} rows`);

  // ── Build output ──────────────────────────────────────────────────────────
  const bestPerPair = buildBestPerPair(comboResults);
  const topCombos = buildTopCombos(comboResults);
  const combosBeatingSingle = comboResults.filter((r) => r.beats_single).length;
  const confirmedEdges = comboResults.filter((r) => r.edge).length;
  const improvementRate =
    comboResults.length > 0 ? round(combosBeatingSingle / comboResults.length, 3) : 0;

  const result: ComboBacktestResult = {
    generated_at: generatedAt,
    total_combos_tested: comboResults.length,
    combos_beating_single: combosBeatingSingle,
    confirmed_edges: confirmedEdges,
    improvement_rate: improvementRate,
    best_per_pair: bestPerPair,
    top_combos: topCombos,
  };

  await updateMacroRun(runId, {
    status: "success",
    combosTested: comboResults.length,
    durationMs: Date.now() - startedAt,
  });

  console.log(
    `[7] Done. total=${comboResults.length} beating_single=${combosBeatingSingle} ` +
      `edges=${confirmedEdges} improvement=${(improvementRate * 100).toFixed(1)}% ` +
      `duration=${Date.now() - startedAt}ms`
  );
  return result;
}

function buildBestPerPair(rows: ComboBacktestRow[]): ComboBacktestBestPerPair[] {
  const byPair = new Map<string, ComboBacktestRow>();
  for (const r of rows) {
    const cur = byPair.get(r.pair);
    if (!cur || r.sharpe > cur.sharpe) {
      byPair.set(r.pair, r);
    }
  }
  return Array.from(byPair.values())
    .map((r) => ({
      pair: r.pair,
      best_combo: r.combo_name,
      features: r.features.split("|"),
      method: r.method,
      hold_days: r.hold_days,
      sharpe: r.sharpe,
      oos_sharpe: r.oos_sharpe,
      psr: r.psr,
      best_single_sharpe: r.best_single_sharpe,
      lift: round(r.sharpe - r.best_single_sharpe, 3),
      ic: r.ic,
      perm_p: r.perm_p,
      edge: r.edge,
      sharpe_risk_on: r.sharpe_risk_on,
      sharpe_risk_off: r.sharpe_risk_off,
    }))
    .sort((a, b) => b.sharpe - a.sharpe);
}

function buildTopCombos(rows: ComboBacktestRow[]): ComboBacktestTop[] {
  return rows
    .filter((r) => r.beats_single)
    .sort((a, b) => b.sharpe - a.sharpe)
    .slice(0, 20)
    .map((r) => ({
      pair: r.pair,
      combo_name: r.combo_name,
      features: r.features.split("|"),
      method: r.method,
      hold_days: r.hold_days,
      sharpe: r.sharpe,
      oos_sharpe: r.oos_sharpe,
      psr: r.psr,
      best_single_sharpe: r.best_single_sharpe,
      ic: r.ic,
      perm_p: r.perm_p,
      edge: r.edge,
    }));
}

// Silence unused-import warnings for helpers re-exported by backtest-edge.
void clamp;
void rollingZScore;
void COT_CONTRACTS;
