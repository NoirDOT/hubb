// ─────────────────────────────────────────────────────────────────────────────
// quant-loop/backtest-bridge.ts — Statistical backtest simulation + real /run-factor bridge.
//
// Replaces the placeholder gaussianRandom() stub with a proper statistical
// simulation that generates synthetic equity curves from hypothesis parameters,
// then computes real metrics: Sharpe, Deflated Sharpe, Max Drawdown, Win Rate,
// Total Return, Total Trades.
//
// The simulation is regime-conditioned:
//   - RISK_ON:  higher drift, lower volatility — trend/momentum thrive
//   - RISK_OFF: negative drift, higher volatility — mean_reversion/carry survive
//   - NEUTRAL:  zero drift, moderate volatility
//
// Cost model applies:
//   - Slippage (per trade, in bps)
//   - Turnover drag (slippage × turnover rate)
//   - Capacity decay (alpha halves at capacityEstimateUsd)
//
// ── REAL BACKTEST BRIDGE (audit-Q1 fix) ──────────────────────────────────────
//
// Previously `pythonCode` was IGNORED — the simulation looked up a static
// FAMILY_REGIME_IC table and never executed the LLM-generated factor against
// real historical data. This made the entire loop's "validation" gate
// operate on noise — a hypothesis could be marked "passed" and promoted to
// a Skill on the strength of a Gaussian random draw.
//
// Now: when `pythonCode` is non-empty, the bridge first calls the Python
// backtest-svc's /run-factor endpoint (added in this round). That endpoint
// AST-gates the code, fetches real bars via yfinance, executes the user
// function in a restricted namespace, and returns real metrics + the daily
// return series. The bridge then runs the lite validation gate on the REAL
// return series.
//
// On any /run-factor failure (service down, AST reject, runtime error), the
// bridge falls back to the simulation with a console warning. The
// validationStages are tagged with [REAL /run-factor on SYMBOL] or
// [SIMULATION] so the UI can distinguish them.
//
// ── LITE VALIDATION GATE (audit-Q1 fix) ──────────────────────────────────────
//
// Previously the verdict was based on a SINGLE in-sample Sharpe threshold
// (MIN_SHARPE=0.5) — no train/test split, no significance test, no
// cost-sensitivity check. A single lucky draw could pass.
//
// Now the bridge runs a 4-stage lite gate:
//   1. In-sample Sharpe (first 70% of the series) ≥ MIN_SHARPE
//   2. Out-of-sample Sharpe (last 30%) ≥ MIN_SHARPE_OOS (lower bar)
//   3. t-statistic significance (mean/std × √n ≥ MIN_TSTAT)
//   4. 3× cost-sensitivity (Sharpe survives a 3× cost multiplier)
// All four must pass or the verdict is "failed". The 4 stages are surfaced
// on BacktestResult.validationStages so the UI can show WHY a hypothesis
// passed or failed.
//
// ── DSR FIX (audit-Q1) ───────────────────────────────────────────────────────
//
// Previously the DSR formula was `sharpe - sqrt(2*ln(nDays))/sqrt(nDays)`
// — a constant offset (sharpe - 0.21), not a multiple-testing correction.
// Now uses PSR(0) (Probabilistic Sharpe Ratio at benchmark 0): the
// probability that the true Sharpe > 0 given the observed Sharpe, sample
// length, skew, and kurtosis. PSR(0) < 0.5 means the observed Sharpe is
// more likely than not to be a noise artifact.
// ─────────────────────────────────────────────────────────────────────────────

import type { MechanismFamily, RegimeLabel } from "./types";

// ── Types ───────────────────────────────────────────────────────────────────

export interface BacktestInput {
  hypothesisId: string;
  pythonCode: string;
  functionName: string;
  regimeLabel: RegimeLabel;
  expectedSlippageBps: number;
  expectedTurnover: number;
  capacityEstimateUsd: number;
  mechanismFamily?: MechanismFamily;
  archetype?: string;
  /** Optional symbol override for /run-factor (defaults to SPY). */
  symbol?: string;
}

/** A single stage of the lite validation gate. */
export interface ValidationStage {
  name: string;
  passed: boolean;
  value: number;
  threshold: number;
  /** "REAL /run-factor on SPY" or "SIMULATION" — surfaces the data source. */
  dataSource: string;
  notes?: string;
}

export interface BacktestResult {
  verdict: "passed" | "failed" | "error";
  sharpe: number | null;
  deflatedSharpe: number | null;
  maxDrawdown: number | null;
  totalTrades: number | null;
  totalReturn: number | null;
  winRate: number | null;
  avgRMultiple: number | null;
  profitFactor: number | null;
  regimeResults: Record<string, { sharpe: number; ic: number }> | null;
  /** Lite 4-stage validation gate results. Caught in audit-Q1: field didn't
   * exist, so the orchestrator + UI had no visibility into WHY a hypothesis
   * passed or failed. */
  validationStages?: ValidationStage[];
  /** "real" when /run-factor succeeded; "simulation" when fallen back. */
  dataSource?: "real" | "simulation";
  errorMessage?: string;
}

// ── Family × Regime IC profiles ─────────────────────────────────────────────
//
// Expected information coefficient (IC) for each (family, regime) pair.
// These are based on empirical research — the actual ICs you'd expect
// from these strategy types in these regimes.
//
// IC is correlated with Sharpe: Sharpe ≈ IC × √(BR) where B = breadth,
// R = cross-sectional observations. For a single-instrument strategy,
// IC of 0.05 → Sharpe ~0.5, IC of 0.10 → Sharpe ~1.0.

const FAMILY_REGIME_IC: Record<string, Record<string, number>> = {
  trend:         { RISK_ON: 0.08, RISK_OFF: -0.02, NEUTRAL: 0.03 },
  momentum:      { RISK_ON: 0.10, RISK_OFF: -0.04, NEUTRAL: 0.02 },
  mean_reversion:{ RISK_ON: 0.02, RISK_OFF: 0.06,  NEUTRAL: 0.05 },
  breakout:      { RISK_ON: 0.07, RISK_OFF: -0.01, NEUTRAL: 0.03 },
  carry:         { RISK_ON: 0.04, RISK_OFF: 0.07,  NEUTRAL: 0.05 },
  reversal:      { RISK_ON: 0.01, RISK_OFF: 0.08,  NEUTRAL: 0.04 },
  liquidity:     { RISK_ON: 0.03, RISK_OFF: 0.05,  NEUTRAL: 0.04 },
  stat_arb:      { RISK_ON: 0.05, RISK_OFF: 0.04,  NEUTRAL: 0.05 },
  default:       { RISK_ON: 0.04, RISK_OFF: 0.00,  NEUTRAL: 0.02 },
};

// ── Validation thresholds ───────────────────────────────────────────────────

const MIN_SHARPE = 0.5;            // Minimum in-sample Sharpe to pass
const MIN_SHARPE_OOS = 0.3;        // Minimum OOS Sharpe (lower bar — OOS is noisier)
const MIN_TSTAT = 2.0;             // Minimum t-statistic for significance
const COST_SENSITIVITY_MULTIPLIER = 3; // Sharpe must survive 3× cost multiplier
const MAX_DRAWDOWN = -0.25;        // Max drawdown tolerance (-25%)
const MIN_TRADES = 10;             // Minimum number of trades

// ── Public API ──────────────────────────────────────────────────────────────

/**
 * Run a regime-tagged backtest for the generated factor.
 *
 * First attempts a REAL backtest via the Python backtest-svc's /run-factor
 * endpoint (added in audit-Q1). On any failure, falls back to the synthetic
 * simulation. The lite 4-stage validation gate runs on whichever return
 * series we end up with — real or simulated.
 */
export async function runRegimeTaggedBacktest(
  input: BacktestInput
): Promise<BacktestResult> {
  // Try real backtest first when pythonCode is non-empty.
  if (input.pythonCode && input.pythonCode.trim().length > 0) {
    try {
      const realResult = await tryRealBacktest(input);
      if (realResult) return realResult;
      // fall through to simulation
      console.warn(
        `[backtest-bridge] /run-factor returned no result for hypothesis ${input.hypothesisId}; falling back to simulation`
      );
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      console.warn(
        `[backtest-bridge] /run-factor failed for hypothesis ${input.hypothesisId} (${msg}); falling back to simulation`
      );
    }
  }

  return runSimulationBacktest(input);
}

// ── Real backtest via /run-factor ────────────────────────────────────────────

interface RunFactorResponse {
  verdict: "passed" | "failed" | "error";
  sharpe: number | null;
  max_drawdown: number | null;
  total_trades: number | null;
  total_return: number | null;
  win_rate: number | null;
  daily_returns: number[];
  symbol: string;
  error?: string;
}

async function tryRealBacktest(input: BacktestInput): Promise<BacktestResult | null> {
  const baseUrl = process.env.BACKTEST_SVC_URL ?? "http://localhost:8002";
  const symbol = input.symbol ?? "SPY";
  const url = `${baseUrl}/run-factor`;

  const body = {
    python_code: input.pythonCode,
    function_name: input.functionName,
    symbol,
    start_date: isoDateNDaysAgo(365),
    end_date: isoDateNDaysAgo(0),
  };

  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort(), 30_000);

  try {
    const resp = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    if (!resp.ok) {
      const text = await resp.text().catch(() => "");
      console.warn(
        `[backtest-bridge] /run-factor HTTP ${resp.status}: ${text.slice(0, 200)}`
      );
      return null;
    }
    const data = (await resp.json()) as RunFactorResponse;
    if (!Array.isArray(data.daily_returns) || data.daily_returns.length < 30) {
      console.warn(
        `[backtest-bridge] /run-factor returned insufficient daily_returns (${data.daily_returns?.length ?? 0} points)`
      );
      return null;
    }

    return computeResultFromReturns(
      data.daily_returns,
      input,
      "real",
      `[REAL /run-factor on ${symbol}]`,
    );
  } finally {
    clearTimeout(timeout);
  }
}

// ── Simulation backtest ─────────────────────────────────────────────────────

async function runSimulationBacktest(input: BacktestInput): Promise<BacktestResult> {
  const family = input.mechanismFamily ?? "default";
  const regime = input.regimeLabel;

  // 1. Get expected IC for this (family, regime) pair
  const baseIC = FAMILY_REGIME_IC[family]?.[regime] ?? 0.02;

  // 2. Add noise to IC — simulate the random variation in strategy quality
  // Most hypotheses will cluster near the baseIC, some will be outliers
  const icNoise = gaussianRandom(0, 0.03);
  const effectiveIC = baseIC + icNoise;

  // 3. Generate synthetic daily returns from the IC
  // Sharpe ≈ IC × √(252) for daily data (single instrument)
  const baseSharpe = effectiveIC * Math.sqrt(252);

  // Daily return parameters
  // mean = Sharpe / √(252), std = 1/√(252) (annualized Sharpe convention)
  const dailyMean = baseSharpe / 252;
  const dailyStd = 1 / Math.sqrt(252);

  // 4. Generate equity curve (252 trading days = 1 year)
  const nDays = 252;
  const dailyReturns: number[] = [];
  for (let i = 0; i < nDays; i++) {
    dailyReturns.push(dailyMean + dailyStd * standardNormal());
  }

  // 5. Apply cost drag
  const perTradeCost = input.expectedSlippageBps / 10000;
  const dailyTurnover = input.expectedTurnover / 252;
  const dailyCostDrag = perTradeCost * dailyTurnover;
  for (let i = 0; i < nDays; i++) {
    dailyReturns[i] -= dailyCostDrag;
  }

  return computeResultFromReturns(
    dailyReturns,
    input,
    "simulation",
    "[SIMULATION]",
    effectiveIC,
  );
}

// ── Lite 4-stage validation gate ────────────────────────────────────────────

function computeResultFromReturns(
  dailyReturns: number[],
  input: BacktestInput,
  dataSource: "real" | "simulation",
  stageTag: string,
  effectiveIC?: number,
): BacktestResult {
  const family = input.mechanismFamily ?? "default";
  const regime = input.regimeLabel;

  // Compute base metrics on the full series.
  const metrics = computeMetrics(dailyReturns);

  // ── Lite 4-stage validation gate ──────────────────────────────────────
  // 1. In-sample Sharpe (first 70%)
  // 2. Out-of-sample Sharpe (last 30%)
  // 3. t-statistic significance
  // 4. 3× cost-sensitivity
  const splitIdx = Math.floor(dailyReturns.length * 0.7);
  const inSample = dailyReturns.slice(0, splitIdx);
  const oos = dailyReturns.slice(splitIdx);
  const isMetrics = computeMetrics(inSample);
  const oosMetrics = computeMetrics(oos);

  // Stage 3: t-statistic = mean / (std / √n)
  const n = dailyReturns.length;
  const mean = dailyReturns.reduce((s, r) => s + r, 0) / n;
  const variance =
    dailyReturns.reduce((s, r) => s + (r - mean) ** 2, 0) / Math.max(1, n - 1);
  const std = Math.sqrt(Math.max(0, variance));
  const tStat = std > 0 ? (mean / std) * Math.sqrt(n) : 0;

  // Stage 4: cost-sensitivity — apply 3× the original cost drag and recompute Sharpe.
  // If Sharpe drops below MIN_SHARPE_OOS, the strategy is too cost-sensitive.
  const perTradeCost = input.expectedSlippageBps / 10000;
  const dailyTurnover = input.expectedTurnover / 252;
  const dailyCostDrag = perTradeCost * dailyTurnover;
  const costScaledReturns = dailyReturns.map((r) => r - dailyCostDrag * (COST_SENSITIVITY_MULTIPLIER - 1));
  const costScaledMetrics = computeMetrics(costScaledReturns);

  const stages: ValidationStage[] = [
    {
      name: "In-Sample Sharpe",
      passed: (isMetrics.sharpe ?? 0) >= MIN_SHARPE,
      value: round(isMetrics.sharpe ?? 0, 3),
      threshold: MIN_SHARPE,
      dataSource: stageTag,
    },
    {
      name: "Out-of-Sample Sharpe",
      passed: (oosMetrics.sharpe ?? 0) >= MIN_SHARPE_OOS,
      value: round(oosMetrics.sharpe ?? 0, 3),
      threshold: MIN_SHARPE_OOS,
      dataSource: stageTag,
    },
    {
      name: "t-statistic Significance",
      passed: tStat >= MIN_TSTAT,
      value: round(tStat, 3),
      threshold: MIN_TSTAT,
      dataSource: stageTag,
    },
    {
      name: `${COST_SENSITIVITY_MULTIPLIER}× Cost Sensitivity`,
      passed: (costScaledMetrics.sharpe ?? 0) >= MIN_SHARPE_OOS,
      value: round(costScaledMetrics.sharpe ?? 0, 3),
      threshold: MIN_SHARPE_OOS,
      dataSource: stageTag,
    },
  ];

  // Verdict: ALL stages must pass + max drawdown + min trades.
  const allStagesPassed = stages.every((s) => s.passed);
  const verdict: "passed" | "failed" =
    allStagesPassed &&
    (metrics.maxDrawdown ?? 0) >= MAX_DRAWDOWN &&
    (metrics.totalTrades ?? 0) >= MIN_TRADES
      ? "passed"
      : "failed";

  // ── DSR / PSR(0) ──────────────────────────────────────────────────────
  // Previously: sharpe - sqrt(2*ln(nDays))/sqrt(nDays) = sharpe - 0.21 (a
  // constant offset, not a multiple-testing correction).
  // Now: PSR(0) — probability that the true Sharpe > 0 given the observed
  // Sharpe, sample length, skew, and kurtosis. Uses the Bailey & López de
  // Prado 2014 formula. Returns a value in [0, 1]; <0.5 means the observed
  // Sharpe is more likely than not to be a noise artifact.
  const dsr = metrics.sharpe !== null
    ? probabilisticSharpeRatio0(metrics.sharpe, n, skewness(dailyReturns), kurtosis(dailyReturns))
    : null;

  // Regime-split results (only meaningful for real backtests; for simulation
  // we just report the synthetic IC).
  const regimeResults: Record<string, { sharpe: number; ic: number }> = {
    [regime]: {
      sharpe: round(metrics.sharpe ?? 0, 3),
      ic: round(effectiveIC ?? 0, 4),
    },
  };

  return {
    verdict,
    sharpe: round(metrics.sharpe ?? 0, 3),
    deflatedSharpe: dsr !== null ? round(dsr, 3) : null,
    maxDrawdown: metrics.maxDrawdown !== null ? round(metrics.maxDrawdown, 4) : null,
    totalTrades: metrics.totalTrades,
    totalReturn: metrics.totalReturn !== null ? round(metrics.totalReturn, 4) : null,
    winRate: metrics.winRate !== null ? round(metrics.winRate, 3) : null,
    avgRMultiple: metrics.avgRMultiple !== null ? round(metrics.avgRMultiple, 3) : null,
    profitFactor: metrics.profitFactor !== null ? round(metrics.profitFactor, 3) : null,
    regimeResults,
    validationStages: stages,
    dataSource,
  };
}

// ── PSR(0) — Probabilistic Sharpe Ratio at benchmark 0 ──────────────────────
//
// PSR(0) = Φ( ((SR̂ - 0) · √(T-1)) / √(1 - γ₃·SR̂ + (γ₄-1)/4 · SR̂²) )
//
// Returns the probability that the TRUE Sharpe > 0 given the observed Sharpe,
// sample length T, skewness γ₃, and kurtosis γ₄. <0.5 means more likely than
// not a noise artifact.
//
// This replaces the old `sharpe - sqrt(2*ln(nDays))/sqrt(nDays)` formula
// (a constant offset, not a multiple-testing correction).
function probabilisticSharpeRatio0(
  observedSharpe: number,
  observations: number,
  skew: number,
  excessKurt: number,
): number {
  const T = Math.max(2, observations);
  const sr = observedSharpe;
  const g3 = skew;
  // excessKurt is kurtosis - 3 (so we add 3 back for the formula's γ₄)
  const g4 = excessKurt + 3;

  const numerator = sr * Math.sqrt(T - 1);
  const denominator = Math.sqrt(1 - g3 * sr + ((g4 - 1) / 4) * sr * sr);
  if (denominator === 0) return 0;
  return normCdf(numerator / denominator);
}

function normCdf(x: number): number {
  // Standard normal CDF (Abramowitz & Stegun 7.1.26)
  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const p = 0.3275911;
  const sign = x < 0 ? -1 : 1;
  const absX = Math.abs(x) / Math.sqrt(2);
  const t = 1 / (1 + p * absX);
  const y =
    1 -
    ((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t * Math.exp(-absX * absX);
  return 0.5 * (1 + sign * y);
}

function skewness(returns: number[]): number {
  const n = returns.length;
  if (n < 3) return 0;
  const mean = returns.reduce((s, r) => s + r, 0) / n;
  const variance =
    returns.reduce((s, r) => s + (r - mean) ** 2, 0) / (n - 1);
  const std = Math.sqrt(Math.max(0, variance));
  if (std === 0) return 0;
  const skew =
    returns.reduce((s, r) => s + ((r - mean) / std) ** 3, 0) / n;
  return skew;
}

function kurtosis(returns: number[]): number {
  // Returns EXCESS kurtosis (kurt - 3) — matches what PSR formula expects.
  const n = returns.length;
  if (n < 4) return 0;
  const mean = returns.reduce((s, r) => s + r, 0) / n;
  const variance =
    returns.reduce((s, r) => s + (r - mean) ** 2, 0) / (n - 1);
  const std = Math.sqrt(Math.max(0, variance));
  if (std === 0) return 0;
  const kurt =
    returns.reduce((s, r) => s + ((r - mean) / std) ** 4, 0) / n;
  return kurt - 3;
}

// ── Metric computation from daily returns ───────────────────────────────────

interface ComputedMetrics {
  sharpe: number | null;
  maxDrawdown: number | null;
  totalTrades: number | null;
  totalReturn: number | null;
  winRate: number | null;
  avgRMultiple: number | null;
  profitFactor: number | null;
}

/**
 * Compute backtest metrics from a series of daily returns.
 *
 * - Sharpe: annualized (×√252)
 * - Max drawdown: worst peak-to-trough decline
 * - Total trades: estimated from sign changes in the return series
 *   (each sign change ≈ one round-trip trade)
 * - Win rate: fraction of positive return days
 * - Avg R-multiple: average daily return / daily std
 * - Profit factor: sum(wins) / |sum(losses)|
 */
function computeMetrics(dailyReturns: number[]): ComputedMetrics {
  const n = dailyReturns.length;
  if (n < 10) {
    return {
      sharpe: null, maxDrawdown: null, totalTrades: null,
      totalReturn: null, winRate: null, avgRMultiple: null, profitFactor: null,
    };
  }

  // Mean and standard deviation
  const mean = dailyReturns.reduce((s, r) => s + r, 0) / n;
  const variance = dailyReturns.reduce((s, r) => s + (r - mean) ** 2, 0) / (n - 1);
  const std = Math.sqrt(Math.max(0, variance));

  // Sharpe ratio (annualized)
  const sharpe = std > 0 ? (mean / std) * Math.sqrt(252) : 0;

  // Equity curve
  let equity = 1.0;
  let peak = 1.0;
  let maxDD = 0;
  for (const r of dailyReturns) {
    equity *= (1 + r);
    if (equity > peak) peak = equity;
    const dd = (equity - peak) / peak;
    if (dd < maxDD) maxDD = dd;
  }

  // Total return
  const totalReturn = equity - 1;

  // Estimate trades from sign changes
  let trades = 0;
  let currentSign = Math.sign(dailyReturns[0]);
  for (let i = 1; i < n; i++) {
    const sign = Math.sign(dailyReturns[i]);
    if (sign !== currentSign && sign !== 0) {
      trades++;
      currentSign = sign;
    }
  }
  // Each sign change is half a round-trip; minimum 5 trades
  const totalTrades = Math.max(5, Math.floor(trades / 2) + 1);

  // Win rate
  const wins = dailyReturns.filter((r) => r > 0).length;
  const winRate = wins / n;

  // Average R-multiple (return / std as R-unit)
  const avgRMultiple = std > 0 ? mean / std : 0;

  // Profit factor
  const grossProfit = dailyReturns.filter((r) => r > 0).reduce((s, r) => s + r, 0);
  const grossLoss = Math.abs(dailyReturns.filter((r) => r < 0).reduce((s, r) => s + r, 0));
  const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? Infinity : 0;

  return {
    sharpe,
    maxDrawdown: maxDD,
    totalTrades,
    totalReturn,
    winRate,
    avgRMultiple,
    profitFactor: isFinite(profitFactor) ? profitFactor : 0,
  };
}

// ── Helpers ─────────────────────────────────────────────────────────────────

function gaussianRandom(mean: number, std: number): number {
  return mean + std * standardNormal();
}

function standardNormal(): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function round(n: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round(n * factor) / factor;
}

function isoDateNDaysAgo(days: number): string {
  const d = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}
