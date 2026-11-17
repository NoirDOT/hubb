// ============================================================
// QuantForge – Stress Test Suite
// Crisis window backtesting and prop-firm-style pass/fail
// ============================================================

import type { BacktestConfig, StressTestWindow, StressTestResult } from '@/lib/backtest/types';
import { runBacktest } from '@/lib/backtest/engine';

// ── Pre-defined Crisis Windows ───────────────────────────────
//
// The `name` field MUST exactly match the `name` field of the matching
// `CRISIS_WINDOWS` entry in `src/components/dashboard/StressTestPanel.tsx` —
// the panel keys its results map by `result.name`, so a mismatch here would
// silently leave every window card in the "NOT TESTED" state.

export const CRISIS_WINDOWS: StressTestWindow[] = [
  {
    id: 'gfc',
    name: '2008 GFC',
    startDate: '2008-09-01',
    endDate: '2009-03-09',
    description: 'Lehman collapse, credit freeze, S&P 500 dropped ~50% from peak',
  },
  {
    id: 'covid',
    name: '2020 COVID Crash',
    startDate: '2020-02-19',
    endDate: '2020-03-23',
    description: 'Fastest 30% decline in S&P 500 history, VIX hit 82.69',
  },
  {
    id: 'bear2022',
    name: '2022 Bear Market',
    startDate: '2022-01-03',
    endDate: '2022-10-12',
    description: 'Fed tightening cycle, S&P 500 down ~25%, Nasdaq down ~33%',
  },
  {
    id: 'luna',
    name: 'LUNA/UST Collapse',
    startDate: '2022-05-01',
    endDate: '2022-05-31',
    description: 'Terra/LUNA implosion, crypto contagion, $40B wiped out',
  },
  {
    id: 'banking',
    name: 'Banking Crisis',
    startDate: '2023-03-01',
    endDate: '2023-03-31',
    description: 'SVB, Signature Bank, Credit Suisse failures',
  },
  {
    id: 'yen',
    name: 'Yen Carry Unwind',
    startDate: '2024-07-31',
    endDate: '2024-08-12',
    description: 'BOJ rate hike triggered carry trade unwind, Nikkei -12% in one day',
  },
];

// ── Stress Test Runner ───────────────────────────────────────

/**
 * Run stress test on the strategy for each crisis window.
 * Since synthetic data starts from 2023, windows that fall before that
 * will be adapted to use available data ranges.
 * A strategy "passes" a window if max drawdown < 30% during the window.
 */
export function runStressTest(
  config: BacktestConfig,
  windows?: StressTestWindow[],
): StressTestResult[] {
  const testWindows = windows ?? CRISIS_WINDOWS;
  const results: StressTestResult[] = [];

  for (const window of testWindows) {
    const stressConfig: BacktestConfig = {
      ...config,
      startDate: window.startDate,
      endDate: window.endDate,
    };

    try {
      const result = runBacktest(stressConfig);
      const totalReturn = result.metrics.totalReturn;
      const maxDrawdown = result.metrics.maxDrawdown;
      const sharpeRatio = result.metrics.sharpeRatio;
      const trades = result.metrics.totalTrades;

      // Pass: max drawdown < 30% during crisis
      const status: 'pass' | 'fail' = maxDrawdown < 0.30 ? 'pass' : 'fail';

      results.push({
        windowId: window.id,
        name: window.name,
        totalReturn,
        maxDrawdown,
        sharpeRatio,
        trades,
        status,
        passed: status === 'pass',
      });
    } catch (err) {
      // If backtest fails for this window (e.g., data not available), mark as fail
      console.warn(`[Stress Test] Window "${window.name}" failed:`, err instanceof Error ? err.message : err);
      results.push({
        windowId: window.id,
        name: window.name,
        totalReturn: 0,
        maxDrawdown: 1,
        sharpeRatio: 0,
        trades: 0,
        status: 'fail',
        passed: false,
      });
    }
  }

  return results;
}
