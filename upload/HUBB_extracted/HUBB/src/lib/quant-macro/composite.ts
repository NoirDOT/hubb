// ─── Composite score + macro fundamentals (5-pillar model) ─────────────────
//
// Faithful port of:
//   - `compute_macro_fundamentals()` (Python lines 631-681)
//   - `build_composite()`            (Python lines 686-702)
//   - `compute_momentum_scores()`    (Python lines 388-413)
//   - `compute_commodity_scores()`    (Python lines 415-437)
//
// 5-pillar weights:
//   monetary: 0.28, inflation: 0.22, growth: 0.20, liquidity: 0.15, sentiment: 0.15
//
// Per-currency composite = weighted sum of:
//   c_m = monetary  * 0.28
//   c_i = inflation * 0.22
//   c_g = growth    * 0.20
//   c_l = liquidity * 0.15   (always 0.0 — no live liquidity data source; see
//                             COMPOSITE_EFFECTIVE_MAX below)
//   c_s = (cot*0.5 + mom*0.5) * 0.15
//
// Because liquidity never contributes, the composite's real ceiling is
// 1 - 0.15 = 0.85, not 1.0 — two currencies that differ only in liquidity
// conditions are indistinguishable to this engine. COMPOSITE_EFFECTIVE_MAX
// makes that explicit instead of leaving it to be rediscovered by reading
// this comment; it does NOT rescale composite scores (several thresholds
// elsewhere assume the current 0-to-0.85 range, and silently changing that
// range would shift what "bullish" means without those thresholds moving
// with it) — it's exposed for callers that want to normalize for display.
export const COMPOSITE_EFFECTIVE_MAX = 1 - PILLAR_WEIGHTS.liquidity;

import {
  CURRENCIES,
  COMMODITY_TICKERS,
  FRED_SERIES,
  KNOWN_RATES,
  LAST_MOVE,
  MOM_TICKERS,
  PILLAR_WEIGHTS,
} from "./constants";
import { fetchYahooMulti } from "./yahoo-fetch";
import type {
  CompositeResult,
  CurrencyDetails,
  DetailsMap,
  FredDataMap,
  FredObservation,
  FredSeries,
  MacroFundamentalsResult,
} from "./types";

// ─── helpers ──────────────────────────────────────────────────────────────

function clamp(x: number, lo = -1, hi = 1): number {
  return Math.max(lo, Math.min(hi, x));
}

function round(x: number, dp = 3): number {
  const f = 10 ** dp;
  return Math.round(x * f) / f;
}

function safeLastValue(series?: FredSeries): number | null {
  if (!Array.isArray(series) || series.length === 0) return null;
  for (let i = series.length - 1; i >= 0; i--) {
    const v = series[i].value;
    if (Number.isFinite(v)) return v;
  }
  return null;
}

// ── Python `s.index.get_indexer([three_months_ago], method='nearest')` ──
// We need to find the closest observation to a given date.

// Tolerances for findClosestIndex below — a match further from the target
// than this is treated as "no data", not "close enough". Without this,
// a series with a gap (discontinued, delayed release, short history)
// would silently return its single nearest observation even if that's a
// year away from the date being asked for — this exact function is
// referenced in two prior bug-fix comments below (BUG 2, BUG 3), both of
// which were wrong-lookback bugs that this guard would have caught.
const LOOKBACK_TOLERANCE_MS = {
  threeMonths: 45 * 24 * 60 * 60 * 1000, // ~45 days either side of a 3-month lookback
  sixMonths: 45 * 24 * 60 * 60 * 1000,
  oneYear: 60 * 24 * 60 * 60 * 1000, // wider, to tolerate quarterly-reported series
} as const;

function findClosestIndex(
  series: FredSeries,
  targetMs: number,
  maxDiffMs: number = Infinity
): number {
  let best = -1;
  let bestDiff = Infinity;
  for (let i = 0; i < series.length; i++) {
    const t = new Date(series[i].date).getTime();
    if (Number.isNaN(t)) continue;
    const diff = Math.abs(t - targetMs);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = i;
    }
  }
  if (best >= 0 && bestDiff > maxDiffMs) return -1; // closest match is too far to trust
  return best;
}

// ─── computeMacroFundamentals (port of Python lines 631-681) ────────────
//
// Per currency: extract current_rate, policy_path_3m, cpi_yoy, unemp,
// unemp_chg_6m, gdp_yoy, yield10y from FRED. Fallback to KNOWN_RATES and
// LAST_MOVE * 0.25 when FRED data is empty.
export async function computeMacroFundamentals(
  fredData: FredDataMap
): Promise<MacroFundamentalsResult> {
  const monetarySc: Record<string, number> = {};
  const inflationSc: Record<string, number> = {};
  const growthSc: Record<string, number> = {};
  const liquiditySc: Record<string, number> = {};
  const details: DetailsMap = {};

  for (const ccy of CURRENCIES) {
    const d = fredData[ccy] || {};
    const det: Partial<CurrencyDetails> = {};

    // ── policy path / current rate (BUG 3 fix: from official CB rate series) ──
    const rateSeries = d.rate;
    if (rateSeries && rateSeries.length > 0) {
      const lastVal = safeLastValue(rateSeries);
      if (lastVal != null) {
        det.current_rate = round(lastVal, 2);
      } else {
        det.current_rate = KNOWN_RATES[ccy] ?? 0;
      }

      // policy_path_3m = current - (closest value to 3 months ago)
      const lastObs = rateSeries[rateSeries.length - 1];
      const lastMs = new Date(lastObs.date).getTime();
      const threeMonthsAgoMs = lastMs - 3 * 30 * 24 * 60 * 60 * 1000; // ~3 months
      const idx = findClosestIndex(rateSeries, threeMonthsAgoMs, LOOKBACK_TOLERANCE_MS.threeMonths);
      if (idx >= 0) {
        const back = rateSeries[idx].value;
        det.policy_path_3m = round(lastVal! - back, 3);
      } else {
        det.policy_path_3m = (LAST_MOVE[ccy] ?? 0) * 0.25;
      }
    } else {
      det.current_rate = KNOWN_RATES[ccy] ?? 0;
      det.policy_path_3m = (LAST_MOVE[ccy] ?? 0) * 0.25;
    }

    // ── CPI YoY (BUG 2 fix: 1y lookback for both quarterly & monthly) ──
    const cpiSeries = d.cpi;
    if (cpiSeries && cpiSeries.length > 0) {
      const lastObs = cpiSeries[cpiSeries.length - 1];
      const lastMs = new Date(lastObs.date).getTime();
      const oneYearAgoMs = lastMs - 365 * 24 * 60 * 60 * 1000;
      const idx = findClosestIndex(cpiSeries, oneYearAgoMs, LOOKBACK_TOLERANCE_MS.oneYear);
      if (idx >= 0) {
        const back = cpiSeries[idx].value;
        if (back && back !== 0) {
          det.cpi_yoy = round((lastObs.value / back - 1) * 100, 2);
        }
      }
    }

    // ── Unemployment + 6m change ──
    const unempSeries = d.unemp;
    if (unempSeries && unempSeries.length > 0) {
      const lastVal = safeLastValue(unempSeries);
      if (lastVal != null) {
        det.unemp = round(lastVal, 2);
        const lastObs = unempSeries[unempSeries.length - 1];
        const lastMs = new Date(lastObs.date).getTime();
        const sixMonthsAgoMs = lastMs - 6 * 30 * 24 * 60 * 60 * 1000;
        const idx = findClosestIndex(unempSeries, sixMonthsAgoMs, LOOKBACK_TOLERANCE_MS.sixMonths);
        if (idx >= 0) {
          det.unemp_chg_6m = round(lastVal - unempSeries[idx].value, 2);
        }
      }
    }

    // ── GDP YoY ──
    const gdpSeries = d.gdp;
    if (gdpSeries && gdpSeries.length > 0) {
      const lastObs = gdpSeries[gdpSeries.length - 1];
      const lastMs = new Date(lastObs.date).getTime();
      const oneYearAgoMs = lastMs - 365 * 24 * 60 * 60 * 1000;
      const idx = findClosestIndex(gdpSeries, oneYearAgoMs, LOOKBACK_TOLERANCE_MS.oneYear);
      if (idx >= 0) {
        const back = gdpSeries[idx].value;
        if (back && back !== 0) {
          det.gdp_yoy = round((lastObs.value / back - 1) * 100, 2);
        }
      }
    }

    // ── 10Y yield ──
    const y10Series = d.yield10y;
    if (y10Series && y10Series.length > 0) {
      const lastVal = safeLastValue(y10Series);
      if (lastVal != null) {
        det.yield10y = round(lastVal, 2);
      }
    }

    details[ccy] = det;

    // ── Scores ──
    monetarySc[ccy] = clamp((det.policy_path_3m ?? 0) / 0.5);
    inflationSc[ccy] = clamp(((det.cpi_yoy ?? 2.0) - 2.0) / 4.0);
    growthSc[ccy] = clamp((det.gdp_yoy ?? 0) / 3.0);
    liquiditySc[ccy] = 0.0; // always 0 — no live liquidity signal
  }

  return {
    monetary_sc: monetarySc,
    inflation_sc: inflationSc,
    growth_sc: growthSc,
    liquidity_sc: liquiditySc,
    details,
  };
}

// ─── buildComposite (port of Python lines 686-702) ────────────────────────
export function buildComposite(
  monetarySc: Record<string, number>,
  inflationSc: Record<string, number>,
  growthSc: Record<string, number>,
  liquiditySc: Record<string, number>,
  cotScores: Record<string, number>,
  momScores: Record<string, number>
): CompositeResult {
  const composite: Record<string, number> = {};
  const attribution: Record<string, any> = {};

  for (const ccy of CURRENCIES) {
    const cM = (monetarySc[ccy] ?? 0) * PILLAR_WEIGHTS.monetary;
    const cI = (inflationSc[ccy] ?? 0) * PILLAR_WEIGHTS.inflation;
    const cG = (growthSc[ccy] ?? 0) * PILLAR_WEIGHTS.growth;
    const cL = (liquiditySc[ccy] ?? 0) * PILLAR_WEIGHTS.liquidity;
    const cS =
      ((cotScores[ccy] ?? 0) * 0.5 + (momScores[ccy] ?? 0) * 0.5) *
      PILLAR_WEIGHTS.sentiment;

    composite[ccy] = round(cM + cI + cG + cL + cS, 3);
    attribution[ccy] = {
      Monetary: round(cM, 3),
      Inflation: round(cI, 3),
      Growth: round(cG, 3),
      Liquidity: round(cL, 3),
      Sentiment: round(cS, 3),
    };
  }

  return { composite, attribution };
}

// ─── computeMomentumScores (port of Python lines 388-413) ────────────────
//
// Fetches 8 FX ETFs via Yahoo (120d period, 1d candles). Computes:
//   r20 = last / last[-21] - 1   (20-day return)
//   r60 = last / last[-61] - 1   (60-day return)
//   score = clamp((r20*0.5 + r60*0.5) / 0.03, [-1, 1])
export async function computeMomentumScores(): Promise<Record<string, number>> {
  const scores: Record<string, number> = {};
  for (const c of CURRENCIES) scores[c] = 0;

  const tickers = Object.values(MOM_TICKERS);
  const period2 = new Date();
  const period1 = new Date(period2.getTime() - 120 * 24 * 60 * 60 * 1000);

  try {
    const prices = await fetchYahooMulti(tickers, {
      period1,
      period2,
      interval: "1d",
    });

    for (const [ccy, tk] of Object.entries(MOM_TICKERS)) {
      const candles = prices[tk];
      if (!candles || candles.length <= 65) continue;
      const last = candles[candles.length - 1].close;
      const r20Back = candles[candles.length - 21]?.close;
      const r60Back = candles[candles.length - 61]?.close;
      if (!r20Back || !r60Back || !r20Back || !r60Back) continue;
      const r20 = last / r20Back - 1;
      const r60 = last / r60Back - 1;
      scores[ccy] = round(clamp((r20 * 0.5 + r60 * 0.5) / 0.03), 3);
    }
  } catch (e: unknown) {
    console.warn(`  [MOM] fetch failed: ${(e instanceof Error ? e.message : String(e))}`);
  }

  return scores;
}

// ─── computeCommodityScores (port of Python lines 415-437) ────────────────
//
// Fetches commodity futures (60d, 1d candles). Computes:
//   chg = last / last[-20] - 1   (20-day return)
//   score = clamp(chg / 0.04) * dir
export async function computeCommodityScores(): Promise<Record<string, number>> {
  const scores: Record<string, number> = {};
  for (const c of CURRENCIES) scores[c] = 0;

  // Unique tickers
  const tickerSet = new Set<string>();
  for (const v of Object.values(COMMODITY_TICKERS)) tickerSet.add(v.ticker);
  const tickers = [...tickerSet];

  const period2 = new Date();
  const period1 = new Date(period2.getTime() - 60 * 24 * 60 * 60 * 1000);

  try {
    const prices = await fetchYahooMulti(tickers, {
      period1,
      period2,
      interval: "1d",
    });

    for (const [ccy, meta] of Object.entries(COMMODITY_TICKERS)) {
      const candles = prices[meta.ticker];
      if (!candles || candles.length < 20) continue;
      const last = candles[candles.length - 1].close;
      const back = candles[candles.length - 20].close;
      if (!back || back === 0) continue;
      const chg = last / back - 1;
      scores[ccy] = round(clamp(chg / 0.04) * meta.dir, 3);
    }
  } catch (e: unknown) {
    console.warn(`  [COMM] fetch failed: ${(e instanceof Error ? e.message : String(e))}`);
  }

  return scores;
}


// MACROSYNERGY: CIP Carry Signal (understanding-the-dollar-cross-currency-basis)
export interface CIPCarryScore { ccy: string; rateDifferential: number; carryScore: number; signal: "CARRY_LONG" | "CARRY_SHORT" | "NEUTRAL"; }
export function computeCIPCarryScore(rates: Record<string, number>, usdRate: number = 5.25): CIPCarryScore[] {
  const result: CIPCarryScore[] = []; const maxDiff = 5.0;
  for (const [ccy, rate] of Object.entries(rates)) { if (ccy === "USD") continue; const diff = rate - usdRate; const cs = Math.max(-1, Math.min(1, diff / maxDiff)); result.push({ ccy, rateDifferential: diff, carryScore: cs, signal: cs > 0.3 ? "CARRY_LONG" : cs < -0.3 ? "CARRY_SHORT" : "NEUTRAL" }); }
  return result.sort((a, b) => b.carryScore - a.carryScore);
}
