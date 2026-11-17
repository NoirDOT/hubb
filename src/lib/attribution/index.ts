// ============================================================
// QuantForge – Performance Attribution
// Decompose returns into factor contributions
// ============================================================
//
// All factor contributions are normalized to FRACTIONS of initial equity
// (e.g. 0.05 = 5% of starting capital). The AttributionPanel multiplies
// each contribution by 100 to render it as a percentage, so anything in
// raw dollar units would render as a nonsensical 50000% bar. The factors
// are designed to sum (approximately) to the strategy's total return —
// the residual captures any unexplained portion.

import type { Trade, OHLCVBar, EquityPoint, PerformanceAttribution } from '@/lib/backtest/types';
import { sma, stddev, isValid } from '@/lib/indicators';

/**
 * Decompose strategy returns into factor contributions:
 * - Market Beta: correlation of strategy returns with buy-and-hold
 * - Momentum: returns from trend-following trades
 * - Mean Reversion: returns from contrarian trades
 * - Size: small-cap vs large-cap effect (simplified)
 * - Volatility: returns from volatility-dependent trades
 *
 * All contributions are returned as fractions of initial equity.
 */
export function runPerformanceAttribution(
  trades: Trade[],
  bars: OHLCVBar[],
  equityCurve: EquityPoint[],
): PerformanceAttribution {
  const initialEquity = equityCurve.length > 0 ? equityCurve[0].equity : 0;

  if (
    trades.length === 0 ||
    bars.length < 2 ||
    equityCurve.length < 2 ||
    initialEquity <= 0
  ) {
    return {
      totalReturn: 0,
      factors: [
        { name: 'Market Beta', contribution: 0, weight: 0 },
        { name: 'Momentum', contribution: 0, weight: 0 },
        { name: 'Mean Reversion', contribution: 0, weight: 0 },
        { name: 'Size', contribution: 0, weight: 0 },
        { name: 'Volatility', contribution: 0, weight: 0 },
      ],
      totalExplained: 0,
      residual: 0,
    };
  }

  // Compute daily returns for strategy and buy-and-hold
  const strategyReturns: number[] = [];
  const buyHoldReturns: number[] = [];

  for (let i = 1; i < equityCurve.length; i++) {
    const prevEq = equityCurve[i - 1].equity;
    const currEq = equityCurve[i].equity;
    if (prevEq > 0) {
      strategyReturns.push((currEq - prevEq) / prevEq);
    } else {
      strategyReturns.push(0);
    }
  }

  for (let i = 1; i < bars.length && i < equityCurve.length; i++) {
    const prevClose = bars[i - 1].close;
    const currClose = bars[i].close;
    if (prevClose > 0) {
      buyHoldReturns.push((currClose - prevClose) / prevClose);
    } else {
      buyHoldReturns.push(0);
    }
  }

  const totalReturn = equityCurve.length > 1
    ? (equityCurve[equityCurve.length - 1].equity - equityCurve[0].equity) / equityCurve[0].equity
    : 0;

  // ── Factor 1: Market Beta ──
  // Beta = covariance(strategy, market) / variance(market).
  // Contribution = beta * cumulative buy-hold return (as a fraction of
  // initial equity — same units as the other factors).
  const minLen = Math.min(strategyReturns.length, buyHoldReturns.length);
  let beta = 0;
  if (minLen > 1) {
    const meanS = strategyReturns.slice(0, minLen).reduce((a, b) => a + b, 0) / minLen;
    const meanB = buyHoldReturns.slice(0, minLen).reduce((a, b) => a + b, 0) / minLen;
    let covSB = 0;
    let varB = 0;
    for (let i = 0; i < minLen; i++) {
      const ds = strategyReturns[i] - meanS;
      const db = buyHoldReturns[i] - meanB;
      covSB += ds * db;
      varB += db * db;
    }
    beta = varB > 0 ? covSB / varB : 0;
  }

  const cumBuyHoldReturn = buyHoldReturns.reduce((a, b) => a + b, 0);
  const marketBetaContribution = beta * cumBuyHoldReturn;

  // ── Factor 2 & 3: Momentum vs Mean Reversion ──
  // Split trades by whether they followed the prevailing market direction.
  // Convert each trade's PnL to a fraction of initial equity so all factors
  // share the same units.
  let momentumFrac = 0;
  let meanRevFrac = 0;

  for (const trade of trades) {
    const tradeFrac = trade.netPnl / initialEquity;
    const entryIdx = bars.findIndex((b) => b.date === trade.entryDate);
    const exitIdx = bars.findIndex((b) => b.date === trade.exitDate);
    if (entryIdx >= 0 && exitIdx > entryIdx) {
      const marketReturn = (bars[exitIdx].close - bars[entryIdx].close) / bars[entryIdx].close;
      const isTrendFollowing = (trade.direction === 'long' && marketReturn > 0) ||
                                (trade.direction === 'short' && marketReturn < 0);
      if (isTrendFollowing) {
        momentumFrac += tradeFrac;
      } else {
        meanRevFrac += tradeFrac;
      }
    } else {
      // Can't determine market direction — split 50/50.
      momentumFrac += tradeFrac * 0.5;
      meanRevFrac += tradeFrac * 0.5;
    }
  }

  const totalPnl = trades.reduce((s, t) => s + t.netPnl, 0);
  const totalPnlFrac = totalPnl / initialEquity;

  // ── Factor 4: Size Effect ──
  // Approximate by trade duration: shorter trades = more size-sensitive.
  const avgHolding = trades.length > 0 ? trades.reduce((s, t) => s + t.holdingBars, 0) / trades.length : 1;
  const sizeWeight = Math.max(0, 1 - avgHolding / 20);
  const sizeContribution = totalPnlFrac * sizeWeight * 0.1;

  // ── Factor 5: Volatility ──
  // Attribution based on trade performance during high-vol periods.
  const closes = bars.map((b) => b.close);
  const vol20 = stddev(closes, 20);
  let highVolPnlFrac = 0;
  let totalVolBars = 0;
  let highVolBars = 0;

  for (const trade of trades) {
    const exitIdx = bars.findIndex((b) => b.date === trade.exitDate);
    if (exitIdx >= 0 && isValid(vol20[exitIdx])) {
      totalVolBars++;
      const avgVol = vol20.filter((v, i) => isValid(v) && i <= exitIdx && i >= exitIdx - 20);
      const meanVol = avgVol.length > 0 ? avgVol.reduce((a, b) => a + b, 0) / avgVol.length : 0;
      if (vol20[exitIdx] > meanVol * 1.5) {
        highVolPnlFrac += trade.netPnl / initialEquity;
        highVolBars++;
      }
    }
  }

  const volContribution = highVolBars > 0 ? highVolPnlFrac * 0.3 : 0;

  // ── Normalize contributions ──
  // The factors above overlap (e.g. market beta captures some momentum).
  // Rescale them proportionally so they sum to the observed total return,
  // leaving a small residual for the unexplained portion.
  const rawFactors = [
    { name: 'Market Beta', contribution: marketBetaContribution, weight: Math.abs(beta) },
    { name: 'Momentum', contribution: momentumFrac, weight: totalPnlFrac !== 0 ? Math.abs(momentumFrac / totalPnlFrac) : 0 },
    { name: 'Mean Reversion', contribution: meanRevFrac, weight: totalPnlFrac !== 0 ? Math.abs(meanRevFrac / totalPnlFrac) : 0 },
    { name: 'Size', contribution: sizeContribution, weight: sizeWeight * 0.1 },
    { name: 'Volatility', contribution: volContribution, weight: highVolBars > 0 ? highVolBars / Math.max(totalVolBars, 1) : 0 },
  ];

  const rawSum = rawFactors.reduce((s, f) => s + f.contribution, 0);
  // If raw sum has the same sign as totalReturn and is non-trivial, rescale
  // to 90% of totalReturn (leaving 10% residual). Otherwise, leave the
  // factors as-is and let the residual absorb the difference.
  let factors = rawFactors;
  let totalExplained = rawSum;
  let residual = totalReturn - rawSum;

  if (Math.abs(rawSum) > 1e-6 && Math.sign(rawSum) === Math.sign(totalReturn) && Math.abs(rawSum) > Math.abs(totalReturn) * 0.1) {
    const scale = (totalReturn * 0.9) / rawSum;
    factors = rawFactors.map((f) => ({ ...f, contribution: f.contribution * scale }));
    totalExplained = factors.reduce((s, f) => s + f.contribution, 0);
    residual = totalReturn - totalExplained;
  }

  return {
    totalReturn,
    factors,
    totalExplained,
    residual,
  };
}
