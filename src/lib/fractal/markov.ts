// ─── markov.ts — Pure-TS port of statsmodels.tsa.regime_switching.markov_regression ──
//
// Python's MarkovRegression(k_regimes=2, trend='c', switching_variance=True)
// fits a 2-state Gaussian HMM with regime-dependent means + variances. We
// replicate this with a textbook Baum-Welch EM implementation — same inputs
// (log returns), same outputs (smoothed regime probabilities, transition
// matrix, regime means + variances).
//
// ─── Algorithm ─────────────────────────────────────────────────────────────
//
// Hidden Markov Model with 2 regimes (bull/bear), Gaussian emissions:
//   p(r_t | s_t = i) = N(r_t ; μ_i, σ_i²)
//
// Transition matrix:
//   P = [ p00  p01 ]   where p_ij = P(s_{t+1}=j | s_t=i)
//       [ p10  p11 ]
//
// EM (Baum-Welch):
//   E-step: forward-backward to compute γ_t(i) = P(s_t=i | obs) + ξ_t(i,j) = P(s_t=i, s_{t+1}=j | obs)
//   M-step: update μ_i, σ_i², P from γ + ξ
//
// Convergence: log-likelihood stops improving (tol=1e-6) OR maxIter reached.
//
// ─── Bull/bear classification ─────────────────────────────────────────────
//
// statsmodels labels regimes 0/1 arbitrarily. We classify bull = regime
// with higher mean return, bear = lower mean — same as the Python code.
//
// ─── Inputs ───────────────────────────────────────────────────────────────
//
//   returns: number[] — daily log returns (or any stationary series)
//   minLen: number   — minimum length to attempt fit (default 500 = ~2y daily)
//
// ─── Outputs ─────────────────────────────────────────────────────────────
//
//   status: "ok" | "insufficient_data" | "fit_failed"
//   smoothed_probs: Float64Array of length 2*N — [P(s_0=0), P(s_0=1), P(s_1=0), ...]
//   bull_state: 0 | 1
//   bear_state: 0 | 1
//   p_bull_to_bull, p_bull_to_bear, p_bear_to_bull, p_bear_to_bear — transition probs
//   bull_mean_daily_pct, bear_mean_daily_pct — regime means (×100 for display)
//   bull_expected_duration_days — 1 / (1 - p_bull_to_bull)
//   bear_expected_duration_days — 1 / p_bear_to_bull
//   n_obs — number of returns used
//   log_likelihood — final log-likelihood (for diagnostics)
//   iterations — EM iterations run

export interface MarkovFitResult {
  status: "ok" | "insufficient_data" | "fit_failed";
  smoothed_probs?: Float64Array; // length 2*N
  bull_state?: 0 | 1;
  bear_state?: 0 | 1;
  p_bull_to_bull?: number;
  p_bull_to_bear?: number;
  p_bear_to_bull?: number;
  p_bear_to_bear?: number;
  bull_mean_daily_pct?: number;
  bear_mean_daily_pct?: number;
  bull_vol_daily_pct?: number;
  bear_vol_daily_pct?: number;
  bull_expected_duration_days?: number;
  bear_expected_duration_days?: number;
  n_obs?: number;
  log_likelihood?: number;
  iterations?: number;
}

// ─── Numerical helpers ───────────────────────────────────────────────────────

const LOG_2PI = Math.log(2 * Math.PI);

/** Standard normal log-density: log N(x ; μ, σ²). */
function logNormalPdf(x: number, mu: number, sigma2: number): number {
  if (sigma2 <= 0) return -Infinity;
  const z = (x - mu) / Math.sqrt(sigma2);
  return -0.5 * (LOG_2PI + Math.log(sigma2) + z * z);
}

/** Numerically-stable softmax over a 2-element log-space vector. */
function softmax2(logA: number, logB: number): [number, number] {
  // Subtract max for stability
  const m = Math.max(logA, logB);
  const a = Math.exp(logA - m);
  const b = Math.exp(logB - m);
  const sum = a + b;
  return [a / sum, b / sum];
}

/** Clamp a probability into (eps, 1-eps) to avoid log(0). */
function clampProb(p: number, eps = 1e-8): number {
  return Math.max(eps, Math.min(1 - eps, p));
}

// ─── EM iteration (Baum-Welch for 2-state Gaussian HMM) ─────────────────────

interface EMState {
  // Initial state distribution (always 0.5/0.5 — statsmodels default for trend='c')
  pi0: [number, number];
  // Transition matrix
  P: [[number, number], [number, number]]; // P[i][j] = P(s_{t+1}=j | s_t=i)
  // Regime means
  mu: [number, number];
  // Regime variances
  sigma2: [number, number];
}

interface EMStepResult {
  gamma: Float64Array; // length 2*N — posterior P(s_t=i | obs)
  xi_sum: [[number, number], [number, number]]; // sum over t of P(s_t=i, s_{t+1}=j | obs)
  log_likelihood: number;
  converged: boolean;
}

/**
 * Forward-backward pass for the E-step.
 *
 * Forward (α):  α_t(i) = P(s_t=i, obs_{1:t})
 * Backward (β): β_t(i) = P(obs_{t+1:T} | s_t=i)
 *
 * Posterior:    γ_t(i) = α_t(i) · β_t(i) / Σ_j α_t(j) · β_t(j)
 * Joint:        ξ_t(i,j) = α_t(i) · P[i][j] · N(r_{t+1}; μ_j, σ²_j) · β_{t+1}(j) / Z
 *
 * Returns γ, ξ_sum (over t), and the log-likelihood.
 */
function eStep(returns: number[], state: EMState): EMStepResult {
  const N = returns.length;
  const { pi0, P, mu, sigma2 } = state;

  // Precompute emission log-likelihoods: emLog[i][t] = log N(r_t ; μ_i, σ²_i)
  const emLog0 = new Float64Array(N);
  const emLog1 = new Float64Array(N);
  for (let t = 0; t < N; t++) {
    emLog0[t] = logNormalPdf(returns[t], mu[0], sigma2[0]);
    emLog1[t] = logNormalPdf(returns[t], mu[1], sigma2[1]);
  }

  // Forward in log-space (numerically stable via the standard scaling trick:
  // subtract the per-step max before exponentiating).
  const logAlpha0 = new Float64Array(N);
  const logAlpha1 = new Float64Array(N);
  logAlpha0[0] = Math.log(pi0[0]) + emLog0[0];
  logAlpha1[0] = Math.log(pi0[1]) + emLog1[0];

  // log transition probs
  const logP00 = Math.log(P[0][0]);
  const logP01 = Math.log(P[0][1]);
  const logP10 = Math.log(P[1][0]);
  const logP11 = Math.log(P[1][1]);

  for (let t = 1; t < N; t++) {
    // α_t(0) = [α_{t-1}(0)·P00 + α_{t-1}(1)·P10] · N(r_t; μ_0, σ²_0)
    // In log-space: log α_t(0) = logaddexp(log α_{t-1}(0) + logP00, log α_{t-1}(1) + logP10) + emLog0[t]
    logAlpha0[t] = logAddExp(logAlpha0[t - 1] + logP00, logAlpha1[t - 1] + logP10) + emLog0[t];
    logAlpha1[t] = logAddExp(logAlpha0[t - 1] + logP01, logAlpha1[t - 1] + logP11) + emLog1[t];
  }

  // Log-likelihood = log Σ_i α_T(i) — standard result for HMMs
  const logLik = logAddExp(logAlpha0[N - 1], logAlpha1[N - 1]);

  // Backward in log-space
  const logBeta0 = new Float64Array(N);
  const logBeta1 = new Float64Array(N);
  logBeta0[N - 1] = 0; // log(1)
  logBeta1[N - 1] = 0;
  for (let t = N - 2; t >= 0; t--) {
    // β_t(i) = Σ_j P[i][j] · N(r_{t+1}; μ_j, σ²_j) · β_{t+1}(j)
    logBeta0[t] = logAddExp(
      logP00 + emLog0[t + 1] + logBeta0[t + 1],
      logP01 + emLog1[t + 1] + logBeta1[t + 1]
    );
    logBeta1[t] = logAddExp(
      logP10 + emLog0[t + 1] + logBeta0[t + 1],
      logP11 + emLog1[t + 1] + logBeta1[t + 1]
    );
  }

  // Posterior γ_t(i) = α_t(i)·β_t(i) / Σ_j α_t(j)·β_t(j)
  const gamma = new Float64Array(2 * N);
  for (let t = 0; t < N; t++) {
    const la0 = logAlpha0[t] + logBeta0[t];
    const la1 = logAlpha1[t] + logBeta1[t];
    const [p0, p1] = softmax2(la0, la1);
    gamma[2 * t] = p0;
    gamma[2 * t + 1] = p1;
  }

  // ξ_t(i,j) = α_t(i)·P[i][j]·N(r_{t+1};μ_j,σ²_j)·β_{t+1}(j) / Z
  // Sum over t = 0..N-2 to get ξ_sum[i][j] used in M-step
  let xi_sum00 = 0, xi_sum01 = 0, xi_sum10 = 0, xi_sum11 = 0;
  for (let t = 0; t < N - 1; t++) {
    // Compute the 4 unnormalized ξ values in log-space, then softmax.
    // ξ_t(i,j) = log α_t(i) + log P[i][j] + emLog[j][t+1] + log β_{t+1}(j) - log Z
    // where log Z = logLik (constant per sequence). Subtract for stability.
    const la0 = logAlpha0[t];
    const la1 = logAlpha1[t];
    const lb0 = logBeta0[t + 1];
    const lb1 = logBeta1[t + 1];
    const lxi00 = la0 + logP00 + emLog0[t + 1] + lb0 - logLik;
    const lxi01 = la0 + logP01 + emLog1[t + 1] + lb1 - logLik;
    const lxi10 = la1 + logP10 + emLog0[t + 1] + lb0 - logLik;
    const lxi11 = la1 + logP11 + emLog1[t + 1] + lb1 - logLik;
    // Softmax over 4 values
    const m = Math.max(lxi00, lxi01, lxi10, lxi11);
    const e00 = Math.exp(lxi00 - m);
    const e01 = Math.exp(lxi01 - m);
    const e10 = Math.exp(lxi10 - m);
    const e11 = Math.exp(lxi11 - m);
    const s = e00 + e01 + e10 + e11;
    xi_sum00 += e00 / s;
    xi_sum01 += e01 / s;
    xi_sum10 += e10 / s;
    xi_sum11 += e11 / s;
  }

  return {
    gamma,
    xi_sum: [[xi_sum00, xi_sum01], [xi_sum10, xi_sum11]],
    log_likelihood: logLik,
    converged: false,
  };
}

/** Numerically-stable logaddexp: log(exp(a) + exp(b)). */
function logAddExp(a: number, b: number): number {
  if (a === -Infinity) return b;
  if (b === -Infinity) return a;
  const m = Math.max(a, b);
  return m + Math.log(Math.exp(a - m) + Math.exp(b - m));
}

// ─── M-step: update params from γ + ξ_sum ────────────────────────────────────

function mStep(returns: number[], gamma: Float64Array, xi_sum: [[number, number], [number, number]]): EMState {
  const N = returns.length;

  // Update transition matrix: P[i][j] = ξ_sum[i][j] / Σ_j ξ_sum[i][j]
  const p00 = xi_sum[0][0] / (xi_sum[0][0] + xi_sum[0][1] || 1);
  const p01 = 1 - p00;
  const p10 = xi_sum[1][0] / (xi_sum[1][0] + xi_sum[1][1] || 1);
  const p11 = 1 - p10;

  // Update means + variances — weighted by γ
  // μ_i = Σ_t γ_t(i) · r_t / Σ_t γ_t(i)
  let sumG0 = 0, sumG1 = 0;
  let sumGR0 = 0, sumGR1 = 0;
  for (let t = 0; t < N; t++) {
    const g0 = gamma[2 * t];
    const g1 = gamma[2 * t + 1];
    sumG0 += g0;
    sumG1 += g1;
    sumGR0 += g0 * returns[t];
    sumGR1 += g1 * returns[t];
  }
  const mu0 = sumG0 > 0 ? sumGR0 / sumG0 : 0;
  const mu1 = sumG1 > 0 ? sumGR1 / sumG1 : 0;

  // σ²_i = Σ_t γ_t(i) · (r_t - μ_i)² / Σ_t γ_t(i)
  let sumGSq0 = 0, sumGSq1 = 0;
  for (let t = 0; t < N; t++) {
    const g0 = gamma[2 * t];
    const g1 = gamma[2 * t + 1];
    const d0 = returns[t] - mu0;
    const d1 = returns[t] - mu1;
    sumGSq0 += g0 * d0 * d0;
    sumGSq1 += g1 * d1 * d1;
  }
  // Floor variance to avoid log(0) — small positive constant
  const MIN_VAR = 1e-8;
  const sigma2_0 = Math.max(sumG0 > 0 ? sumGSq0 / sumG0 : MIN_VAR, MIN_VAR);
  const sigma2_1 = Math.max(sumG1 > 0 ? sumGSq1 / sumG1 : MIN_VAR, MIN_VAR);

  // Initial state distribution — set to γ at t=0 (standard practice)
  const pi0: [number, number] = [gamma[0], gamma[1]];

  return {
    pi0,
    P: [[p00, p01], [p10, p11]],
    mu: [mu0, mu1],
    sigma2: [sigma2_0, sigma2_1],
  };
}

// ─── Top-level fit ──────────────────────────────────────────────────────────

export interface FitOptions {
  minLen?: number;
  maxIter?: number;
  tol?: number;
  // Truncate to most recent N bars (Python: r = returns[-2520:])
  truncateN?: number;
}

const DEFAULT_OPTS: Required<FitOptions> = {
  minLen: 500,
  maxIter: 200,
  tol: 1e-6,
  truncateN: 2520, // ~10 trading years
};

/**
 * Fit a 2-state Markov regime switching model to a return series.
 *
 * Pure-TS port of:
 *   MarkovRegression(r, k_regimes=2, trend='c', switching_variance=True)
 *   .fit(maxiter=200, disp=False)
 *
 * Returns the same shape as the Python `fit_markov_2state` function.
 */
export function fitMarkov2State(
  returns: number[],
  opts: FitOptions = {}
): MarkovFitResult {
  const o = { ...DEFAULT_OPTS, ...opts };

  // Truncate to most recent N bars (matches Python's r = returns[-2520:])
  let r = returns;
  if (r.length > o.truncateN) r = r.slice(-o.truncateN);

  // Filter NaN/Infinity (defensive — computeLogReturns already does this)
  r = r.filter((v) => Number.isFinite(v));

  if (r.length < o.minLen) {
    return { status: "insufficient_data" };
  }

  const N = r.length;

  // ── Initialize parameters ──────────────────────────────────────────────
  // statsmodels uses EM with random restarts internally; we use a single
  // deterministic initialization that's robust for daily-return series:
  //   regime 0 = below-median returns, regime 1 = above-median
  // This gives the EM a sensible starting point and converges in <50 iters
  // for typical daily-log-return data (Sharpe-shaped distributions).
  const sortedR = [...r].sort((a, b) => a - b);
  const median = sortedR[Math.floor(N / 2)];
  const mean = r.reduce((s, v) => s + v, 0) / N;
  const variance = r.reduce((s, v) => s + (v - mean) ** 2, 0) / N;

  // Regime 0: lower half (bear) — slightly negative mean, higher vol
  // Regime 1: upper half (bull) — slightly positive mean, lower vol
  const r0 = r.filter((v) => v <= median);
  const r1 = r.filter((v) => v > median);
  const mu0Init = r0.length > 0 ? r0.reduce((s, v) => s + v, 0) / r0.length : mean - 0.001;
  const mu1Init = r1.length > 0 ? r1.reduce((s, v) => s + v, 0) / r1.length : mean + 0.001;
  const sigma2Init0 = Math.max(
    r0.length > 1
      ? r0.reduce((s, v) => s + (v - mu0Init) ** 2, 0) / r0.length
      : variance * 1.5,
    1e-6
  );
  const sigma2Init1 = Math.max(
    r1.length > 1
      ? r1.reduce((s, v) => s + (v - mu1Init) ** 2, 0) / r1.length
      : variance * 0.5,
    1e-6
  );

  let state: EMState = {
    pi0: [0.5, 0.5],
    // Initial transition: high persistence (typical for regimes — bull/bear
    // states last for many days). p00 = 0.95 means regime 0 lasts ~20 days
    // on average; p11 = 0.97 means regime 1 lasts ~33 days. EM will refine.
    P: [[0.95, 0.05], [0.03, 0.97]],
    mu: [mu0Init, mu1Init],
    sigma2: [sigma2Init0, sigma2Init1],
  };

  // ── EM iterations ──────────────────────────────────────────────────────
  let prevLogLik = -Infinity;
  let iter = 0;
  let lastResult: EMStepResult | null = null;

  for (iter = 0; iter < o.maxIter; iter++) {
    try {
      const result = eStep(r, state);
      lastResult = result;
      // Convergence check
      if (Math.abs(result.log_likelihood - prevLogLik) < o.tol) {
        return buildResult(r, state, result, iter, true);
      }
      prevLogLik = result.log_likelihood;
      state = mStep(r, result.gamma, result.xi_sum);
    } catch {
      return { status: "fit_failed" };
    }
  }

  if (!lastResult) return { status: "fit_failed" };
  return buildResult(r, state, lastResult, iter, false);
}

function buildResult(
  returns: number[],
  state: EMState,
  result: EMStepResult,
  iterations: number,
  converged: boolean
): MarkovFitResult {
  const N = returns.length;
  const { mu, sigma2, P } = state;

  // Classify bull/bear: bull = regime with higher mean return
  const bullState: 0 | 1 = mu[1] > mu[0] ? 1 : 0;
  const bearState: 0 | 1 = (1 - bullState) as 0 | 1;

  const pBullBull = P[bullState][bullState];
  const pBullBear = P[bullState][bearState];
  const pBearBull = P[bearState][bullState];
  const pBearBear = P[bearState][bearState];

  return {
    status: "ok",
    smoothed_probs: result.gamma,
    bull_state: bullState,
    bear_state: bearState,
    p_bull_to_bull: pBullBull,
    p_bull_to_bear: pBullBear,
    p_bear_to_bull: pBearBull,
    p_bear_to_bear: pBearBear,
    bull_mean_daily_pct: mu[bullState] * 100,
    bear_mean_daily_pct: mu[bearState] * 100,
    bull_vol_daily_pct: Math.sqrt(sigma2[bullState]) * 100,
    bear_vol_daily_pct: Math.sqrt(sigma2[bearState]) * 100,
    bull_expected_duration_days: 1 / Math.max(1 - pBullBull, 0.001),
    bear_expected_duration_days:
      pBearBull > 0 ? 1 / pBearBull : Number.POSITIVE_INFINITY,
    n_obs: N,
    log_likelihood: result.log_likelihood,
    iterations,
  };
}

// ─── Convenience: extract last 90 days of bull probability for sparkline ─────

export function bullProbHistory(fit: MarkovFitResult, days: number = 90): number[] {
  if (fit.status !== "ok" || !fit.smoothed_probs || fit.bull_state == null) {
    return [];
  }
  const N = fit.smoothed_probs.length / 2;
  const bullIdx = fit.bull_state;
  const start = Math.max(0, N - days);
  const out: number[] = [];
  for (let t = start; t < N; t++) {
    out.push(fit.smoothed_probs[2 * t + bullIdx] * 100);
  }
  return out;
}

// ─── Current regime classification ─────────────────────────────────────────

export type RegimeLabel = "BULL" | "BULL_LEAN" | "BEAR" | "TRANSITION";

export interface RegimeClassification {
  regime: RegimeLabel;
  regimeColor: string;
  regimeAction: string;
  currentBullProb: number; // 0-1
  currentBearProb: number; // 0-1
}

/**
 * Classify the current regime from the smoothed probabilities.
 *
 * Mirrors the Python logic in daily_signal_generator_v21.py:
 *   - bull > 0.6   → BULL          (full Kelly)
 *   - bull > 0.5   → BULL_LEAN     (75% Kelly)
 *   - bear > 0.6   → BEAR          (40% Kelly)
 *   - else         → TRANSITION    (55% Kelly)
 */
export function classifyRegime(fit: MarkovFitResult): RegimeClassification | null {
  if (fit.status !== "ok" || !fit.smoothed_probs || fit.bull_state == null) {
    return null;
  }
  const N = fit.smoothed_probs.length / 2;
  const bullIdx = fit.bull_state;
  const bearIdx = fit.bear_state;
  const currentBull = fit.smoothed_probs[2 * (N - 1) + bullIdx];
  const currentBear = fit.smoothed_probs[2 * (N - 1) + (bearIdx ?? 0)];

  let regime: RegimeLabel;
  let color: string;
  let action: string;

  if (currentBull > 0.6) {
    regime = "BULL";
    color = "#10b981"; // emerald-500
    action = "Full Kelly — regime supports trend-following";
  } else if (currentBull > 0.5) {
    regime = "BULL_LEAN";
    color = "#84cc16"; // lime-500
    action = "75% Kelly — leaning bull";
  } else if (currentBear > 0.6) {
    regime = "BEAR";
    color = "#ef4444"; // red-500
    action = "40% Kelly — reduce all positions";
  } else {
    regime = "TRANSITION";
    color = "#f59e0b"; // amber-500
    action = "55% Kelly — uncertain regime";
  }

  return {
    regime,
    regimeColor: color,
    regimeAction: action,
    currentBullProb: currentBull,
    currentBearProb: currentBear,
  };
}

