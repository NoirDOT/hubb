// ============================================================
// QuantForge – Walk-Forward Analysis with Retraining
//
// Difference from the existing walk-forward analysis (in
// `@/lib/robustness`): this variant re-runs parameter optimization
// on each in-sample window before testing on the next out-of-sample
// window. This mirrors how a real "continuously retrained" strategy
// would behave — each new test window uses the parameters that were
// optimal on the most recent training window.
//
// Key outputs per window:
//   • trainStart/trainEnd/testStart/testEnd — the window boundaries
//   • inSampleSharpe  — Sharpe on the training window (with optimal params)
//   • outOfSampleSharpe — Sharpe on the test window (using the SAME params)
//   • optimalParams   — the parameters picked by the optimizer on the IS data
//   • degradation     — (inSample - outOfSample) / |inSample| (how much edge degrades)
//
// Summary:
//   • avgDegradation   — mean of `degradation` across all windows
//   • consistencyRatio — % of windows where outOfSampleSharpe > 0
// ============================================================

import type {
  BacktestConfig,
  OptimizationResult,
} from '@/lib/backtest/types';
import { runBacktest } from '@/lib/backtest/engine';
import { runOptimization } from '@/lib/robustness';
import { getSymbolData } from '@/lib/backtest/data';

// ── Public types ─────────────────────────────────────────────

export interface WalkForwardConfig extends BacktestConfig {
  /** Number of rolling windows to evaluate (default 10). */
  numWindows?: number;
  /** Parameter ranges to optimize per window (same shape as `runOptimization`). */
  paramRanges?: Record<string, { min: number; max: number; step: number }>;
  /** Fraction of each window used for training (in-sample). Default 0.7. */
  trainFraction?: number;
}

export interface WalkForwardRetrainWindow {
  trainStart: string;
  trainEnd: string;
  testStart: string;
  testEnd: string;
  inSampleSharpe: number;
  outOfSampleSharpe: number;
  /** Parameters picked by the optimizer on the in-sample window. */
  optimalParams: Record<string, number>;
  /** (inSample - outOfSample) / |inSample|. Negative = OOS outperformed IS. */
  degradation: number;
}

export interface WalkForwardResult {
  windows: WalkForwardRetrainWindow[];
  summary: {
    avgDegradation: number;
    /** % of windows where outOfSampleSharpe > 0. */
    consistencyRatio: number;
    avgInSampleSharpe: number;
    avgOutOfSampleSharpe: number;
  };
}

// ── Main entry point ─────────────────────────────────────────

/**
 * Run walk-forward analysis with per-window parameter re-optimization.
 *
 * For each of N rolling windows:
 *   1. Train (in-sample): run optimization on the IS bars, pick the params
 *      that maximize Sharpe.
 *   2. Test (out-of-sample): run the backtest on the NEXT window's bars using
 *      those optimized params.
 *   3. Record both Sharpes + the degradation (how much edge was lost).
 *
 * If `paramRanges` is missing or empty, no optimization is run — the windows
 * just compare in-sample vs out-of-sample Sharpe using the config's default
 * params. This still produces a useful degradation metric.
 */
export function runWalkForwardRetrain(
  config: WalkForwardConfig,
): WalkForwardResult {
  const numWindows = Math.max(2, config.numWindows ?? 10);
  const trainFraction = Math.min(0.95, Math.max(0.5, config.trainFraction ?? 0.7));
  const paramRanges = config.paramRanges ?? {};

  const timeframe = config.timeframe || '1d';
  const allBars = getSymbolData(config.symbol, 1200, timeframe);
  const barsInRange = allBars.filter(
    (b) => b.date >= config.startDate && b.date <= config.endDate,
  );

  if (barsInRange.length < numWindows * 4) {
    return {
      windows: [],
      summary: {
        avgDegradation: 0,
        consistencyRatio: 0,
        avgInSampleSharpe: 0,
        avgOutOfSampleSharpe: 0,
      },
    };
  }

  const windowSize = Math.floor(barsInRange.length / numWindows);
  const trainSize = Math.max(30, Math.floor(windowSize * trainFraction));
  const testSize = Math.max(10, windowSize - trainSize);
  const stepSize = Math.max(1, windowSize - testSize); // overlap by testSize

  const windows: WalkForwardRetrainWindow[] = [];

  for (let w = 0; w < numWindows; w++) {
    const trainStartIdx = w * stepSize;
    const trainEndIdx = trainStartIdx + trainSize - 1;
    const testStartIdx = trainEndIdx + 1;
    const testEndIdx = Math.min(testStartIdx + testSize - 1, barsInRange.length - 1);

    if (testStartIdx >= barsInRange.length || trainEndIdx >= barsInRange.length) {
      break;
    }

    const trainStart = barsInRange[trainStartIdx].date;
    const trainEnd = barsInRange[trainEndIdx].date;
    const testStart = barsInRange[testStartIdx].date;
    const testEnd = barsInRange[testEndIdx].date;

    const trainConfig: BacktestConfig = {
      ...config,
      startDate: trainStart,
      endDate: trainEnd,
    };

    // 1. In-sample optimization.
    let optimalParams: Record<string, number> = { ...(config.strategyParams ?? {}) };
    let inSampleResult;
    try {
      inSampleResult = runBacktest(trainConfig);
    } catch {
      // Engine error on IS data — skip this window.
      continue;
    }

    if (Object.keys(paramRanges).length > 0) {
      try {
        const optResults: OptimizationResult[] = runOptimization(trainConfig, paramRanges);
        if (optResults.length > 0) {
          // runOptimization sorts results by Sharpe desc — pick the best.
          optimalParams = optResults[0].params;
          inSampleResult = {
            ...inSampleResult,
            metrics: optResults[0].metrics,
            finalEquity: optResults[0].finalEquity,
          };
        }
      } catch {
        // Optimization failure — fall back to default params on the IS window.
      }
    }

    // 2. Out-of-sample test with the optimal IS params.
    const testConfig: BacktestConfig = {
      ...config,
      startDate: testStart,
      endDate: testEnd,
      strategyParams: optimalParams,
    };

    let outOfSampleResult;
    try {
      outOfSampleResult = runBacktest(testConfig);
    } catch {
      // Engine error on OOS data — skip this window.
      continue;
    }

    const inSharpe = inSampleResult.metrics.sharpeRatio;
    const outSharpe = outOfSampleResult.metrics.sharpeRatio;
    const degradation =
      Math.abs(inSharpe) > 0.001 ? (inSharpe - outSharpe) / Math.abs(inSharpe) : 0;

    windows.push({
      trainStart,
      trainEnd,
      testStart,
      testEnd,
      inSampleSharpe: inSharpe,
      outOfSampleSharpe: outSharpe,
      optimalParams,
      degradation,
    });
  }

  // Summary stats.
  const avgIn =
    windows.length > 0
      ? windows.reduce((s, w) => s + w.inSampleSharpe, 0) / windows.length
      : 0;
  const avgOut =
    windows.length > 0
      ? windows.reduce((s, w) => s + w.outOfSampleSharpe, 0) / windows.length
      : 0;
  const avgDegradation =
    windows.length > 0
      ? windows.reduce((s, w) => s + w.degradation, 0) / windows.length
      : 0;
  const consistencyRatio =
    windows.length > 0
      ? windows.filter((w) => w.outOfSampleSharpe > 0).length / windows.length
      : 0;

  return {
    windows,
    summary: {
      avgDegradation,
      consistencyRatio,
      avgInSampleSharpe: avgIn,
      avgOutOfSampleSharpe: avgOut,
    },
  };
}
