// ════════════════════════════════════════════════════════════════════════
// regime-conditioned.ts — Regime-Conditioned Data Mining
// ════════════════════════════════════════════════════════════════════════
//
// Slices a backtest's trades by the market regime that was active at each
// trade's entry time, then computes per-regime performance metrics:
//
//   • trade count
//   • win rate             = wins / total
//   • profit factor        = sum(wins) / |sum(losses)|
//   • avg R                = mean(netPnl / assumedRisk)
//   • total P&L            = sum(netPnl)
//   • Sharpe               = mean(R) / std(R) (per-trade; annualized by √N
//                            for the headline number to allow comparison
//                            across regimes with different trade counts)
//
// R-multiple heuristic: since the Trade type doesn't carry per-trade risk,
// we derive an "assumed risk" = average |loss| across ALL trades in the
// backtest (1R = the typical losing trade). Winning trades are positive
// R, losing trades are negative R. If there are no losing trades, R falls
// back to netPnl / 100 (a $100 notional risk baseline) so the relative
// ranking still works.
//
// Status classification per regime:
//   • profitable  — profit factor >= 1.5 AND win rate >= 0.45
//   • marginal    — profit factor between 1.0 and 1.5, OR
//                   profit factor >= 1.5 but win rate < 0.45
//   • unprofitable — profit factor < 1.0
//
// Recommendation: a natural-language sentence that compares the best and
// worst regimes and suggests a regime filter for live deployment.
// ════════════════════════════════════════════════════════════════════════

import type { Trade, RegimePeriod } from '@/lib/backtest/types';

// ─── Public types ──────────────────────────────────────────────────────────

export type RegimeStatus = 'profitable' | 'marginal' | 'unprofitable';

export interface RegimeStat {
  name: string;
  trades: number;
  winRate: number;
  profitFactor: number;
  avgR: number;
  pnl: number;
  sharpe: number;
  status: RegimeStatus;
}

export interface RegimeSliceResult {
  regimes: RegimeStat[];
  summary: string;
  recommendation: string;
  /** Total trades passed in. */
  totalTrades: number;
  /** Trades that couldn't be assigned to any regime period. */
  unclassifiedTrades: number;
  /** Number of distinct regimes observed. */
  regimeCount: number;
}

// ─── Constants ──────────────────────────────────────────────────────────────

const PROFITABLE_PF = 1.5;
const PROFITABLE_WIN_RATE = 0.45;
const MARGINAL_PF = 1.0;
const FALLBACK_ASSUMED_RISK = 100; // $100 per trade if no losses exist

// ─── Helpers ───────────────────────────────────────────────────────────────

function parseTs(s: string | undefined | null): number | null {
  if (!s) return null;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : t;
}

function std(values: number[]): number {
  if (values.length < 2) return 0;
  const m = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((s, v) => s + (v - m) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance);
}

function classifyStatus(pf: number, winRate: number): RegimeStatus {
  if (pf < MARGINAL_PF) return 'unprofitable';
  if (pf >= PROFITABLE_PF && winRate >= PROFITABLE_WIN_RATE) return 'profitable';
  return 'marginal';
}

/**
 * Find the regime that was active at the given timestamp.
 *
 * Regime periods may overlap (rare); when they do, we pick the one with
 * the highest `confidence` field. If a trade falls in no regime's window,
 * returns null (the trade is "unclassified").
 */
function findRegimeAt(
  ts: number,
  regimes: RegimePeriod[],
): RegimePeriod | null {
  let best: RegimePeriod | null = null;
  let bestConfidence = -Infinity;
  for (const r of regimes) {
    const start = parseTs(r.startDate);
    const end = parseTs(r.endDate);
    if (start == null || end == null) continue;
    // Inclusive start, exclusive end — matches typical half-open interval
    // convention for adjacent periods.
    if (ts < start || ts >= end) continue;
    const c = typeof r.confidence === 'number' ? r.confidence : 0;
    if (c > bestConfidence) {
      best = r;
      bestConfidence = c;
    }
  }
  return best;
}

/**
 * Compute the per-regime stats for one slice of trades.
 *
 * @param name      Regime name (from RegimePeriod.regime).
 * @param trades    Trades that entered during this regime.
 * @param assumedRisk  1R baseline (from the full backtest's avg loss).
 */
function computeRegimeStat(
  name: string,
  trades: Trade[],
  assumedRisk: number,
): RegimeStat {
  const n = trades.length;
  if (n === 0) {
    return {
      name,
      trades: 0,
      winRate: 0,
      profitFactor: 0,
      avgR: 0,
      pnl: 0,
      sharpe: 0,
      status: 'unprofitable',
    };
  }

  const wins = trades.filter((t) => t.netPnl > 0);
  const losses = trades.filter((t) => t.netPnl < 0);
  const grossWin = wins.reduce((s, t) => s + t.netPnl, 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.netPnl, 0));
  const totalPnl = trades.reduce((s, t) => s + t.netPnl, 0);

  const winRate = n > 0 ? wins.length / n : 0;
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? Infinity : 0;

  const rValues = trades.map((t) => {
    const r = assumedRisk > 0 ? t.netPnl / assumedRisk : 0;
    return Number.isFinite(r) ? r : 0;
  });
  const avgR = rValues.reduce((a, b) => a + b, 0) / rValues.length;

  const sigma = std(rValues);
  // Per-trade Sharpe = mean(R) / std(R); "annualized" headline number
  // is multiplied by sqrt(N) to compensate for regimes with different
  // trade counts (this matches the convention used in most quant papers
  // where Sharpe scales with the square root of the number of observations).
  const sharpe = sigma > 0 ? (avgR / sigma) * Math.sqrt(n) : avgR > 0 ? Infinity : 0;

  const status = classifyStatus(profitFactor, winRate);

  // Round for stable output.
  return {
    name,
    trades: n,
    winRate: Math.round(winRate * 10000) / 10000,
    profitFactor: Number.isFinite(profitFactor)
      ? Math.round(profitFactor * 100) / 100
      : profitFactor, // keep Infinity as-is
    avgR: Math.round(avgR * 1000) / 1000,
    pnl: Math.round(totalPnl * 100) / 100,
    sharpe: Number.isFinite(sharpe) ? Math.round(sharpe * 100) / 100 : sharpe,
    status,
  };
}

function fmtPf(pf: number): string {
  if (!Number.isFinite(pf)) return '∞';
  return pf.toFixed(2);
}

function fmtPct(p: number): string {
  return `${(p * 100).toFixed(1)}%`;
}

// ─── Public API ────────────────────────────────────────────────────────────

/**
 * Slice a backtest's trades by regime and compute per-regime performance.
 *
 * @param trades        The full list of trades (any backtest).
 * @param regimeHistory The regime periods to slice by (any source).
 */
export function sliceBacktestByRegime(
  trades: Trade[],
  regimeHistory: RegimePeriod[],
): RegimeSliceResult {
  const safeTrades = Array.isArray(trades) ? trades : [];
  const safeRegimes = Array.isArray(regimeHistory) ? regimeHistory : [];

  // 1. Compute the global assumed risk (avg |loss|) once.
  const losses = safeTrades.filter((t) => t.netPnl < 0);
  const avgLoss =
    losses.length > 0
      ? losses.reduce((s, t) => s + Math.abs(t.netPnl), 0) / losses.length
      : FALLBACK_ASSUMED_RISK;
  const assumedRisk = avgLoss > 0 ? avgLoss : FALLBACK_ASSUMED_RISK;

  // 2. Bucket each trade by its entry-time regime.
  const buckets = new Map<string, Trade[]>();
  let unclassified = 0;
  for (const t of safeTrades) {
    const ts = parseTs(t.entryDate);
    if (ts == null) {
      unclassified++;
      continue;
    }
    const r = findRegimeAt(ts, safeRegimes);
    if (!r) {
      unclassified++;
      continue;
    }
    const key = String(r.regime ?? 'unknown');
    const arr = buckets.get(key) ?? [];
    arr.push(t);
    buckets.set(key, arr);
  }

  // 3. Always include regimes from `regimeHistory` that had no trades
  //    (so the dashboard can render the full picture, not just the
  //    regimes the strategy actually traded in).
  const allRegimeNames = new Set<string>();
  for (const r of safeRegimes) allRegimeNames.add(String(r.regime ?? 'unknown'));
  for (const k of buckets.keys()) allRegimeNames.add(k);

  const stats: RegimeStat[] = [];
  for (const name of allRegimeNames) {
    const bucketTrades = buckets.get(name) ?? [];
    stats.push(computeRegimeStat(name, bucketTrades, assumedRisk));
  }

  // Sort: profitable first, then marginal, then unprofitable. Within a
  // tier, sort by P&L descending so the best/worst are obvious.
  const tierOrder: Record<RegimeStatus, number> = {
    profitable: 0,
    marginal: 1,
    unprofitable: 2,
  };
  stats.sort((a, b) => {
    if (tierOrder[a.status] !== tierOrder[b.status])
      return tierOrder[a.status] - tierOrder[b.status];
    return b.pnl - a.pnl;
  });

  // 4. Summary.
  const totalTrades = safeTrades.length;
  const profitableCount = stats.filter((s) => s.status === 'profitable').length;
  const marginalCount = stats.filter((s) => s.status === 'marginal').length;
  const unprofitableCount = stats.filter((s) => s.status === 'unprofitable').length;
  const summary =
    `Sliced ${totalTrades} trades across ${stats.length} regime(s). ` +
    `${profitableCount} profitable, ${marginalCount} marginal, ${unprofitableCount} unprofitable. ` +
    `${unclassified} trade(s) could not be matched to a regime period.`;

  // 5. Recommendation: compare best vs worst regime.
  const sortedByPf = [...stats].filter((s) => s.trades > 0 && Number.isFinite(s.profitFactor))
    .sort((a, b) => b.profitFactor - a.profitFactor);
  const best = sortedByPf[0];
  const worst = sortedByPf[sortedByPf.length - 1];

  let recommendation: string;
  if (!best || !worst) {
    recommendation =
      'Insufficient regime-classified trades to issue a recommendation. ' +
      'Run more trades or expand the regime history coverage.';
  } else if (best.name === worst.name) {
    // Only one regime had trades — recommendation is about that one.
    if (best.status === 'profitable') {
      recommendation =
        `Strategy is profitable in ${best.name} (PF ${fmtPf(best.profitFactor)}, ` +
        `win rate ${fmtPct(best.winRate)}). Continue monitoring across more regimes before deploying live.`;
    } else if (best.status === 'marginal') {
      recommendation =
        `Strategy is marginal in ${best.name} (PF ${fmtPf(best.profitFactor)}). ` +
        `Refine entry filters or seek additional regime coverage before deploying.`;
    } else {
      recommendation =
        `Strategy loses in ${best.name} (PF ${fmtPf(best.profitFactor)}). ` +
        `Disable in this regime or rework the strategy logic.`;
    }
  } else if (best.status === 'profitable' && worst.status === 'unprofitable') {
    recommendation =
      `Strategy is profitable in ${best.name} (PF ${fmtPf(best.profitFactor)}) ` +
      `but loses in ${worst.name} (PF ${fmtPf(worst.profitFactor)}). ` +
      `Disable during ${worst.name} regimes.`;
  } else if (best.status === 'profitable' && worst.status === 'marginal') {
    recommendation =
      `Strategy works in ${best.name} (PF ${fmtPf(best.profitFactor)}) but is marginal ` +
      `in ${worst.name} (PF ${fmtPf(worst.profitFactor)}). Reduce position sizing in ${worst.name}.`;
  } else if (best.status === 'marginal' && worst.status === 'unprofitable') {
    recommendation =
      `Strategy is marginal in ${best.name} (PF ${fmtPf(best.profitFactor)}) and unprofitable ` +
      `in ${worst.name} (PF ${fmtPf(worst.profitFactor)}). Disable in ${worst.name}; ` +
      `paper-trade in ${best.name} before live deployment.`;
  } else if (best.status === 'unprofitable') {
    recommendation =
      `Strategy is unprofitable across all observed regimes (best: ${best.name} ` +
      `PF ${fmtPf(best.profitFactor)}). Do not deploy live; return to research.`;
  } else {
    recommendation =
      `Strategy is ${best.status} in ${best.name} (PF ${fmtPf(best.profitFactor)}) ` +
      `and ${worst.status} in ${worst.name} (PF ${fmtPf(worst.profitFactor)}). ` +
      `Favor ${best.name} and apply caution in ${worst.name}.`;
  }

  return {
    regimes: stats,
    summary,
    recommendation,
    totalTrades,
    unclassifiedTrades: unclassified,
    regimeCount: stats.length,
  };
}
