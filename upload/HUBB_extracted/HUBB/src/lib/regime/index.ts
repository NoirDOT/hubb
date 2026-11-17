// ============================================================
// QuantForge – Regime Detection
// Heuristic + HMM regime classification
//
// Two methods:
//   1. heuristic — momentum + volatility percentile thresholds
//   2. hmm      — 2-state Gaussian Hidden Markov Model
//                 (Baum-Welch EM, Viterbi decoding)
//                 Detects structural breaks that heuristics miss
// ============================================================

import type { OHLCVBar, RegimeType, RegimePeriod } from '@/lib/backtest/types';
import { sma, stddev, isValid } from '@/lib/indicators';

/**
 * Detect market regimes using heuristic or HMM approach.
 *
 * @param bars OHLCV price data
 * @param method 'heuristic' (momentum + vol thresholds) or 'hmm' (2-state Gaussian HMM)
 */
export function detectRegimes(
  bars: OHLCVBar[],
  method?: 'hmm' | 'heuristic',
): RegimePeriod[] {
  if (bars.length < 40) return [];

  if (method === 'hmm') {
    try {
      return detectRegimesHMM(bars);
    } catch (err: any) {
      // HMM can fail on pathological data (e.g. all identical prices).
      // Fall back to heuristic gracefully.
      console.warn(
        `[regime] HMM detection failed (${err?.message ?? err}), falling back to heuristic.`
      );
      return detectRegimesHeuristic(bars);
    }
  }

  return detectRegimesHeuristic(bars);
}

// ── Heuristic Regime Detection ────────────────────────────────

function detectRegimesHeuristic(bars: OHLCVBar[]): RegimePeriod[] {
  const closes = bars.map((b) => b.close);

  // 20-day rolling momentum (return over 20 days)
  const momentumPeriod = 20;
  const momentum: number[] = new Array(closes.length).fill(NaN);
  for (let i = momentumPeriod; i < closes.length; i++) {
    if (closes[i - momentumPeriod] > 0) {
      momentum[i] = (closes[i] - closes[i - momentumPeriod]) / closes[i - momentumPeriod];
    }
  }

  // 20-day rolling volatility
  const vol = stddev(closes, 20);

  // Compute volatility percentile thresholds
  const validVols: number[] = [];
  for (let i = 0; i < vol.length; i++) {
    if (isValid(vol[i])) validVols.push(vol[i]);
  }

  if (validVols.length < 10) return [];

  validVols.sort((a, b) => a - b);
  const p25 = validVols[Math.floor(validVols.length * 0.25)];
  const p75 = validVols[Math.floor(validVols.length * 0.75)];

  // Momentum threshold
  const momThreshold = 0.02; // 2% over 20 days

  // Classify each bar
  const regimes: RegimePeriod[] = [];
  let currentRegime: RegimeType | null = null;
  let regimeStart = 0;

  for (let i = momentumPeriod; i < bars.length; i++) {
    const mom = momentum[i];
    const v = vol[i];

    if (!isValid(mom) || !isValid(v)) continue;

    let regime: RegimeType;

    // Priority: volatility overrides
    if (v > p75) {
      regime = 'high_vol';
    } else if (v < p25) {
      regime = 'low_vol';
    } else if (Math.abs(mom) > momThreshold) {
      regime = 'trending';
    } else {
      regime = 'mean_reverting';
    }

    // If regime changed, close previous period
    if (currentRegime !== null && regime !== currentRegime) {
      regimes.push({
        startDate: bars[regimeStart].date,
        endDate: bars[i - 1].date,
        regime: currentRegime,
        confidence: computeConfidence(currentRegime, momentum, vol, regimeStart, i - 1, p25, p75, momThreshold),
      });
      regimeStart = i;
    }

    if (currentRegime === null) {
      regimeStart = i;
    }

    currentRegime = regime;
  }

  // Close last regime
  if (currentRegime !== null && regimeStart < bars.length) {
    regimes.push({
      startDate: bars[regimeStart].date,
      endDate: bars[bars.length - 1].date,
      regime: currentRegime,
      confidence: computeConfidence(currentRegime, momentum, vol, regimeStart, bars.length - 1, p25, p75, momThreshold),
    });
  }

  return regimes;
}

// ── HMM Regime Detection ──────────────────────────────────────
//
// 2-state Gaussian HMM over log-returns:
//   State 0 → low volatility regime
//   State 1 → high volatility regime
//
// Uses Baum-Welch EM for parameter estimation and Viterbi
// for most-likely state sequence. Then maps states to
// RegimeType with momentum overlay for trending/mean_reverting.
//
// This is a simplified but functional HMM — no external deps.

function detectRegimesHMM(bars: OHLCVBar[]): RegimePeriod[] {
  const closes = bars.map((b) => b.close);

  // Compute log-returns
  const logReturns: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    if (closes[i - 1] > 0 && closes[i] > 0) {
      logReturns.push(Math.log(closes[i] / closes[i - 1]));
    }
  }

  if (logReturns.length < 40) {
    throw new Error('Not enough valid log-returns for HMM');
  }

  // Fit 2-state Gaussian HMM
  const hmm = fitGaussianHMM2State(logReturns, 20); // 20 EM iterations

  // Decode most likely state sequence (Viterbi)
  const states = viterbi(logReturns, hmm);

  // Map states to regimes with momentum overlay
  // State 0 = low vol, State 1 = high vol (by convention after sorting)
  const momentumPeriod = 20;
  const momentum: number[] = new Array(closes.length).fill(NaN);
  for (let i = momentumPeriod; i < closes.length; i++) {
    if (closes[i - momentumPeriod] > 0) {
      momentum[i] = (closes[i] - closes[i - momentumPeriod]) / closes[i - momentumPeriod];
    }
  }

  // Build regime periods from the state sequence
  // states[i] corresponds to bars[i+1] (because log-returns start at index 1)
  const regimes: RegimePeriod[] = [];
  let currentRegime: RegimeType | null = null;
  let regimeStart = 0;
  const momThreshold = 0.02;

  for (let i = 0; i < states.length; i++) {
    const barIdx = i + 1; // offset for log-returns
    if (barIdx >= bars.length) break;

    const mom = momentum[barIdx];
    const isHighVol = states[i] === 1;

    let regime: RegimeType;

    if (isHighVol) {
      regime = 'high_vol';
    } else if (isValid(mom) && Math.abs(mom) > momThreshold) {
      regime = 'trending';
    } else if (isValid(mom) && Math.abs(mom) <= momThreshold) {
      regime = 'mean_reverting';
    } else {
      regime = 'low_vol';
    }

    if (currentRegime !== null && regime !== currentRegime) {
      // Compute confidence based on state probability
      const conf = computeHMMConfidence(currentRegime, hmm, states, regimeStart, i);
      regimes.push({
        startDate: bars[regimeStart + 1].date,
        endDate: bars[barIdx - 1].date,
        regime: currentRegime,
        confidence: conf,
      });
      regimeStart = i;
    }

    if (currentRegime === null) {
      regimeStart = i;
    }

    currentRegime = regime;
  }

  // Close last regime
  if (currentRegime !== null && regimeStart < states.length) {
    const conf = computeHMMConfidence(currentRegime, hmm, states, regimeStart, states.length - 1);
    regimes.push({
      startDate: bars[regimeStart + 1].date,
      endDate: bars[Math.min(states.length, bars.length - 1)].date,
      regime: currentRegime,
      confidence: conf,
    });
  }

  return regimes;
}

// ── Gaussian HMM Implementation ───────────────────────────────

interface GaussianHMM {
  /** Transition matrix: A[i][j] = P(state_j | state_i). */
  A: number[][];
  /** State means. */
  mu: number[];
  /** State standard deviations. */
  sigma: number[];
  /** Initial state distribution. */
  pi: number[];
}

/**
 * Fit a 2-state Gaussian HMM using Baum-Welch EM.
 *
 * Initializes with K-means-style split on returns variance,
 * then runs EM iterations. Sorts states so state 0 = low vol,
 * state 1 = high vol.
 */
function fitGaussianHMM2State(observations: number[], maxIter: number): GaussianHMM {
  const N = 2; // number of states
  const T = observations.length;

  // ── Initialize ──────────────────────────────────────────────
  // Split observations into low/high volatility groups by median
  const sorted = [...observations].sort((a, b) => Math.abs(a) - Math.abs(b));
  const medianAbs = sorted[Math.floor(sorted.length / 2)];

  // State 0: low vol (below median), State 1: high vol (above median)
  const lowVol = observations.filter(x => Math.abs(x) <= medianAbs);
  const highVol = observations.filter(x => Math.abs(x) > medianAbs);

  let mu0 = lowVol.length > 0 ? lowVol.reduce((s, x) => s + x, 0) / lowVol.length : 0;
  let mu1 = highVol.length > 0 ? highVol.reduce((s, x) => s + x, 0) / highVol.length : 0;
  let sig0 = lowVol.length > 1 ? Math.sqrt(lowVol.reduce((s, x) => s + (x - mu0) ** 2, 0) / lowVol.length) : 0.01;
  let sig1 = highVol.length > 1 ? Math.sqrt(highVol.reduce((s, x) => s + (x - mu1) ** 2, 0) / highVol.length) : 0.02;

  // Floor sigmas to avoid division by zero
  sig0 = Math.max(sig0, 1e-8);
  sig1 = Math.max(sig1, 1e-8);

  // Transition matrix — slightly sticky (0.7 self, 0.3 cross)
  let A = [
    [0.7, 0.3],
    [0.3, 0.7],
  ];

  // Initial distribution — uniform
  let pi = [0.5, 0.5];

  // ── EM iterations ───────────────────────────────────────────
  for (let iter = 0; iter < maxIter; iter++) {
    // Forward-backward to get alpha, beta
    const { alpha, beta, scale } = forwardBackward(observations, { A, mu: [mu0, mu1], sigma: [sig0, sig1], pi });

    // Compute gamma (posterior state probabilities) and xi (posterior transition probabilities)
    const gamma: number[][] = [];
    for (let t = 0; t < T; t++) {
      const denom = alpha[t][0] * beta[t][0] + alpha[t][1] * beta[t][1];
      gamma.push([
        denom > 0 ? (alpha[t][0] * beta[t][0]) / denom : 0.5,
        denom > 0 ? (alpha[t][1] * beta[t][1]) / denom : 0.5,
      ]);
    }

    // Re-estimate parameters
    // New pi
    pi = [gamma[0][0], gamma[0][1]];

    // New A
    const xi00 = sumXi(observations, alpha, beta, A, [mu0, mu1], [sig0, sig1], 0, 0);
    const xi01 = sumXi(observations, alpha, beta, A, [mu0, mu1], [sig0, sig1], 0, 1);
    const xi10 = sumXi(observations, alpha, beta, A, [mu0, mu1], [sig0, sig1], 1, 0);
    const xi11 = sumXi(observations, alpha, beta, A, [mu0, mu1], [sig0, sig1], 1, 1);

    const sumXi0 = xi00 + xi01;
    const sumXi1 = xi10 + xi11;
    A = [
      [sumXi0 > 0 ? xi00 / sumXi0 : 0.5, sumXi0 > 0 ? xi01 / sumXi0 : 0.5],
      [sumXi1 > 0 ? xi10 / sumXi1 : 0.5, sumXi1 > 0 ? xi11 / sumXi1 : 0.5],
    ];

    // New mu and sigma
    let gSum0 = 0, gSum1 = 0, gxSum0 = 0, gxSum1 = 0;
    for (let t = 0; t < T; t++) {
      gSum0 += gamma[t][0];
      gSum1 += gamma[t][1];
      gxSum0 += gamma[t][0] * observations[t];
      gxSum1 += gamma[t][1] * observations[t];
    }

    mu0 = gSum0 > 0 ? gxSum0 / gSum0 : 0;
    mu1 = gSum1 > 0 ? gxSum1 / gSum1 : 0;

    let gVar0 = 0, gVar1 = 0;
    for (let t = 0; t < T; t++) {
      gVar0 += gamma[t][0] * (observations[t] - mu0) ** 2;
      gVar1 += gamma[t][1] * (observations[t] - mu1) ** 2;
    }

    sig0 = Math.max(gSum0 > 0 ? Math.sqrt(gVar0 / gSum0) : 0.01, 1e-8);
    sig1 = Math.max(gSum1 > 0 ? Math.sqrt(gVar1 / gSum1) : 0.02, 1e-8);
  }

  // Sort states so state 0 = low vol (smaller sigma), state 1 = high vol
  if (sig0 > sig1) {
    [mu0, mu1] = [mu1, mu0];
    [sig0, sig1] = [sig1, sig0];
    [pi[0], pi[1]] = [pi[1], pi[0]];
    A = [
      [A[1][1], A[1][0]],
      [A[0][1], A[0][0]],
    ];
  }

  return { A, mu: [mu0, mu1], sigma: [sig0, sig1], pi };
}

/** Gaussian emission probability. */
function gaussianPDF(x: number, mu: number, sigma: number): number {
  const exp = -0.5 * ((x - mu) / sigma) ** 2;
  return (1 / (sigma * Math.sqrt(2 * Math.PI))) * Math.exp(exp);
}

/** Forward-backward algorithm with scaling to prevent underflow. */
function forwardBackward(
  obs: number[],
  hmm: GaussianHMM,
): { alpha: number[][]; beta: number[][]; scale: number[] } {
  const T = obs.length;
  const alpha: number[][] = [];
  const beta: number[][] = [];
  const scale: number[] = [];

  // Forward pass with scaling
  alpha.push([
    hmm.pi[0] * gaussianPDF(obs[0], hmm.mu[0], hmm.sigma[0]),
    hmm.pi[1] * gaussianPDF(obs[0], hmm.mu[1], hmm.sigma[1]),
  ]);
  scale.push(alpha[0][0] + alpha[0][1]);
  if (scale[0] > 0) {
    alpha[0][0] /= scale[0];
    alpha[0][1] /= scale[0];
  }

  for (let t = 1; t < T; t++) {
    const a0 = (alpha[t - 1][0] * hmm.A[0][0] + alpha[t - 1][1] * hmm.A[1][0]) *
               gaussianPDF(obs[t], hmm.mu[0], hmm.sigma[0]);
    const a1 = (alpha[t - 1][0] * hmm.A[0][1] + alpha[t - 1][1] * hmm.A[1][1]) *
               gaussianPDF(obs[t], hmm.mu[1], hmm.sigma[1]);
    alpha.push([a0, a1]);
    scale.push(a0 + a1);
    if (scale[t] > 0) {
      alpha[t][0] /= scale[t];
      alpha[t][1] /= scale[t];
    }
  }

  // Backward pass with scaling
  beta.push([1, 1]); // beta[T-1] = [1, 1]
  for (let t = T - 2; t >= 0; t--) {
    const b0 = hmm.A[0][0] * gaussianPDF(obs[t + 1], hmm.mu[0], hmm.sigma[0]) * beta[0][0] +
               hmm.A[0][1] * gaussianPDF(obs[t + 1], hmm.mu[1], hmm.sigma[1]) * beta[0][1];
    const b1 = hmm.A[1][0] * gaussianPDF(obs[t + 1], hmm.mu[0], hmm.sigma[0]) * beta[0][0] +
               hmm.A[1][1] * gaussianPDF(obs[t + 1], hmm.mu[1], hmm.sigma[1]) * beta[0][1];
    beta.unshift([b0, b1]); // prepend
    if (scale[t + 1] > 0) {
      beta[0][0] /= scale[t + 1];
      beta[0][1] /= scale[t + 1];
    }
  }

  return { alpha, beta, scale };
}

/** Sum of xi[i][j] across time — posterior transition probability. */
function sumXi(
  obs: number[],
  alpha: number[][],
  beta: number[][],
  A: number[][],
  mu: number[],
  sigma: number[],
  i: number,
  j: number,
): number {
  let sum = 0;
  for (let t = 0; t < obs.length - 1; t++) {
    const emission = gaussianPDF(obs[t + 1], mu[j], sigma[j]);
    const denom = alpha[t][0] * beta[t][0] + alpha[t][1] * beta[t][1];
    if (denom > 0) {
      sum += (alpha[t][i] * A[i][j] * emission * beta[t + 1][j]) / denom;
    }
  }
  return sum;
}

/** Viterbi algorithm — find most likely state sequence. */
function viterbi(obs: number[], hmm: GaussianHMM): number[] {
  const T = obs.length;
  const N = 2;
  const delta: number[][] = [];
  const psi: number[][] = [];

  // Initialize
  delta.push([
    Math.log(Math.max(hmm.pi[0] * gaussianPDF(obs[0], hmm.mu[0], hmm.sigma[0]), 1e-300)),
    Math.log(Math.max(hmm.pi[1] * gaussianPDF(obs[0], hmm.mu[1], hmm.sigma[1]), 1e-300)),
  ]);
  psi.push([0, 0]);

  // Recursion
  for (let t = 1; t < T; t++) {
    const d: number[] = [];
    const p: number[] = [];
    for (let j = 0; j < N; j++) {
      const emission = Math.log(Math.max(gaussianPDF(obs[t], hmm.mu[j], hmm.sigma[j]), 1e-300));
      let bestDelta = -Infinity;
      let bestPsi = 0;
      for (let i = 0; i < N; i++) {
        const val = delta[t - 1][i] + Math.log(Math.max(hmm.A[i][j], 1e-300)) + emission;
        if (val > bestDelta) {
          bestDelta = val;
          bestPsi = i;
        }
      }
      d.push(bestDelta);
      p.push(bestPsi);
    }
    delta.push(d);
    psi.push(p);
  }

  // Backtrace
  const states: number[] = new Array(T);
  // Find best final state
  states[T - 1] = delta[T - 1][0] > delta[T - 1][1] ? 0 : 1;
  for (let t = T - 2; t >= 0; t--) {
    states[t] = psi[t + 1][states[t + 1]];
  }

  return states;
}

/** Compute confidence for HMM-detected regime. */
function computeHMMConfidence(
  regime: RegimeType,
  hmm: GaussianHMM,
  states: number[],
  start: number,
  end: number,
): number {
  // Base confidence from how separated the HMM states are
  const volRatio = hmm.sigma[1] / Math.max(hmm.sigma[0], 1e-8);
  const separationConf = Math.min(volRatio / 3, 1); // Higher ratio = more confident

  // Consistency: fraction of bars in this period that match the regime's expected state
  const expectedState = (regime === 'high_vol') ? 1 : 0;
  let matchCount = 0;
  for (let t = start; t <= end && t < states.length; t++) {
    if (states[t] === expectedState) matchCount++;
  }
  const consistency = (end > start) ? matchCount / (end - start + 1) : 0.5;

  // Combine
  const confidence = 0.4 * separationConf + 0.6 * consistency;
  return parseFloat(Math.max(0, Math.min(1, confidence)).toFixed(3));
}

// ── Confidence Computation (Heuristic) ────────────────────────

function computeConfidence(
  regime: RegimeType,
  momentum: number[],
  volatility: number[],
  start: number,
  end: number,
  p25: number,
  p75: number,
  momThreshold: number,
): number {
  let sumConfidence = 0;
  let count = 0;

  for (let i = start; i <= end && i < momentum.length; i++) {
    const mom = momentum[i];
    const vol = volatility[i];
    if (!isValid(mom) || !isValid(vol)) continue;

    let conf = 0;
    switch (regime) {
      case 'trending':
        conf = Math.min(Math.abs(mom) / momThreshold, 2) / 2; // 0-1
        break;
      case 'mean_reverting':
        conf = Math.max(0, 1 - Math.abs(mom) / momThreshold); // closer to 0 momentum = higher confidence
        break;
      case 'high_vol':
        conf = p75 > 0 ? Math.min((vol - p75) / p75, 1) : 0.5;
        break;
      case 'low_vol':
        conf = p25 > 0 ? Math.min((p25 - vol) / p25, 1) : 0.5;
        break;
    }

    sumConfidence += conf;
    count++;
  }

  return count > 0 ? parseFloat((sumConfidence / count).toFixed(3)) : 0.5;
}
