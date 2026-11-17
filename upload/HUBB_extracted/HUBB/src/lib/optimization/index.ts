// ============================================================
// QuantForge – Parameter Optimization
// Grid search, random search, and overfit score calculation
// ============================================================

import type { BacktestConfig, OptimizationGridResult, OptimizationMethod } from '@/lib/backtest/types';
import { runBacktest } from '@/lib/backtest/engine';
import { getStrategyById } from '@/lib/strategies/registry';

// ── Helpers ──────────────────────────────────────────────────

function rangeToArray(range: { min: number; max: number; step: number }): number[] {
  const values: number[] = [];
  const precision = Math.max(
    countDecimals(range.min),
    countDecimals(range.max),
    countDecimals(range.step),
  );
  const eps = Math.pow(10, -(precision + 2));

  for (let v = range.min; v <= range.max + eps; v += range.step) {
    values.push(parseFloat(v.toFixed(precision)));
  }

  return values;
}

function countDecimals(n: number): number {
  if (Number.isInteger(n)) return 0;
  const s = n.toString();
  const dot = s.indexOf('.');
  return dot === -1 ? 0 : s.length - dot - 1;
}

function cartesianProduct<T>(arrays: T[][]): T[][] {
  if (arrays.length === 0) return [[]];
  const [first, ...rest] = arrays;
  const restProduct = cartesianProduct(rest);
  const result: T[][] = [];
  for (const val of first) {
    for (const combo of restProduct) {
      result.push([val, ...combo]);
    }
  }
  return result;
}

// ── Overfit Score ────────────────────────────────────────────

/**
 * Calculate overfit score (0-1, higher = more overfit).
 * Based on the variance of Sharpe ratios relative to the best.
 * If top results cluster tightly → less overfit.
 * If top results are isolated peaks → more overfit.
 */
export function calculateOverfitScore(
  results: { params: Record<string, number>; sharpe: number }[],
): number {
  if (results.length < 3) return 0.5; // Not enough data

  const sharpes = results.map((r) => r.sharpe);
  const maxSharpe = Math.max(...sharpes);

  if (maxSharpe <= 0) return 0; // No positive edge → no overfit concern

  // Count how many results are within 20% of the best Sharpe
  const threshold = maxSharpe * 0.8;
  const nearPeak = sharpes.filter((s) => s >= threshold).length;
  const nearPeakRatio = nearPeak / results.length;

  // Low near-peak ratio = isolated peak = high overfit
  // High near-peak ratio = broad peak = low overfit
  const overfitScore = 1 - nearPeakRatio;

  return Math.max(0, Math.min(1, overfitScore));
}

// ── Grid Search ──────────────────────────────────────────────

export function runGridSearch(
  config: BacktestConfig,
  paramRanges: Record<string, { min: number; max: number; step: number }>,
): OptimizationGridResult {
  const paramNames = Object.keys(paramRanges);

  if (paramNames.length === 0) {
    const result = runBacktest(config);
    const res = {
      params: { ...config.strategyParams },
      sharpe: result.metrics.sharpeRatio,
      totalReturn: result.metrics.totalReturn,
      maxDrawdown: result.metrics.maxDrawdown,
      trades: result.metrics.totalTrades,
      // Aliases the panel reads directly:
      sharpeRatio: result.metrics.sharpeRatio,
      finalEquity: result.finalEquity,
      metrics: result.metrics,
    };
    return {
      method: 'grid' as OptimizationMethod,
      paramRanges,
      results: [res],
      overfitScore: 0,
      bestParams: { ...config.strategyParams },
    };
  }

  const valueArrays = paramNames.map((name) => rangeToArray(paramRanges[name]));
  const allCombinations = cartesianProduct(valueArrays);
  const cappedCombinations = allCombinations.slice(0, 500);

  const results: OptimizationGridResult['results'] = [];

  for (const combo of cappedCombinations) {
    const params: Record<string, number> = { ...config.strategyParams };
    for (let i = 0; i < paramNames.length; i++) {
      params[paramNames[i]] = combo[i];
    }

    const testConfig: BacktestConfig = { ...config, strategyParams: params };

    try {
      const result = runBacktest(testConfig);
      results.push({
        params,
        sharpe: result.metrics.sharpeRatio,
        totalReturn: result.metrics.totalReturn,
        maxDrawdown: result.metrics.maxDrawdown,
        trades: result.metrics.totalTrades,
        // Aliases the panel reads directly:
        sharpeRatio: result.metrics.sharpeRatio,
        finalEquity: result.finalEquity,
        metrics: result.metrics,
      });
    } catch {
      // Skip failed combinations
    }
  }

  // Sort by Sharpe descending
  results.sort((a, b) => b.sharpe - a.sharpe);

  const overfitScore = calculateOverfitScore(results);
  const bestParams = results.length > 0 ? results[0].params : { ...config.strategyParams };

  return {
    method: 'grid',
    paramRanges,
    results,
    overfitScore,
    bestParams,
  };
}

// ── Random Search ────────────────────────────────────────────

export function runRandomSearch(
  config: BacktestConfig,
  paramRanges: Record<string, { min: number; max: number }>,
  nIterations: number = 100,
): OptimizationGridResult {
  const paramNames = Object.keys(paramRanges);
  const results: OptimizationGridResult['results'] = [];

  for (let iter = 0; iter < nIterations; iter++) {
    const params: Record<string, number> = { ...config.strategyParams };

    for (const name of paramNames) {
      const range = paramRanges[name];
      // Random value within range
      const step = (range.max - range.min) / 100;
      const randomStep = Math.floor(Math.random() * 100);
      params[name] = parseFloat((range.min + randomStep * step).toFixed(2));
    }

    const testConfig: BacktestConfig = { ...config, strategyParams: params };

    try {
      const result = runBacktest(testConfig);
      results.push({
        params,
        sharpe: result.metrics.sharpeRatio,
        totalReturn: result.metrics.totalReturn,
        maxDrawdown: result.metrics.maxDrawdown,
        trades: result.metrics.totalTrades,
        // Aliases the panel reads directly:
        sharpeRatio: result.metrics.sharpeRatio,
        finalEquity: result.finalEquity,
        metrics: result.metrics,
      });
    } catch {
      // Skip failed iterations
    }
  }

  results.sort((a, b) => b.sharpe - a.sharpe);

  const overfitScore = calculateOverfitScore(results);
  const bestParams = results.length > 0 ? results[0].params : { ...config.strategyParams };

  // Convert paramRanges to include step for the return type
  const paramRangesWithStep: Record<string, { min: number; max: number; step: number }> = {};
  for (const name of paramNames) {
    const range = paramRanges[name];
    paramRangesWithStep[name] = {
      min: range.min,
      max: range.max,
      step: (range.max - range.min) / 100,
    };
  }

  return {
    method: 'random',
    paramRanges: paramRangesWithStep,
    results,
    overfitScore,
    bestParams,
  };
}
