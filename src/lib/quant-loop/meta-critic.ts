// ─────────────────────────────────────────────────────────────────────────────
// quant-loop/meta-critic.ts — Loop-level validation (the "hard 30%").
//
// Two responsibilities:
//   1. Per-strategy: Deflated Sharpe Ratio (DSR) with cumulative cycle count.
//      DSR discounts a strategy's Sharpe based on the number of trials the
//      loop has run — not just the trials in this single backtest run.
//   2. Loop-level: Compounding Loop Sharpe = rolling live PnL improvement
//      per cycle vs. backtest metric improvement per cycle. If backtest up
//      but live flat → meta-overfitting flag.
//
// The meta-critic is intentionally NOT an LLM. It's a deterministic
// statistical gatekeeper governed by time-series math. This is the only
// defensible answer to "who watches the watcher" — you don't build a
// smarter watcher, you build a deterministic one.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db";
import type { MetaCriticReport, MetaVerdict } from "./types";

// ── Deflated Sharpe Ratio ───────────────────────────────────────────────────
//
// Implements López de Prado's DSR:
//   DSR = Φ( ((SR̂ - SR*) · √(T-1)) / √(1 - γ₃·SR̂ + (γ₄-1)/4 · SR̂²) )
//
// Where:
//   SR̂ = observed Sharpe ratio
//   SR* = maximum Sharpe expected under multiple testing (the "null")
//   T   = number of observations (sample size)
//   γ₃  = skewness of returns
//   γ₄  = kurtosis of returns
//
// For v1, we use a simplified version that assumes normal returns
// (γ₃ = 0, γ₄ = 3) and uses the cumulative cycle count as the multiple-testing
// correction factor.

/**
 * Compute the Deflated Sharpe Ratio.
 *
 * @param observedSharpe The strategy's observed Sharpe ratio
 * @param trials The cumulative number of hypotheses the loop has tested
 *   (NOT just this one — this is the meta-correction)
 * @param observations The number of return observations (e.g. trading days)
 * @param skewness Returns skewness (default 0 for normal assumption)
 * @param kurtosis Returns kurtosis (default 3 for normal assumption)
 * @returns DSR value in [0, 1] — probability that the true Sharpe > 0
 *   after accounting for multiple testing
 */
export function deflatedSharpeRatio(
  observedSharpe: number,
  trials: number,
  observations: number,
  skewness = 0,
  kurtosis = 3
): number {
  // Standard normal CDF approximation (Abramowitz & Stegun 7.1.26)
  function normCdf(x: number): number {
    const a1 = 0.254829592;
    const a2 = -0.284496736;
    const a3 = 1.421413741;
    const a4 = -1.453152027;
    const a5 = 1.061405429;
    const p = 0.3275911;
    const sign = x < 0 ? -1 : 1;
    x = Math.abs(x) / Math.sqrt(2);
    const t = 1 / (1 + p * x);
    const y = 1 - ((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t * Math.exp(-x * x);
    return 0.5 * (1 + sign * y);
  }

  // SR* — the maximum expected Sharpe under multiple testing
  // Approximation: SR* ≈ √(2 · ln(N)) where N is the number of trials
  // (Bailey & López de Prado 2014)
  const N = Math.max(1, trials);
  const srStar = Math.sqrt(2 * Math.log(N));

  const T = Math.max(2, observations);
  const sr = observedSharpe;
  const g3 = skewness;
  const g4 = kurtosis;

  // DSR = Φ( ((SR̂ - SR*) · √(T-1)) / √(1 - γ₃·SR̂ + (γ₄-1)/4 · SR̂²) )
  const numerator = (sr - srStar) * Math.sqrt(T - 1);
  const denominator = Math.sqrt(1 - g3 * sr + ((g4 - 1) / 4) * sr * sr);

  if (denominator === 0) return 0;
  return normCdf(numerator / denominator);
}

// ── Compounding Loop Sharpe ─────────────────────────────────────────────────
//
// The loop-level meta-metric. Computes the rolling live PnL Sharpe vs the
// rolling backtest Sharpe over the last N cycles. If they diverge (backtest
// up, live flat), the loop is meta-overfitting.
//
// Returns:
//   {
//     rollingLiveSharpe:  last-N cycles' live PnL Sharpe (annualized)
//     rollingBtSharpe:    last-N cycles' backtest Sharpe (annualized)
//     compoundingLoopSharpe: rollingLiveSharpe - rollingBtSharpe
//     verdict: "compounding" | "flat" | "overfitting" | "unknown"
//   }

export interface CompoundingLoopResult {
  rollingLiveSharpe: number | null;
  rollingBtSharpe: number | null;
  compoundingLoopSharpe: number | null;
  verdict: MetaVerdict;
  notes: string;
  cyclesAnalyzed: number;
}

/**
 * Compute the Compounding Loop Sharpe over the last N cycles.
 *
 * @param windowCycles Number of cycles to include in the rolling window (default 10)
 */
export async function computeCompoundingLoopSharpe(
  windowCycles = 10
): Promise<CompoundingLoopResult> {
  const recentCycles = await db.qlCycleRun.findMany({
    where: { status: { in: ["success", "partial"] } },
    orderBy: { cycleNumber: "desc" },
    take: windowCycles,
  });

  if (recentCycles.length < 3) {
    return {
      rollingLiveSharpe: null,
      rollingBtSharpe: null,
      compoundingLoopSharpe: null,
      verdict: "unknown",
      notes: `Need at least 3 completed cycles; have ${recentCycles.length}`,
      cyclesAnalyzed: recentCycles.length,
    };
  }

  // Reverse to chronological order
  const cycles = recentCycles.reverse();

  // Extract per-cycle PnL deltas
  const livePnls: number[] = [];
  const btPnls: number[] = [];
  for (const c of cycles) {
    if (c.cumulativeLivePnl !== null && c.cumulativeLivePnl !== undefined) {
      livePnls.push(c.cumulativeLivePnl);
    }
    if (c.cumulativeBtPnl !== null && c.cumulativeBtPnl !== undefined) {
      btPnls.push(c.cumulativeBtPnl);
    }
  }

  // Compute per-cycle deltas (PnL improvement cycle-over-cycle)
  const liveDeltas: number[] = [];
  for (let i = 1; i < livePnls.length; i++) {
    liveDeltas.push(livePnls[i] - livePnls[i - 1]);
  }
  const btDeltas: number[] = [];
  for (let i = 1; i < btPnls.length; i++) {
    btDeltas.push(btPnls[i] - btPnls[i - 1]);
  }

  const rollingLiveSharpe = sharpeOfDeltas(liveDeltas);
  const rollingBtSharpe = sharpeOfDeltas(btDeltas);

  let compoundingLoopSharpe: number | null = null;
  if (rollingLiveSharpe !== null && rollingBtSharpe !== null) {
    compoundingLoopSharpe = rollingLiveSharpe - rollingBtSharpe;
  }

  // Verdict
  //
  // Caught in audit-Q1: previously required BOTH rollingLiveSharpe AND
  // rollingBtSharpe to be non-null before any verdict other than "unknown"
  // could fire. But cumulativeLivePnl is never written (twin-replay audit
  // is a separate effort), so rollingLiveSharpe was always null, so the
  // verdict was permanently stuck at "unknown" — the "watcher of the
  // watcher" was non-functional.
  //
  // Relaxation: when live is unavailable, fall back to bt-side-only verdicts.
  //  - rollingBtSharpe > 2.0 → "overfitting_suspected" (suspiciously high
  //    bt-side Sharpe with no live confirmation — too good to be true).
  //  - rollingBtSharpe > 0.5 → "flat" (bt-side positive but no live compounding).
  //  - else → "unknown" (insufficient signal either way).
  // When live IS available (future, when twin-replay audits populate it),
  // the original logic fires — live-vs-bt divergence drives "overfitting".
  let verdict: MetaVerdict = "unknown";
  let notes = "";
  if (rollingLiveSharpe !== null && rollingBtSharpe !== null) {
    if (rollingLiveSharpe > 0.5 && rollingBtSharpe > 0.5) {
      verdict = "compounding";
      notes = `Live Sharpe ${rollingLiveSharpe.toFixed(2)} tracks backtest ${rollingBtSharpe.toFixed(2)} — loop is compounding.`;
    } else if (rollingBtSharpe > 0.5 && rollingLiveSharpe < 0.2) {
      verdict = "overfitting";
      notes = `Backtest Sharpe ${rollingBtSharpe.toFixed(2)} rising while live Sharpe ${rollingLiveSharpe.toFixed(2)} flat — meta-overfitting suspected. Consider increasing epoch holdout strictness.`;
    } else {
      verdict = "flat";
      notes = `Live Sharpe ${rollingLiveSharpe.toFixed(2)} and backtest Sharpe ${rollingBtSharpe.toFixed(2)} both low — loop is not yet producing edge.`;
    }
  } else if (rollingBtSharpe !== null) {
    // bt-side-only fallback (when live PnL is unavailable).
    if (rollingBtSharpe > 2.0) {
      verdict = "overfitting";
      notes = `Backtest Sharpe ${rollingBtSharpe.toFixed(2)} is suspiciously high (no live confirmation available) — meta-overfitting suspected. Epoch holdout will engage for the next 5 cycles.`;
    } else if (rollingBtSharpe > 0.5) {
      verdict = "flat";
      notes = `Backtest Sharpe ${rollingBtSharpe.toFixed(2)} positive but no live confirmation available — loop is producing bt-side edge but live compounding is unverified.`;
    } else {
      verdict = "unknown";
      notes = `Backtest Sharpe ${rollingBtSharpe.toFixed(2)} low and no live data — insufficient signal to compute loop Sharpe.`;
    }
  } else {
    notes = "Insufficient bt-side data to compute loop Sharpe.";
  }

  return {
    rollingLiveSharpe,
    rollingBtSharpe,
    compoundingLoopSharpe,
    verdict,
    notes,
    cyclesAnalyzed: cycles.length,
  };
}

/**
 * Compute the Sharpe ratio of a series of per-cycle PnL deltas.
 *
 * Assumes each delta is one "period" — annualization factor is arbitrary
 * for cycle-level deltas; we use sqrt(52) as a placeholder (weekly cycles).
 *
 * Returns null if the series is too short or has zero variance.
 */
function sharpeOfDeltas(deltas: number[]): number | null {
  if (deltas.length < 2) return null;
  const n = deltas.length;
  const mean = deltas.reduce((s, v) => s + v, 0) / n;
  const variance = deltas.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1);
  const std = Math.sqrt(variance);
  if (std === 0) return null;
  // Annualization: sqrt(52) — assuming roughly weekly cycles
  return (mean / std) * Math.sqrt(52);
}

// ── Per-cycle meta-critic evaluation ────────────────────────────────────────

/**
 * Evaluate the meta-critic for a single cycle. Called by the orchestrator
 * at the end of each cycle.
 *
 * Writes a QlMetaCriticReport row and returns the verdict.
 */
export async function evaluateCycle(
  cycleNumber: number,
  observedSharpe: number | null,
  cumulativeTrials: number,
  observations: number,
  epochHoldoutActive: boolean,
  epochHoldoutCycles: number
): Promise<MetaCriticReport> {
  // 1. DSR
  let dsr: number | null = null;
  if (observedSharpe !== null) {
    dsr = deflatedSharpeRatio(observedSharpe, cumulativeTrials, observations);
  }

  // 2. Compounding Loop Sharpe
  const loop = await computeCompoundingLoopSharpe(10);

  // 3. Build the report
  const report: MetaCriticReport = {
    cycleNumber,
    deflatedSharpe: dsr,
    trialsCounted: cumulativeTrials,
    rollingLiveSharpe: loop.rollingLiveSharpe,
    rollingBtSharpe: loop.rollingBtSharpe,
    compoundingLoopSharpe: loop.compoundingLoopSharpe,
    verdict: loop.verdict,
    notes: loop.notes,
    epochHoldoutActive,
    epochHoldoutCycles,
  };

  // 4. Persist
  try {
    await db.qlMetaCriticReport.create({
      data: {
        cycleNumber,
        deflatedSharpe: dsr,
        trialsCounted: cumulativeTrials,
        rollingLiveSharpe: loop.rollingLiveSharpe,
        rollingBtSharpe: loop.rollingBtSharpe,
        compoundingLoopSharpe: loop.compoundingLoopSharpe,
        verdict: loop.verdict,
        notes: loop.notes,
        epochHoldoutActive,
        epochHoldoutCycles,
      },
    });
  } catch (e) {
    console.error("[quant-loop/meta-critic] persist failed:", e);
  }

  return report;
}

// ── Latest report ───────────────────────────────────────────────────────────

export async function getLatestReport(): Promise<MetaCriticReport | null> {
  const row = await db.qlMetaCriticReport.findFirst({
    orderBy: { createdAt: "desc" },
  });
  if (!row) return null;
  return {
    cycleNumber: row.cycleNumber,
    deflatedSharpe: row.deflatedSharpe,
    trialsCounted: row.trialsCounted,
    rollingLiveSharpe: row.rollingLiveSharpe,
    rollingBtSharpe: row.rollingBtSharpe,
    compoundingLoopSharpe: row.compoundingLoopSharpe,
    verdict: row.verdict as MetaVerdict,
    notes: row.notes,
    epochHoldoutActive: row.epochHoldoutActive,
    epochHoldoutCycles: row.epochHoldoutCycles,
  };
}
