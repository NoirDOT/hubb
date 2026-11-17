// ============================================================
// QuantForge – Robustness Analysis Suite
// Sensitivity analysis, Monte Carlo simulation, Walk-forward
// ============================================================

import type {
  BacktestConfig,
  BacktestResult,
  MonteCarloResult,
  OptimizationResult,
  SensitivityResult,
  Trade,
  WalkForwardWindow,
} from '@/lib/backtest/types';

import { runBacktest } from '@/lib/backtest/engine';
import { getSymbolData } from '@/lib/backtest/data';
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

function fisherYatesShuffle<T>(arr: T[]): T[] {
  const shuffled = [...arr];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

function percentile(sorted: number[], pct: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const idx = (pct / 100) * (sorted.length - 1);
  const lower = Math.floor(idx);
  const upper = Math.ceil(idx);
  const frac = idx - lower;
  if (lower === upper) return sorted[lower];
  return sorted[lower] * (1 - frac) + sorted[upper] * frac;
}

function mean(arr: number[]): number {
  if (arr.length === 0) return 0;
  return arr.reduce((s, v) => s + v, 0) / arr.length;
}

// ── 1. Sensitivity Analysis ─────────────────────────────────

export function runSensitivityAnalysis(
  config: BacktestConfig,
  paramName: string,
  range: { min: number; max: number; step: number },
): SensitivityResult {
  const strategy = getStrategyById(config.strategyId);
  if (!strategy) {
    throw new Error(`Strategy not found: ${config.strategyId}`);
  }

  const paramDef = strategy.paramDefs.find((p) => p.name === paramName);
  if (!paramDef) {
    throw new Error(
      `Parameter "${paramName}" not found in strategy "${strategy.name}". ` +
        `Available: ${strategy.paramDefs.map((p) => p.name).join(', ')}`,
    );
  }

  const baseValue = config.strategyParams?.[paramName] ?? paramDef.defaultValue;
  const values = rangeToArray(range);
  const testedValues: import('@/lib/backtest/types').SensitivityPoint[] = [];

  for (const val of values) {
    const testConfig: BacktestConfig = {
      ...config,
      strategyParams: { ...config.strategyParams, [paramName]: val },
    };

    try {
      const result = runBacktest(testConfig);
      testedValues.push({
        paramValue: val,
        totalReturn: result.metrics.totalReturn,
        sharpeRatio: result.metrics.sharpeRatio,
        maxDrawdown: result.metrics.maxDrawdown,
        profitFactor: result.metrics.profitFactor,
        totalTrades: result.metrics.totalTrades,
        winRate: result.metrics.winRate,
      });
    } catch {
      testedValues.push({
        paramValue: val,
        totalReturn: 0,
        sharpeRatio: 0,
        maxDrawdown: 1,
        profitFactor: 0,
        totalTrades: 0,
        winRate: 0,
      });
    }
  }

  return { paramName, baseValue, testedValues, range };
}

// ── 2. Monte Carlo Simulation ───────────────────────────────

export function runMonteCarloSimulation(
  trades: Trade[],
  initialCapital: number,
  nSimulations: number = 500,
): MonteCarloResult {
  if (trades.length === 0) {
    return {
      percentile5: initialCapital,
      percentile25: initialCapital,
      percentile50: initialCapital,
      percentile75: initialCapital,
      percentile95: initialCapital,
      meanFinalEquity: initialCapital,
      meanReturn: 0,
      meanSharpe: 0,
      meanMaxDrawdown: 0,
      percentProfitable: 0,
      simulations: nSimulations,
    };
  }

  const tradeReturns = trades.map((t) => t.netPnl);

  const finalEquities: number[] = [];
  const finalReturns: number[] = [];
  const sharpes: number[] = [];
  const maxDrawdowns: number[] = [];
  let profitableCount = 0;

  for (let sim = 0; sim < nSimulations; sim++) {
    const shuffled = fisherYatesShuffle(tradeReturns);

    let equity = initialCapital;
    let peak = initialCapital;
    let maxDD = 0;
    let sumPnl = 0;
    let sumPnlSq = 0;

    for (const pnl of shuffled) {
      equity += pnl;
      peak = Math.max(peak, equity);
      const dd = peak > 0 ? (peak - equity) / peak : 0;
      maxDD = Math.max(maxDD, dd);
      sumPnl += pnl;
      sumPnlSq += pnl * pnl;
    }

    const totalReturn = (equity - initialCapital) / initialCapital;

    finalEquities.push(equity);
    finalReturns.push(totalReturn);
    maxDrawdowns.push(maxDD);

    const n = shuffled.length;
    const meanReturn = sumPnl / n;
    const variance = sumPnlSq / n - meanReturn * meanReturn;
    const stdReturn = Math.sqrt(Math.max(0, variance));
    const sharpe = stdReturn > 0 ? meanReturn / stdReturn * Math.sqrt(252) : 0;
    sharpes.push(sharpe);

    if (equity > initialCapital) profitableCount++;
  }

  const sortedEquities = [...finalEquities].sort((a, b) => a - b);

  return {
    percentile5: percentile(sortedEquities, 5),
    percentile25: percentile(sortedEquities, 25),
    percentile50: percentile(sortedEquities, 50),
    percentile75: percentile(sortedEquities, 75),
    percentile95: percentile(sortedEquities, 95),
    meanFinalEquity: mean(finalEquities),
    meanReturn: mean(finalReturns),
    meanSharpe: mean(sharpes),
    meanMaxDrawdown: mean(maxDrawdowns),
    percentProfitable: profitableCount / nSimulations,
    simulations: nSimulations,
  };
}

// ── 3. Walk-Forward Analysis ────────────────────────────────

export function runWalkForwardAnalysis(
  config: BacktestConfig,
  windowSize: number,
  stepSize: number,
): WalkForwardWindow[] {
  const allData = getSymbolData(config.symbol, 800);
  const barsInRange = allData.filter(
    (b) => b.date >= config.startDate && b.date <= config.endDate
  );

  if (barsInRange.length < windowSize * 2) {
    return [];
  }

  const windows: WalkForwardWindow[] = [];
  const outSize = Math.floor(windowSize * 0.3); // 30% out-of-sample
  const inSize = windowSize - outSize;

  let windowIndex = 0;

  for (let start = 0; start + windowSize + outSize <= barsInRange.length; start += stepSize) {
    const inStart = barsInRange[start].date;
    const inEnd = barsInRange[start + inSize - 1].date;
    const outStart = barsInRange[start + inSize].date;
    const outEnd = barsInRange[start + windowSize - 1].date;

    const inConfig: BacktestConfig = { ...config, startDate: inStart, endDate: inEnd };
    const outConfig: BacktestConfig = { ...config, startDate: outStart, endDate: outEnd };

    try {
      const inResult = runBacktest(inConfig);
      const outResult = runBacktest(outConfig);

      const inSharpe = inResult.metrics.sharpeRatio;
      const outSharpe = outResult.metrics.sharpeRatio;
      const inReturn = inResult.metrics.totalReturn;
      const outReturn = outResult.metrics.totalReturn;
      const decay = Math.abs(inSharpe) > 0.001 ? outSharpe / inSharpe : 0;

      windows.push({
        windowIndex,
        inStart,
        inEnd,
        outStart,
        outEnd,
        inSharpe,
        outSharpe,
        inReturn,
        outReturn,
        decay,
      });
    } catch {
      // Skip windows that fail
    }

    windowIndex++;
  }

  return windows;
}

// ── 4. Optimization (Grid Search) ───────────────────────────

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

export function runOptimization(
  config: BacktestConfig,
  paramRanges: Record<string, { min: number; max: number; step: number }>,
): OptimizationResult[] {
  const paramNames = Object.keys(paramRanges);

  if (paramNames.length === 0) {
    const result = runBacktest(config);
    return [{
      params: { ...config.strategyParams },
      metrics: result.metrics,
      finalEquity: result.finalEquity,
      totalReturn: result.metrics.totalReturn,
      sharpeRatio: result.metrics.sharpeRatio,
      maxDrawdown: result.metrics.maxDrawdown,
    }];
  }

  const strategy = getStrategyById(config.strategyId);
  if (!strategy) {
    throw new Error(`Strategy not found: ${config.strategyId}`);
  }

  const valueArrays: number[][] = paramNames.map((name) => {
    const range = paramRanges[name];
    return rangeToArray(range);
  });

  const allCombinations = cartesianProduct(valueArrays);
  const cappedCombinations = allCombinations.slice(0, 500);

  const results: OptimizationResult[] = [];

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
        metrics: result.metrics,
        finalEquity: result.finalEquity,
        totalReturn: result.metrics.totalReturn,
        sharpeRatio: result.metrics.sharpeRatio,
        maxDrawdown: result.metrics.maxDrawdown,
      });
    } catch {
      // Skip failed combinations
    }
  }

  results.sort((a, b) => b.sharpeRatio - a.sharpeRatio);
  return results;
}
