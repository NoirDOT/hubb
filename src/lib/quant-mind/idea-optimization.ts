// ─────────────────────────────────────────────────────────────────────────────
// idea-optimization.ts — Advanced analysis for Quant Mind trading ideas.
//
// The idea-backtest bridge runs `runBacktest()` ONCE with translator-guessed
// params. This module adds three deeper analyses that reuse the same engine:
//
//   • optimizeIdeaStrategy  — grid search over strategy params (auto-builds a
//                             [0.5×, 1×, 1.5×] grid when none is supplied).
//   • runWalkForwardForIdea — split bars into N folds; train on slices 0..i,
//                             test on slice i+1. Reports per-fold Sharpe +
//                             return + aggregate stability.
//   • runMonteCarloForIdea  — bootstrap-shuffle the trade order 1000× to
//                             estimate the distribution of final equity +
//                             probability of ruin.
//
// Each function NEVER throws — failures land in `result.error` and the API
// route can return them as a 200-with-error so the UI can show a clean error
// state instead of a 500.
// ─────────────────────────────────────────────────────────────────────────────

import { translateIdeaToConfig, fetchRealBarsForIdea } from "./idea-backtest";
import { runBacktest } from "@/lib/backtest/engine";
import { getStrategyById } from "@/lib/strategies/registry";
import type { OHLCVBar } from "@/lib/backtest/types";
import type { QmTradingIdea } from "@/types/quant-mind";

// ── Helpers ─────────────────────────────────────────────────────────────────

function fisherYatesShuffle<T>(arr: readonly T[]): T[] {
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function percentile(sortedAsc: number[], pct: number): number {
  if (sortedAsc.length === 0) return 0;
  if (sortedAsc.length === 1) return sortedAsc[0];
  const idx = (pct / 100) * (sortedAsc.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  const frac = idx - lo;
  if (lo === hi) return sortedAsc[lo];
  return sortedAsc[lo] * (1 - frac) + sortedAsc[hi] * frac;
}

function mean(arr: number[]): number {
  if (arr.length === 0) return 0;
  return arr.reduce((s, v) => s + v, 0) / arr.length;
}

function std(arr: number[]): number {
  if (arr.length <= 1) return 0;
  const m = mean(arr);
  const variance = arr.reduce((s, v) => s + (v - m) ** 2, 0) / arr.length;
  return Math.sqrt(variance);
}

function clampNonNegInt(n: number | undefined, def: number, max: number): number {
  if (!Number.isFinite(n) || n! <= 0) return def;
  return Math.min(Math.floor(n!), max);
}

// ── 1. Optimization (grid search over strategy params) ──────────────────────

export interface OptimizationTrial {
  params: Record<string, number>;
  sharpe: number;
  totalReturn: number;
  maxDrawdown: number;
  totalTrades: number;
  verdict: "passed" | "failed";
}

export interface OptimizationResult {
  ok: boolean;
  error?: string;
  best?: OptimizationTrial & { config: Record<string, unknown> };
  trials: OptimizationTrial[];
  durationMs: number;
}

/**
 * Auto-build a small grid from the strategy's paramDefs. For each numeric
 * param, returns [defaultValue × 0.5, defaultValue, defaultValue × 1.5],
 * rounded to a sensible precision and clamped to the param's min/max.
 */
function autoGrid(strategyId: string): Record<string, number[]> {
  const def = getStrategyById(strategyId);
  if (!def) return {};
  const out: Record<string, number[]> = {};
  for (const p of def.paramDefs) {
    const v = p.defaultValue;
    const vals = [v * 0.5, v, v * 1.5]
      .map((x) => Math.round(x * 1000) / 1000)
      .map((x) => Math.max(p.min, Math.min(p.max, x)));
    out[p.name] = Array.from(new Set(vals));
  }
  return out;
}

function cartesianProduct(arrays: number[][]): number[][] {
  if (arrays.length === 0) return [[]];
  const [first, ...rest] = arrays;
  const restProduct = cartesianProduct(rest);
  const out: number[][] = [];
  for (const v of first) for (const combo of restProduct) out.push([v, ...combo]);
  return out;
}

export async function optimizeIdeaStrategy(
  idea: QmTradingIdea,
  opts?: {
    realBars?: OHLCVBar[];
    paramGrid?: Record<string, number[]>;
    maxCombinations?: number;
  }
): Promise<OptimizationResult> {
  const t0 = Date.now();
  try {
    // 1. Resolve bars — fetch real ones if the caller didn't supply them.
    let realBars: OHLCVBar[] = opts?.realBars ?? [];
    if (realBars.length === 0) {
      const fetched = await fetchRealBarsForIdea(idea);
      realBars = fetched.bars;
    }

    // 2. Translate idea → config (uses realBars when available).
    const translation = translateIdeaToConfig(idea, {
      realBars: realBars.length > 0 ? realBars : undefined,
      dataSource: realBars.length > 0 ? "alpaca" : undefined,
    });
    const baseConfig = translation.config;

    // 3. Build the param grid.
    const grid =
      opts?.paramGrid && Object.keys(opts.paramGrid).length > 0
        ? opts.paramGrid
        : autoGrid(baseConfig.strategyId);
    const paramNames = Object.keys(grid);
    const maxCombos = clampNonNegInt(opts?.maxCombinations, 20, 200);

    let combos: Record<string, number>[];
    if (paramNames.length === 0) {
      combos = [{ ...baseConfig.strategyParams }];
    } else {
      const all = cartesianProduct(paramNames.map((n) => grid[n]));
      // If too many, randomly sample maxCombos.
      const sampled =
        all.length <= maxCombos ? all : fisherYatesShuffle(all).slice(0, maxCombos);
      combos = sampled.map((arr) => {
        const o: Record<string, number> = { ...baseConfig.strategyParams };
        paramNames.forEach((n, i) => (o[n] = arr[i]));
        return o;
      });
    }

    // 4. Run each combo through the engine.
    const trials: OptimizationTrial[] = [];
    for (const params of combos) {
      try {
        const result = runBacktest({ ...baseConfig, strategyParams: params });
        const m = result.metrics;
        trials.push({
          params,
          sharpe: m.sharpeRatio,
          totalReturn: m.totalReturn,
          maxDrawdown: m.maxDrawdown,
          totalTrades: m.totalTrades,
          verdict:
            m.totalTrades >= 5 && m.sharpeRatio >= 0.3 && m.totalReturn > 0
              ? "passed"
              : "failed",
        });
      } catch {
        // Skip a combo that blew up the engine.
      }
    }

    trials.sort((a, b) => b.sharpe - a.sharpe);
    const top = trials.slice(0, 5);
    // Strip preFetchedBars from the best config — it can be hundreds of KB
    // and the UI only needs the headline params + metrics.
    const { preFetchedBars: _omit, ...configLite } = baseConfig;
    const best = top[0]
      ? {
          ...top[0],
          config: { ...configLite, strategyParams: top[0].params },
        }
      : undefined;

    return { ok: true, best, trials: top, durationMs: Date.now() - t0 };
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, error: msg, trials: [], durationMs: Date.now() - t0 };
  }
}

// ── 2. Walk-Forward ─────────────────────────────────────────────────────────

export interface WalkForwardResult {
  ok: boolean;
  error?: string;
  folds: Array<{
    fold: number;
    trainSharpe: number;
    testSharpe: number;
    trainReturn: number;
    testReturn: number;
  }>;
  aggregate?: {
    avgTestSharpe: number;
    sharpeStability: number;
    pctProfitableFolds: number;
  };
  durationMs: number;
}

export async function runWalkForwardForIdea(
  idea: QmTradingIdea,
  opts?: { realBars?: OHLCVBar[]; numFolds?: number }
): Promise<WalkForwardResult> {
  const t0 = Date.now();
  try {
    let realBars: OHLCVBar[] = opts?.realBars ?? [];
    if (realBars.length === 0) {
      const fetched = await fetchRealBarsForIdea(idea);
      realBars = fetched.bars;
    }
    if (realBars.length < 60) {
      return {
        ok: false,
        error: `Need ≥60 real bars for walk-forward (got ${realBars.length}).`,
        folds: [],
        durationMs: Date.now() - t0,
      };
    }

    const translation = translateIdeaToConfig(idea, {
      realBars,
      dataSource: "alpaca",
    });
    const baseConfig = translation.config;
    const numFolds = clampNonNegInt(opts?.numFolds, 5, 12);

    // Slice bars into numFolds equal parts. Sort by date to be safe.
    const sorted = realBars.slice().sort((a, b) => (a.date < b.date ? -1 : 1));
    const foldSize = Math.floor(sorted.length / numFolds);
    const folds: WalkForwardResult["folds"] = [];

    for (let i = 0; i < numFolds - 1; i++) {
      const trainBars = sorted.slice(0, (i + 1) * foldSize);
      const testBars = sorted.slice((i + 1) * foldSize, (i + 2) * foldSize);
      if (trainBars.length < 30 || testBars.length < 30) continue;

      try {
        const trainResult = runBacktest({
          ...baseConfig,
          startDate: trainBars[0].date,
          endDate: trainBars[trainBars.length - 1].date,
          preFetchedBars: trainBars,
        });
        const testResult = runBacktest({
          ...baseConfig,
          startDate: testBars[0].date,
          endDate: testBars[testBars.length - 1].date,
          preFetchedBars: testBars,
        });
        folds.push({
          fold: i + 1,
          trainSharpe: trainResult.metrics.sharpeRatio,
          testSharpe: testResult.metrics.sharpeRatio,
          trainReturn: trainResult.metrics.totalReturn,
          testReturn: testResult.metrics.totalReturn,
        });
      } catch {
        // Skip folds that errored.
      }
    }

    if (folds.length === 0) {
      return {
        ok: false,
        error: "All walk-forward folds failed to produce a result.",
        folds: [],
        durationMs: Date.now() - t0,
      };
    }

    const testSharpes = folds.map((f) => f.testSharpe);
    const aggregate = {
      avgTestSharpe: mean(testSharpes),
      sharpeStability: std(testSharpes),
      pctProfitableFolds: folds.filter((f) => f.testReturn > 0).length / folds.length,
    };

    return { ok: true, folds, aggregate, durationMs: Date.now() - t0 };
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, error: msg, folds: [], durationMs: Date.now() - t0 };
  }
}

// ── 3. Monte Carlo (trade-order bootstrap) ──────────────────────────────────

export interface MonteCarloResult {
  ok: boolean;
  error?: string;
  numSimulations: number;
  percentiles?: { p5: number; p50: number; p95: number };
  probabilityOfRuin?: number;
  histogram?: number[];
  durationMs: number;
}

export async function runMonteCarloForIdea(
  idea: QmTradingIdea,
  opts?: { realBars?: OHLCVBar[]; numSimulations?: number }
): Promise<MonteCarloResult> {
  const t0 = Date.now();
  try {
    let realBars: OHLCVBar[] = opts?.realBars ?? [];
    if (realBars.length === 0) {
      const fetched = await fetchRealBarsForIdea(idea);
      realBars = fetched.bars;
    }

    const translation = translateIdeaToConfig(idea, {
      realBars: realBars.length > 0 ? realBars : undefined,
      dataSource: realBars.length > 0 ? "alpaca" : undefined,
    });
    const config = translation.config;
    const initialCapital = config.initialCapital ?? 10000;
    const numSims = clampNonNegInt(opts?.numSimulations, 1000, 1000);

    // Run the engine once to get the trade list.
    const result = runBacktest(config);
    const trades = result.trades;
    if (trades.length < 2) {
      return {
        ok: false,
        error: `Need ≥2 trades for Monte Carlo (got ${trades.length}).`,
        numSimulations: 0,
        durationMs: Date.now() - t0,
      };
    }

    const pnls = trades.map((t) => t.netPnl);
    const finalEquities: number[] = [];
    let ruinCount = 0;

    for (let s = 0; s < numSims; s++) {
      const shuffled = fisherYatesShuffle(pnls);
      let equity = initialCapital;
      for (const pnl of shuffled) equity += pnl;
      finalEquities.push(equity);
      if (equity < 0.5 * initialCapital) ruinCount++;
    }

    const sorted = finalEquities.slice().sort((a, b) => a - b);
    const min = sorted[0];
    const max = sorted[sorted.length - 1];
    const bucketCount = 10;
    const range = max - min || 1;
    const histogram = new Array(bucketCount).fill(0);
    for (const v of finalEquities) {
      const idx = Math.min(bucketCount - 1, Math.floor(((v - min) / range) * bucketCount));
      histogram[idx]++;
    }

    return {
      ok: true,
      numSimulations: numSims,
      percentiles: {
        p5: percentile(sorted, 5),
        p50: percentile(sorted, 50),
        p95: percentile(sorted, 95),
      },
      probabilityOfRuin: ruinCount / numSims,
      histogram,
      durationMs: Date.now() - t0,
    };
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return {
      ok: false,
      error: msg,
      numSimulations: 0,
      durationMs: Date.now() - t0,
    };
  }
}
