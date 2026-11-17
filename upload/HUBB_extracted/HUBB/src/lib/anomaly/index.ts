// ============================================================
// QuantForge – Anomaly Detection & A/B Testing
// Ported from python-engine/app/engine/anomaly.py
//
// Anomaly Detection:
//   - Z-score based drift detection on live strategy metrics
//   - Rolling window comparison: recent vs historical baseline
//   - Detects: trade-frequency spikes, P&L distribution shifts,
//     drawdown anomalies, win-rate drift
//
// A/B Testing:
//   - Run two strategy variants in parallel
//   - Statistical comparison: Welch's t-test (custom impl) +
//     Mann-Whitney U (normal approx with tie correction) + 95% CI
//
// Pure-math port: numpy → plain JS arrays; scipy.stats → custom
// implementations of the regularized incomplete beta function
// (for Student's t-distribution CDF) and the Mann-Whitney U test.
// ============================================================

import type { BacktestConfig, BacktestMetrics, BacktestResult, Trade } from '@/lib/backtest/types';
import { runBacktest } from '@/lib/backtest/engine';

// ── Numeric helpers (matching numpy defaults) ────────────────

function mean(arr: number[]): number {
  if (arr.length === 0) return 0;
  let s = 0;
  for (const v of arr) s += v;
  return s / arr.length;
}

/** Population standard deviation (ddof=0 — matches numpy.std default). */
function popStd(arr: number[]): number {
  if (arr.length === 0) return 0;
  const m = mean(arr);
  let ss = 0;
  for (const v of arr) ss += (v - m) * (v - m);
  return Math.sqrt(ss / arr.length);
}

/** Sample standard deviation (ddof=1). */
function sampleStd(arr: number[]): number {
  if (arr.length < 2) return 0;
  const m = mean(arr);
  let ss = 0;
  for (const v of arr) ss += (v - m) * (v - m);
  return Math.sqrt(ss / (arr.length - 1));
}

// ── Special-math: log-gamma, regularized beta, Student-t CDF ──

/** Natural log of the gamma function (Lanczos approximation). */
function logGamma(x: number): number {
  const g = 7;
  const c = [
    0.99999999999980993,
    676.5203681218851,
    -1259.1392167224028,
    771.32342877765313,
    -176.61502916214059,
    12.507343278686905,
    -0.13857109526572012,
    9.9843695780195716e-6,
    1.5056327351493116e-7,
  ];
  if (x < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
  }
  x -= 1;
  let a = c[0];
  const t = x + g + 0.5;
  for (let i = 1; i < g + 2; i++) {
    a += c[i] / (x + i);
  }
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}

/** Continued-fraction expansion for the incomplete beta function (Numerical Recipes). */
function betacf(a: number, b: number, x: number): number {
  const MAXIT = 200;
  const EPS = 1e-10;
  const FPMIN = 1e-300;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= MAXIT; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}

/** Regularized incomplete beta function I_x(a, b). */
function regularizedBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const lbeta = logGamma(a + b) - logGamma(a) - logGamma(b);
  const front = Math.exp(lbeta + a * Math.log(x) + b * Math.log(1 - x));
  if (x < (a + 1) / (a + b + 2)) {
    return (front * betacf(a, b, x)) / a;
  }
  return 1 - (front * betacf(b, a, 1 - x)) / b;
}

/** Two-sided p-value for Student's t-distribution: P(|T| > |t|) with df degrees of freedom. */
function studentTTwoSidedP(t: number, df: number): number {
  if (df <= 0) return 1;
  const x = df / (df + t * t);
  // I_x(df/2, 1/2) is the two-sided tail probability
  return regularizedBeta(x, df / 2, 0.5);
}

/** Standard-normal CDF (Abramowitz & Stegun 7.1.26). */
function normalCDF(x: number): number {
  const b1 = 0.319381530;
  const b2 = -0.356563782;
  const b3 = 1.781477937;
  const b4 = -1.821255978;
  const b5 = 1.330274429;
  const p = 0.2316419;
  const c = 0.39894228;
  const t = 1 / (1 + p * Math.abs(x));
  const phi =
    c * Math.exp(-(x * x) / 2) * (b1 * t + b2 * t * t + b3 * t ** 3 + b4 * t ** 4 + b5 * t ** 5);
  return x > 0 ? 1 - phi : phi;
}

// ── Statistical tests ────────────────────────────────────────

export interface WelchTTestResult {
  statistic: number;
  p_value: number;
  df: number;
  mean_diff: number;
}

/**
 * Welch's t-test (unequal variances).
 * Replaces scipy.stats.ttest_ind(a, b, equal_var=False).
 */
export function welchTTest(a: number[], b: number[]): WelchTTestResult {
  const n1 = a.length;
  const n2 = b.length;
  if (n1 < 2 || n2 < 2) {
    return { statistic: 0, p_value: 1, df: 0, mean_diff: 0 };
  }
  const m1 = mean(a);
  const m2 = mean(b);
  const v1 = sampleStd(a) ** 2;
  const v2 = sampleStd(b) ** 2;
  const se = Math.sqrt(v1 / n1 + v2 / n2);
  if (se === 0) {
    return { statistic: 0, p_value: 1, df: n1 + n2 - 2, mean_diff: m1 - m2 };
  }
  const t = (m1 - m2) / se;
  // Welch-Satterthwaite degrees of freedom
  const num = (v1 / n1 + v2 / n2) ** 2;
  const den = (v1 / n1) ** 2 / (n1 - 1) + (v2 / n2) ** 2 / (n2 - 1);
  const df = den > 0 ? num / den : n1 + n2 - 2;
  const p = studentTTwoSidedP(t, df);
  return { statistic: t, p_value: p, df, mean_diff: m1 - m2 };
}

export interface MannWhitneyResult {
  statistic: number;
  p_value: number;
  u1: number;
  u2: number;
}

/**
 * Mann-Whitney U test (two-sided) with normal approximation + tie correction.
 * Replaces scipy.stats.mannwhitneyu(a, b, alternative='two-sided').
 */
export function mannWhitneyU(a: number[], b: number[]): MannWhitneyResult {
  const n1 = a.length;
  const n2 = b.length;
  if (n1 === 0 || n2 === 0) {
    return { statistic: 0, p_value: 1, u1: 0, u2: 0 };
  }

  // Combine samples with group labels
  const combined: { v: number; g: number }[] = [];
  for (const v of a) combined.push({ v, g: 0 });
  for (const v of b) combined.push({ v, g: 1 });
  combined.sort((x, y) => x.v - y.v);

  // Assign average ranks (handle ties)
  const ranks = new Array<number>(combined.length);
  let i = 0;
  let tieCorrection = 0; // Σ (t_j^3 - t_j)
  while (i < combined.length) {
    let j = i;
    while (j + 1 < combined.length && combined[j + 1].v === combined[i].v) j++;
    const tieSize = j - i + 1;
    const avgRank = (i + 1 + j + 1) / 2;
    for (let k = i; k <= j; k++) ranks[k] = avgRank;
    if (tieSize > 1) {
      tieCorrection += tieSize ** 3 - tieSize;
    }
    i = j + 1;
  }

  // Sum of ranks for group A
  let rankSumA = 0;
  for (let k = 0; k < combined.length; k++) {
    if (combined[k].g === 0) rankSumA += ranks[k];
  }

  const u1 = rankSumA - (n1 * (n1 + 1)) / 2;
  const u2 = n1 * n2 - u1;
  const u = Math.min(u1, u2);

  const mu = (n1 * n2) / 2;
  const n = n1 + n2;
  // σ² = (n1·n2/12) · ((n+1) − Σ(t³−t)/(n(n−1)))
  const sigmaSq =
    n >= 2 ? (n1 * n2 / 12) * ((n + 1) - tieCorrection / (n * (n - 1))) : 0;
  const sigma = Math.sqrt(Math.max(0, sigmaSq));

  if (sigma === 0) {
    return { statistic: u, p_value: 1, u1, u2 };
  }

  // Normal approximation with continuity correction
  const z = (u - mu + 0.5) / sigma;
  const p = 2 * Math.min(normalCDF(z), 1 - normalCDF(z));
  return { statistic: u, p_value: Math.min(1, p), u1, u2 };
}

// ── AnomalyDetector class ────────────────────────────────────

export interface AnomalyRecord {
  metric: string;
  label: string;
  z_score: number;
  baseline_mean?: number;
  recent_mean?: number;
  direction?: 'spike' | 'drop';
  severity: 'critical' | 'warning';
  message: string;
  timestamp: string;
}

/**
 * Detect behavioral drift in strategy performance.
 * Mirrors python-engine `AnomalyDetector`.
 */
export class AnomalyDetector {
  windowSize: number;
  zThreshold: number;
  history: Record<string, number[]>;

  constructor(windowSize = 20, zThreshold = 2.5) {
    this.windowSize = windowSize;
    this.zThreshold = zThreshold;
    this.history = {
      trade_pnl: [],
      trade_frequency: [],
      drawdown: [],
      win_rate: [],
      position_size: [],
    };
  }

  /** Record a new observation (e.g., daily metrics snapshot). */
  addObservation(metrics: Record<string, number>): void {
    for (const key of Object.keys(this.history)) {
      if (key in metrics) {
        this.history[key].push(metrics[key]);
        // Keep only recent window (window_size * 3)
        const cap = this.windowSize * 3;
        if (this.history[key].length > cap) {
          this.history[key] = this.history[key].slice(-cap);
        }
      }
    }
  }

  /** Check current metrics against historical baseline for anomalies. */
  detectAnomalies(currentMetrics: Record<string, number>): AnomalyRecord[] {
    const anomalies: AnomalyRecord[] = [];

    const checks: Array<{ key: string; label: string; direction: 'high' | 'low' }> = [
      { key: 'trade_frequency', label: 'Trade Frequency', direction: 'high' },
      { key: 'drawdown', label: 'Drawdown', direction: 'high' },
      { key: 'win_rate', label: 'Win Rate', direction: 'low' },
      { key: 'position_size', label: 'Position Size', direction: 'high' },
      { key: 'trade_pnl', label: 'Trade P&L', direction: 'low' },
    ];

    for (const { key, label, direction } of checks) {
      const history = this.history[key] ?? [];
      if (history.length < this.windowSize) continue;

      const baseline = history.slice(0, history.length - this.windowSize);
      const recent = history.slice(history.length - this.windowSize);

      if (baseline.length < 5) continue;

      const baselineMean = mean(baseline);
      const baselineStd = popStd(baseline);
      if (baselineStd === 0) continue;

      const recentMean = mean(recent);
      const z = (recentMean - baselineMean) / baselineStd;

      let isAnomaly = false;
      if (direction === 'high' && z > this.zThreshold) isAnomaly = true;
      else if (direction === 'low' && z < -this.zThreshold) isAnomaly = true;
      else if (Math.abs(z) > this.zThreshold * 1.5) isAnomaly = true;

      if (isAnomaly) {
        const spike = z > 0;
        const severity: 'critical' | 'warning' =
          Math.abs(z) > this.zThreshold * 2 ? 'critical' : 'warning';
        anomalies.push({
          metric: key,
          label,
          z_score: Math.round(z * 100) / 100,
          baseline_mean: Math.round(baselineMean * 10000) / 10000,
          recent_mean: Math.round(recentMean * 10000) / 10000,
          direction: spike ? 'spike' : 'drop',
          severity,
          message: `${label} ${spike ? 'spiked' : 'dropped'} to ${recentMean.toFixed(4)} (baseline: ${baselineMean.toFixed(4)}, z=${z.toFixed(2)})`,
          timestamp: new Date().toISOString(),
        });
      }
    }

    void currentMetrics; // matches Python signature (kept for API parity)
    return anomalies;
  }
}

// ── run_anomaly_detection ────────────────────────────────────

export interface AnomalyDetectionResult {
  anomalies: Array<Record<string, unknown>>;
  total_checks: number;
  anomaly_count: number;
  trade_count: number;
  summary: string;
}

/**
 * Run a backtest and analyze it for behavioral anomalies across time windows.
 * Mirrors python-engine `run_anomaly_detection`.
 */
export function runAnomalyDetection(
  config: BacktestConfig,
  _lookback = 50,
): AnomalyDetectionResult {
  const result: BacktestResult = runBacktest(config);
  if (!result.trades || result.trades.length === 0) {
    return { anomalies: [], total_checks: 0, anomaly_count: 0, trade_count: 0, summary: 'No trades' };
  }

  const trades: Trade[] = result.trades;
  const pnls = trades.map((t) => t.netPnl);

  const windowSize = Math.max(5, Math.floor(trades.length / 4));
  const anomalies: Array<Record<string, unknown>> = [];

  for (let i = windowSize; i < pnls.length; i += windowSize) {
    const baseline = pnls.slice(Math.max(0, i - windowSize * 2), i);
    const recent = pnls.slice(i, Math.min(i + windowSize, pnls.length));

    if (baseline.length < 3 || recent.length < 3) continue;

    const bMean = mean(baseline);
    const bStd = popStd(baseline);
    const rMean = mean(recent);
    if (bStd === 0) continue;

    const z = (rMean - bMean) / bStd;

    // Trade-frequency check
    if (recent.length > baseline.length * 2) {
      anomalies.push({
        metric: 'trade_frequency',
        label: 'Trade Frequency',
        z_score: Math.round(z * 100) / 100,
        message: `Trade frequency doubled in recent window (${recent.length} vs ${baseline.length} trades)`,
        severity: 'warning',
        window_start: i,
      });
    }

    // P&L shift check
    if (Math.abs(z) > 2.5) {
      anomalies.push({
        metric: 'trade_pnl',
        label: 'Trade P&L Shift',
        z_score: Math.round(z * 100) / 100,
        baseline_avg_pnl: Math.round(bMean * 100) / 100,
        recent_avg_pnl: Math.round(rMean * 100) / 100,
        message: `P&L shifted from ${bMean.toFixed(2)} to ${rMean.toFixed(2)} (z=${z.toFixed(2)})`,
        severity: Math.abs(z) > 4 ? 'critical' : 'warning',
        window_start: i,
      });
    }

    // Win-rate check
    const bWins = baseline.filter((p) => p > 0).length / baseline.length;
    const rWins = recent.filter((p) => p > 0).length / recent.length;
    if (Math.abs(rWins - bWins) > 0.3) {
      anomalies.push({
        metric: 'win_rate',
        label: 'Win Rate Shift',
        z_score: Math.round(((rWins - bWins) / Math.max(0.01, bWins)) * 100) / 100,
        baseline_win_rate: Math.round(bWins * 1000) / 10,
        recent_win_rate: Math.round(rWins * 1000) / 10,
        message: `Win rate shifted from ${(bWins * 100).toFixed(1)}% to ${(rWins * 100).toFixed(1)}%`,
        severity: Math.abs(rWins - bWins) > 0.5 ? 'critical' : 'warning',
        window_start: i,
      });
    }
  }

  // Drawdown anomaly (compare last 50 vs first 50)
  const equityCurve = result.equityCurve;
  if (equityCurve && Array.isArray(equityCurve) && equityCurve.length > 50) {
    let rollingMax = -Infinity;
    const drawdowns: number[] = [];
    for (const pt of equityCurve) {
      rollingMax = Math.max(rollingMax, pt.equity);
      drawdowns.push(rollingMax > 0 ? (rollingMax - pt.equity) / rollingMax : 0);
    }

    const recentDd = mean(drawdowns.slice(-50));
    const baselineDd = mean(drawdowns.slice(0, 50));
    if (recentDd > baselineDd * 2) {
      anomalies.push({
        metric: 'drawdown',
        label: 'Drawdown Anomaly',
        z_score:
          Math.round(((recentDd - baselineDd) / Math.max(0.001, baselineDd)) * 100) / 100,
        baseline_dd: Math.round(baselineDd * 10000) / 100,
        recent_dd: Math.round(recentDd * 10000) / 100,
        message: `Drawdown increased from ${(baselineDd * 100).toFixed(2)}% to ${(recentDd * 100).toFixed(2)}%`,
        severity: recentDd > baselineDd * 3 ? 'critical' : 'warning',
      });
    }
  }

  return {
    anomalies,
    total_checks: 4, // trade_freq, pnl, win_rate, drawdown
    anomaly_count: anomalies.length,
    trade_count: trades.length,
    summary: `Detected ${anomalies.length} anomalies across ${trades.length} trades`,
  };
}

// ── run_ab_test ──────────────────────────────────────────────

export interface AbTestVariant {
  label: string;
  strategy_id: string;
  total_return: number;
  sharpe: number;
  max_dd: number;
  win_rate: number;
  trades: number;
  avg_pnl: number;
  pnl_std: number;
  ci_95: [number, number];
}

export interface AbTestResult {
  variant_a: AbTestVariant;
  variant_b: AbTestVariant;
  statistical_tests: {
    t_test: { statistic: number; p_value: number };
    mann_whitney: { statistic: number; p_value: number };
  };
  significant: boolean;
  alpha: number;
  winner: string;
  recommendation: string;
}

/**
 * Run A/B test comparing two strategy variants with statistical significance tests.
 * Mirrors python-engine `run_ab_test`.
 */
export function runAbTest(
  configA: BacktestConfig,
  configB: BacktestConfig,
  labelA = 'Variant A',
  labelB = 'Variant B',
): AbTestResult {
  const resultA = runBacktest(configA);
  const resultB = runBacktest(configB);

  const pnlsA = resultA.trades.length > 0 ? resultA.trades.map((t) => t.netPnl) : [0];
  const pnlsB = resultB.trades.length > 0 ? resultB.trades.map((t) => t.netPnl) : [0];

  // Welch's t-test
  let tStat = 0;
  let tPvalue = 1;
  if (pnlsA.length > 2 && pnlsB.length > 2) {
    const r = welchTTest(pnlsA, pnlsB);
    tStat = r.statistic;
    tPvalue = r.p_value;
  }

  // Mann-Whitney U
  let uStat = 0;
  let uPvalue = 1;
  if (pnlsA.length > 2 && pnlsB.length > 2) {
    const r = mannWhitneyU(pnlsA, pnlsB);
    uStat = r.statistic;
    uPvalue = r.p_value;
  }

  // 95% CI helper (uses sample std, ddof=1)
  const ci95 = (data: number[]): [number, number] => {
    if (data.length < 2) return [0, 0];
    const m = mean(data);
    const se = sampleStd(data) / Math.sqrt(data.length);
    return [Math.round((m - 1.96 * se) * 100) / 100, Math.round((m + 1.96 * se) * 100) / 100];
  };

  const ciA = ci95(pnlsA);
  const ciB = ci95(pnlsB);

  const m = (r: BacktestMetrics) => ({
    // Python stored values as percentage points (e.g. 12.34); TS fractions → ×100
    total_return: Math.round(r.totalReturn * 10000) / 100,
    sharpe: Math.round(r.sharpeRatio * 100) / 100,
    max_dd: Math.round(r.maxDrawdown * 10000) / 100,
    win_rate: Math.round(r.winRate * 10000) / 100,
    trades: r.totalTrades,
  });

  const variantA: AbTestVariant = {
    label: labelA,
    strategy_id: configA.strategyId,
    ...m(resultA.metrics),
    avg_pnl: Math.round(mean(pnlsA) * 100) / 100,
    pnl_std: Math.round(popStd(pnlsA) * 100) / 100,
    ci_95: ciA,
  };

  const variantB: AbTestVariant = {
    label: labelB,
    strategy_id: configB.strategyId,
    ...m(resultB.metrics),
    avg_pnl: Math.round(mean(pnlsB) * 100) / 100,
    pnl_std: Math.round(popStd(pnlsB) * 100) / 100,
    ci_95: ciB,
  };

  const alpha = 0.05;
  const significant = tPvalue < alpha;
  let winner: string;
  if (!significant) {
    winner = 'No significant difference';
  } else if (resultA.metrics.totalReturn > resultB.metrics.totalReturn) {
    winner = 'A';
  } else {
    winner = 'B';
  }

  const recommendation = significant
    ? `Variant ${winner} is statistically better (p=${tPvalue.toFixed(4)})`
    : `No significant difference (p=${tPvalue.toFixed(4)}). Use the simpler variant or collect more data.`;

  return {
    variant_a: variantA,
    variant_b: variantB,
    statistical_tests: {
      t_test: {
        statistic: Math.round(tStat * 1000) / 1000,
        p_value: Math.round(tPvalue * 10000) / 10000,
      },
      mann_whitney: {
        statistic: Math.round(uStat * 1000) / 1000,
        p_value: Math.round(uPvalue * 10000) / 10000,
      },
    },
    significant,
    alpha,
    winner,
    recommendation,
  };
}
