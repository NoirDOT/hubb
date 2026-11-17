// ============================================================
// QuantForge – Cross-Asset Factor Mining
//
// For each (symbol × indicator) pair, compute the indicator's value
// on day T and the forward 1-day return on day T+1. Compute the
// Spearman rank correlation between the indicator and the forward
// return. Aggregate across all symbols: an indicator that
// consistently shows the same direction across multiple symbols
// (and reaches |tStat| > 2) is treated as a more reliable factor.
//
// Default indicators: rsi, macd, atr, bb_width, momentum, volume_ratio.
// Default symbols: EURUSD, GBPUSD, USDJPY, XAUUSD, SP500.
// ============================================================

import type { OHLCVBar } from '@/lib/backtest/types';
import { getSymbolData } from '@/lib/backtest/data';
import {
  rsi as rsiCalc,
  macd as macdCalc,
  atr as atrCalc,
  bollingerBands as bbCalc,
  isValid,
} from '@/lib/indicators';

// ── Public types ─────────────────────────────────────────────

export type FactorName =
  | 'rsi'
  | 'macd'
  | 'atr'
  | 'bb_width'
  | 'momentum'
  | 'volume_ratio';

export interface FactorSymbolStat {
  symbol: string;
  /** Spearman rank correlation between indicator and forward 1-day return. */
  correlation: number;
  /** t-statistic for the correlation (n-2 degrees of freedom). */
  tStat: number;
  /** Number of bars used. */
  nObs: number;
}

export interface FactorResult {
  name: FactorName;
  symbols: FactorSymbolStat[];
  /** Mean correlation across all symbols. */
  avgCorrelation: number;
  /** True iff |avg tStat| > 2 (roughly p < 0.05). */
  significant: boolean;
  /** Direction of the average correlation. */
  direction: 'positive' | 'negative' | 'neutral';
}

export interface FactorMiningResult {
  factors: FactorResult[];
  /** Names of factors that reached significance (in descending |avgCorrelation| order). */
  topFactors: FactorName[];
  summary: string;
  /** Number of symbols analyzed. */
  totalSymbols: number;
  /** Number of indicators analyzed. */
  totalIndicators: number;
}

// ── Math helpers ─────────────────────────────────────────────

function mean(arr: number[]): number {
  if (arr.length === 0) return 0;
  return arr.reduce((s, v) => s + v, 0) / arr.length;
}

function pearson(xs: number[], ys: number[]): number {
  const n = Math.min(xs.length, ys.length);
  if (n < 2) return 0;
  const mx = mean(xs.slice(0, n));
  const my = mean(ys.slice(0, n));
  let num = 0;
  let dx2 = 0;
  let dy2 = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    num += dx * dy;
    dx2 += dx * dx;
    dy2 += dy * dy;
  }
  const den = Math.sqrt(dx2 * dy2);
  return den === 0 ? 0 : num / den;
}

/** Spearman rank correlation between two equal-length arrays. */
function spearman(xs: number[], ys: number[]): { rho: number; n: number } {
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return { rho: 0, n };
  const xPairs = xs.slice(0, n).map((v, i) => ({ v, i }));
  const yPairs = ys.slice(0, n).map((v, i) => ({ v, i }));
  xPairs.sort((a, b) => a.v - b.v);
  yPairs.sort((a, b) => a.v - b.v);
  const xRank = new Array<number>(n);
  const yRank = new Array<number>(n);
  for (let r = 0; r < n; r++) {
    xRank[xPairs[r].i] = r + 1;
    yRank[yPairs[r].i] = r + 1;
  }
  // Pearson on the ranks = Spearman's rho.
  return { rho: pearson(xRank, yRank), n };
}

function tStatFromRho(rho: number, n: number): number {
  if (n <= 2) return 0;
  const denom = Math.sqrt(Math.max(1e-12, 1 - rho * rho));
  return (rho * Math.sqrt(n - 2)) / denom;
}

// ── Indicator series computation ─────────────────────────────

/**
 * Compute a single indicator series for a set of bars.
 *
 * Returns an array of length `bars.length` with NaN where the indicator
 * is not yet computable (insufficient lookback).
 */
function computeFactorSeries(bars: OHLCVBar[], name: FactorName): number[] {
  const closes = bars.map((b) => b.close);
  const n = bars.length;
  const out = new Array<number>(n).fill(NaN);
  switch (name) {
    case 'rsi': {
      const rsiArr = rsiCalc(closes, 14);
      for (let i = 0; i < n; i++) out[i] = rsiArr[i];
      break;
    }
    case 'macd': {
      const m = macdCalc(closes, 12, 26, 9);
      for (let i = 0; i < n; i++) {
        if (isValid(m.histogram[i])) out[i] = m.histogram[i];
      }
      break;
    }
    case 'atr': {
      const a = atrCalc(bars, 14);
      for (let i = 0; i < n; i++) {
        if (isValid(a[i]) && closes[i] > 0) {
          // Normalize by price so ATR is comparable across assets.
          out[i] = a[i] / closes[i];
        }
      }
      break;
    }
    case 'bb_width': {
      const bb = bbCalc(closes, 20, 2);
      for (let i = 0; i < n; i++) {
        if (
          isValid(bb.upper[i]) &&
          isValid(bb.lower[i]) &&
          isValid(bb.middle[i]) &&
          bb.middle[i] !== 0
        ) {
          out[i] = (bb.upper[i] - bb.lower[i]) / bb.middle[i];
        }
      }
      break;
    }
    case 'momentum': {
      // 10-bar rate of change (%) — a simple momentum proxy.
      for (let i = 10; i < n; i++) {
        if (closes[i - 10] > 0) {
          out[i] = ((closes[i] - closes[i - 10]) / closes[i - 10]) * 100;
        }
      }
      break;
    }
    case 'volume_ratio': {
      // Current volume / 20-bar SMA(volume).
      const vols = bars.map((b) => b.volume);
      const period = 20;
      const smaVols = new Array<number>(n).fill(NaN);
      let sum = 0;
      for (let i = 0; i < n; i++) {
        sum += vols[i];
        if (i >= period) sum -= vols[i - period];
        if (i >= period - 1) smaVols[i] = sum / period;
      }
      for (let i = 0; i < n; i++) {
        if (isValid(smaVols[i]) && smaVols[i] > 0) {
          out[i] = vols[i] / smaVols[i];
        }
      }
      break;
    }
    default: {
      // exhaustive switch — no default behaviour needed
    }
  }
  return out;
}

// ── Main entry point ─────────────────────────────────────────

/**
 * Mine cross-asset factor signals.
 *
 * For each symbol × indicator pair, compute the indicator's value on each
 * bar and the forward 1-bar return on the NEXT bar. Compute the Spearman
 * rank correlation between the indicator and the forward return, plus a
 * t-statistic. Aggregate across symbols: factors that consistently show the
 * same direction (and reach |tStat| > 2) are flagged as significant.
 */
export function mineFactors(
  symbols: string[],
  indicators: FactorName[],
  lookbackDays: number = 200,
): FactorMiningResult {
  const factors: FactorResult[] = [];
  const lookback = Math.max(60, lookbackDays);

  for (const indicator of indicators) {
    const symbolStats: FactorSymbolStat[] = [];
    for (const symbol of symbols) {
      try {
        const bars = getSymbolData(symbol, lookback + 30, '1d').slice(
          -(lookback + 1),
        );
        if (bars.length < 30) continue;
        const factor = computeFactorSeries(bars, indicator);
        // Forward 1-bar returns.
        const closes = bars.map((b) => b.close);
        const forward = new Array<number>(bars.length).fill(NaN);
        for (let i = 0; i < bars.length - 1; i++) {
          if (closes[i] > 0) {
            forward[i] = (closes[i + 1] - closes[i]) / closes[i];
          }
        }
        // Pair up valid values.
        const xs: number[] = [];
        const ys: number[] = [];
        for (let i = 0; i < bars.length; i++) {
          if (isValid(factor[i]) && isValid(forward[i])) {
            xs.push(factor[i]);
            ys.push(forward[i]);
          }
        }
        const { rho, n } = spearman(xs, ys);
        const t = tStatFromRho(rho, n);
        symbolStats.push({
          symbol,
          correlation: rho,
          tStat: t,
          nObs: n,
        });
      } catch {
        // Skip symbols whose data fetch / indicator computation failed.
      }
    }
    if (symbolStats.length === 0) continue;
    const avg = symbolStats.reduce((s, x) => s + x.correlation, 0) / symbolStats.length;
    const avgTStat =
      symbolStats.reduce((s, x) => s + x.tStat, 0) / symbolStats.length;
    const significant = Math.abs(avgTStat) > 2;
    factors.push({
      name: indicator,
      symbols: symbolStats,
      avgCorrelation: avg,
      significant,
      direction:
        avg > 0.01 ? 'positive' : avg < -0.01 ? 'negative' : 'neutral',
    });
  }

  // Sort by |avgCorrelation| descending.
  factors.sort((a, b) => Math.abs(b.avgCorrelation) - Math.abs(a.avgCorrelation));
  const topFactors: FactorName[] = factors
    .filter((f) => f.significant)
    .map((f) => f.name);

  // Build summary.
  const sigCount = factors.filter((f) => f.significant).length;
  const summaryParts: string[] = [];
  summaryParts.push(
    `Analyzed ${indicators.length} indicators across ${symbols.length} symbols.`,
  );
  summaryParts.push(`${sigCount} factor(s) reached |t|>2.`);
  if (topFactors.length > 0) {
    summaryParts.push(`Top factors: ${topFactors.join(', ')}.`);
  } else {
    summaryParts.push('No factors reached significance.');
  }

  return {
    factors,
    topFactors,
    summary: summaryParts.join(' '),
    totalSymbols: symbols.length,
    totalIndicators: indicators.length,
  };
}
