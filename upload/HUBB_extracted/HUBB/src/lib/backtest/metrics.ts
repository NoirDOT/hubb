// ============================================================
// QuantForge – Backtest Metrics Calculator
// Comprehensive performance, risk, and trade statistics
// ============================================================

import type { BacktestMetrics, EquityPoint, OHLCVBar, Trade } from './types';

// ── Constants ──
const RISK_FREE_RATE = 0.045; // 4.5% annual risk-free rate
const TRADING_DAYS_PER_YEAR = 252;

// ── Helper Functions ──

/** Format a number as a percentage string (e.g. 12.34%) */
export function fmtPct(value: number, decimals = 2): string {
  return `${(value * 100).toFixed(decimals)}%`;
}

/** Format a number as USD string (e.g. $12,345.67) */
export function fmtUSD(value: number, decimals = 2): string {
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  return `${sign}$${abs.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

/** Format a ratio with given decimal places (e.g. 1.52) */
export function fmtRatio(value: number, decimals = 2): string {
  return value.toFixed(decimals);
}

// ── Internal Utilities ──

function annualize(returnPct: number, periods: number): number {
  if (periods <= 0) return 0;
  const years = periods / TRADING_DAYS_PER_YEAR;
  if (years <= 0) return 0;
  return Math.pow(1 + returnPct, 1 / years) - 1;
}

function maxConsecutive(arr: boolean[]): number {
  let max = 0;
  let current = 0;
  for (const val of arr) {
    if (val) {
      current++;
      max = Math.max(max, current);
    } else {
      current = 0;
    }
  }
  return max;
}

// ── Main Metrics Function ──

export function calculateMetrics(
  trades: Trade[],
  equityCurve: EquityPoint[],
  initialCapital: number,
  bars: OHLCVBar[],
): BacktestMetrics {
  const totalBars = bars.length;
  const finalEquity = equityCurve[equityCurve.length - 1]?.equity ?? initialCapital;

  // ── Return Metrics ──

  const totalReturn = initialCapital > 0
    ? (finalEquity - initialCapital) / initialCapital
    : 0;

  const annualizedReturn = annualize(totalReturn, totalBars);

  const firstBar = bars[0];
  const lastBar = bars[bars.length - 1];
  const buyAndHoldReturn = firstBar && firstBar.open > 0
    ? (lastBar.close - firstBar.open) / firstBar.open
    : 0;

  const alpha = annualizedReturn - annualize(buyAndHoldReturn, totalBars);

  // ── Drawdown Metrics ──

  let maxDrawdown = 0;
  let maxDrawdownDuration = 0;
  let currentDrawdownStart = -1;

  for (let i = 0; i < equityCurve.length; i++) {
    const dd = equityCurve[i].drawdownPct;
    if (dd > maxDrawdown) {
      maxDrawdown = dd;
    }

    if (equityCurve[i].drawdownPct > 0) {
      if (currentDrawdownStart === -1) {
        currentDrawdownStart = i;
      }
      const duration = i - currentDrawdownStart + 1;
      maxDrawdownDuration = Math.max(maxDrawdownDuration, duration);
    } else {
      currentDrawdownStart = -1;
    }
  }

  // ── Volatility Metrics ──

  const dailyReturns: number[] = [];
  for (let i = 1; i < equityCurve.length; i++) {
    const prev = equityCurve[i - 1].equity;
    if (prev > 0) {
      dailyReturns.push((equityCurve[i].equity - prev) / prev);
    } else {
      dailyReturns.push(0);
    }
  }

  const avgDailyReturn = dailyReturns.length > 0
    ? dailyReturns.reduce((s, r) => s + r, 0) / dailyReturns.length
    : 0;

  const dailyVariance = dailyReturns.length > 1
    ? dailyReturns.reduce((s, r) => s + Math.pow(r - avgDailyReturn, 2), 0) / (dailyReturns.length - 1)
    : 0;

  const annualizedVolatility = Math.sqrt(dailyVariance) * Math.sqrt(TRADING_DAYS_PER_YEAR);

  const negativeReturns = dailyReturns.filter((r) => r < 0);
  const downsideVariance = negativeReturns.length > 1
    ? negativeReturns.reduce((s, r) => s + r * r, 0) / negativeReturns.length
    : dailyVariance;
  const downsideDeviation = Math.sqrt(downsideVariance) * Math.sqrt(TRADING_DAYS_PER_YEAR);

  // ── Risk-Adjusted Ratios ──

  const sharpeRatio = annualizedVolatility > 0
    ? (annualizedReturn - RISK_FREE_RATE) / annualizedVolatility
    : 0;

  const sortinoRatio = downsideDeviation > 0
    ? (annualizedReturn - RISK_FREE_RATE) / downsideDeviation
    : 0;

  const calmarRatio = maxDrawdown > 0
    ? annualizedReturn / maxDrawdown
    : 0;

  // ── Trade Statistics ──

  const totalTrades = trades.length;
  const longTrades = trades.filter((t) => t.direction === 'long').length;
  const shortTrades = trades.filter((t) => t.direction === 'short').length;

  const winningTrades = trades.filter((t) => t.netPnl > 0);
  const losingTrades = trades.filter((t) => t.netPnl <= 0);

  const winRate = totalTrades > 0 ? winningTrades.length / totalTrades : 0;

  const longWinners = trades.filter((t) => t.direction === 'long' && t.netPnl > 0).length;
  const shortWinners = trades.filter((t) => t.direction === 'short' && t.netPnl > 0).length;

  const longWinRate = longTrades > 0 ? longWinners / longTrades : 0;
  const shortWinRate = shortTrades > 0 ? shortWinners / shortTrades : 0;

  // ── Profit / Loss Metrics ──

  const grossProfit = winningTrades.reduce((s, t) => s + t.netPnl, 0);
  const grossLoss = Math.abs(losingTrades.reduce((s, t) => s + t.netPnl, 0));

  const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? Infinity : 0;

  const avgTrade = totalTrades > 0
    ? trades.reduce((s, t) => s + t.netPnl, 0) / totalTrades
    : 0;

  const avgWin = winningTrades.length > 0
    ? grossProfit / winningTrades.length
    : 0;

  const avgLoss = losingTrades.length > 0
    ? grossLoss / losingTrades.length
    : 0;

  // ── Streak Metrics ──

  const winBooleans = trades.map((t) => t.netPnl > 0);
  const maxConsecutiveWins = maxConsecutive(winBooleans);
  const maxConsecutiveLosses = maxConsecutive(winBooleans.map((w) => !w));

  // ── Holding Period ──

  const avgHoldingBars = totalTrades > 0
    ? trades.reduce((s, t) => s + t.holdingBars, 0) / totalTrades
    : 0;

  // ── Win/Loss Ratio ──

  const winLossRatio = avgLoss > 0 ? avgWin / avgLoss : avgWin > 0 ? Infinity : 0;

  // ── Cost Metrics ──

  const totalCommission = trades.reduce((s, t) => s + t.commission, 0);
  const totalSlippage = trades.reduce((s, t) => s + t.slippageCost, 0);

  // ── Expectancy ──

  const expectancy = winRate * avgWin - (1 - winRate) * avgLoss;

  // ── Recovery Factor ──

  const maxDrawdownDollars = equityCurve.reduce((max, pt) => Math.max(max, pt.drawdown), 0);
  const netProfit = finalEquity - initialCapital;
  const recoveryFactor = maxDrawdownDollars > 0 ? netProfit / maxDrawdownDollars : 0;

  // ── Assemble ──

  return {
    totalReturn,
    annualizedReturn,
    buyAndHoldReturn,
    alpha,
    maxDrawdown,
    maxDrawdownDuration,
    annualizedVolatility,
    downsideDeviation,
    sharpeRatio,
    sortinoRatio,
    calmarRatio,
    totalTrades,
    longTrades,
    shortTrades,
    winRate,
    longWinRate,
    shortWinRate,
    profitFactor,
    avgTrade,
    avgWin,
    avgLoss,
    maxConsecutiveWins,
    maxConsecutiveLosses,
    avgHoldingBars,
    winLossRatio,
    totalCommission,
    totalSlippage,
    expectancy,
    recoveryFactor,
  };
}
