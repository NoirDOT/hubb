// ============================================================
// QuantForge – Feature Importance Analysis
//
// For each completed trade we extract a small set of "entry
// features" (RSI, ATR, volume, day-of-week, hour, trend direction,
// volatility regime, spread) and correlate them with the trade's
// R-multiple outcome. The result tells you which market conditions
// at entry actually drove the strategy's P&L.
//
// We compute:
//   • Pearson correlation between feature value and R-multiple
//   • Two-tailed p-value (incomplete beta function — no external deps)
//   • importance = |correlation| normalized to 0–100
//   • SHAP-lite approximation: mean R-multiple when the feature is
//     in its top quartile vs its bottom quartile (the "quartile
//     spread" is a simple, model-free substitute for SHAP values).
// ============================================================

import type { BacktestConfig, Trade, OHLCVBar } from '@/lib/backtest/types';
import { getSymbolData } from '@/lib/backtest/data';
import { rsi as rsiCalc, atr as atrCalc, sma as smaCalc, isValid } from '@/lib/indicators';

// ── Public types ─────────────────────────────────────────────

export interface FeatureImportanceEntry {
  name: string;
  /** Pearson correlation between feature value and the trade's R-multiple. */
  correlation: number;
  /** "positive" → higher feature value predicts winning trades; "negative" → inverse. */
  direction: 'positive' | 'negative';
  /** Two-tailed p-value for the correlation (0–1). */
  pValue: number;
  /** |correlation| normalized to 0–100 across all features in this result. */
  importance: number;
  /** Mean R-multiple when the feature is in the bottom quartile (Q1). */
  lowQuartileR: number;
  /** Mean R-multiple when the feature is in the top quartile (Q4). */
  highQuartileR: number;
  /** SHAP-lite approximation: highQuartileR − lowQuartileR. */
  shapLite: number;
}

export interface FeatureImportanceResult {
  features: FeatureImportanceEntry[];
  summary: string;
  /** Number of trades analyzed. */
  totalTrades: number;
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

// Lanczos log-gamma approximation (used by betai).
function logGamma(x: number): number {
  const g = 7;
  const c = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028,
    771.32342877765313, -176.61502916214059, 12.507343278686905,
    -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  if (x < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
  }
  const z = x - 1;
  let a = c[0];
  const t = z + g + 0.5;
  for (let i = 1; i < g + 2; i++) a += c[i] / (z + i);
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(a);
}

// Continued fraction expansion of the incomplete beta function (Lentz's
// algorithm). Numerical Recipes §6.4.
function betacf(a: number, b: number, x: number): number {
  const MAXIT = 200;
  const EPS = 3.0e-12;
  const FPMIN = 1.0e-30;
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

function betai(a: number, b: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(
    Math.log(x) * a +
      Math.log(1 - x) * b -
      Math.log(a + b) -
      logGamma(a) -
      logGamma(b) +
      logGamma(a + b),
  );
  if (x < (a + 1) / (a + b + 2)) {
    return (bt * betacf(a, b, x)) / a;
  }
  return 1 - (bt * betacf(b, a, 1 - x)) / b;
}

/** Two-tailed p-value for a Pearson correlation with `n` observations. */
function pearsonPValue(r: number, n: number): number {
  if (n <= 2) return 1;
  const df = n - 2;
  const rSafe = Math.min(Math.max(r, -0.999999), 0.999999);
  const t = rSafe * Math.sqrt(df / Math.max(1e-12, 1 - rSafe * rSafe));
  const x = df / (df + t * t);
  const p = betai(0.5 * df, 0.5, x);
  return Math.max(0, Math.min(1, p * 2));
}

// ── Symbol context cache ─────────────────────────────────────

interface SymbolContext {
  bars: OHLCVBar[];
  barIndexByDate: Map<string, number>;
  rsi14: number[];
  atr14: number[];
  sma50: number[];
}

const symbolContextCache = new Map<string, SymbolContext>();

function getSymbolContext(symbol: string, timeframe: string): SymbolContext {
  const key = `${symbol}:${timeframe}`;
  const cached = symbolContextCache.get(key);
  if (cached) return cached;
  const bars = getSymbolData(symbol, 800, timeframe);
  const closes = bars.map((b) => b.close);
  const rsi14 = rsiCalc(closes, 14);
  const atr14 = atrCalc(bars, 14);
  const sma50 = smaCalc(closes, 50);
  const barIndexByDate = new Map<string, number>();
  bars.forEach((b, i) => barIndexByDate.set(b.date, i));
  const ctx: SymbolContext = { bars, barIndexByDate, rsi14, atr14, sma50 };
  symbolContextCache.set(key, ctx);
  return ctx;
}

function findEntryBarIndex(ctx: SymbolContext, trade: Trade): number {
  if (ctx.barIndexByDate.has(trade.entryDate)) {
    return ctx.barIndexByDate.get(trade.entryDate)!;
  }
  // Try date-only portion (handles intraday trade dates where bar date is YYYY-MM-DD).
  const datePart = trade.entryDate.split(' ')[0];
  if (ctx.barIndexByDate.has(datePart)) {
    return ctx.barIndexByDate.get(datePart)!;
  }
  // Fall back to nearest bar by date string comparison.
  for (let i = 0; i < ctx.bars.length; i++) {
    if (ctx.bars[i].date >= trade.entryDate) return i;
  }
  return ctx.bars.length - 1;
}

// ── R-multiple computation ───────────────────────────────────

function tradeRMultiple(trade: Trade, config: BacktestConfig): number {
  const initialCapital = config.initialCapital ?? 100_000;
  const riskPct = config.riskPerTradePct ?? 0;
  const stopPct = config.stopLossPct ?? 0;
  let risk: number;
  if (riskPct > 0) {
    risk = (initialCapital * riskPct) / 100;
  } else if (stopPct > 0) {
    risk = trade.entryPrice * (stopPct / 100) * Math.max(trade.quantity, 1);
  } else {
    risk = initialCapital * 0.01; // sensible default: 1% of initial capital
  }
  return risk > 0 ? trade.netPnl / risk : 0;
}

// ── Main entry point ─────────────────────────────────────────

const FEATURE_NAMES = [
  'entry_rsi_14',
  'entry_atr_14',
  'entry_volume',
  'day_of_week',
  'hour_of_day',
  'trend_direction',
  'volatility_regime',
  'entry_spread',
] as const;

/**
 * Compute feature importance for a list of trades.
 *
 * For each trade we extract: entry RSI(14), entry ATR(14), entry volume, day of
 * week, hour of day, trend direction (close vs SMA(50)), volatility regime
 * (ATR/SMA ratio), and the spread of the entry bar (high−low). We then
 * correlate each feature with the trade's R-multiple outcome.
 *
 * The `importance` field is |correlation| normalized to 0–100 across all
 * features. The `shapLite` field compares the mean R-multiple when the feature
 * is in its top quartile vs its bottom quartile — a quartile-spread surrogate
 * for SHAP values that needs no model.
 */
export function computeFeatureImportance(
  trades: Trade[],
  config: BacktestConfig,
): FeatureImportanceResult {
  if (!trades || trades.length === 0) {
    return {
      features: [],
      summary: 'No trades to analyze.',
      totalTrades: 0,
    };
  }

  const timeframe = config.timeframe || '1d';
  const symbol = config.symbol || trades[0]?.symbol || '';
  let ctx: SymbolContext | null = null;
  try {
    ctx = getSymbolContext(symbol, timeframe);
  } catch {
    ctx = null;
  }

  const n = trades.length;
  const outcomes: number[] = new Array(n);
  const features: Record<(typeof FEATURE_NAMES)[number], number[]> = {
    entry_rsi_14: new Array(n),
    entry_atr_14: new Array(n),
    entry_volume: new Array(n),
    day_of_week: new Array(n),
    hour_of_day: new Array(n),
    trend_direction: new Array(n),
    volatility_regime: new Array(n),
    entry_spread: new Array(n),
  };

  for (let i = 0; i < n; i++) {
    const t = trades[i];
    outcomes[i] = tradeRMultiple(t, config);

    // Time fields are always derivable from the entryDate string.
    const d = new Date(t.entryDate);
    if (!isNaN(d.getTime())) {
      features.day_of_week[i] = d.getDay();
      features.hour_of_day[i] = d.getHours();
    } else {
      features.day_of_week[i] = 0;
      features.hour_of_day[i] = 0;
    }

    // Bar-derived fields require the symbol's indicator context.
    if (ctx) {
      const idx = findEntryBarIndex(ctx, t);
      const bar = ctx.bars[idx];
      const rsiVal = ctx.rsi14[idx];
      const atrVal = ctx.atr14[idx];
      const sma50Val = ctx.sma50[idx];
      features.entry_rsi_14[i] = isValid(rsiVal) ? rsiVal : 50;
      features.entry_atr_14[i] = isValid(atrVal) && atrVal > 0 ? atrVal : 0;
      features.entry_volume[i] = bar?.volume ?? 0;
      features.entry_spread[i] = bar ? bar.high - bar.low : 0;
      features.trend_direction[i] =
        isValid(sma50Val) && sma50Val > 0 && bar
          ? (bar.close - sma50Val) / sma50Val
          : 0;
      features.volatility_regime[i] =
        isValid(atrVal) && isValid(sma50Val) && sma50Val > 0 ? atrVal / sma50Val : 0;
    } else {
      features.entry_rsi_14[i] = 50;
      features.entry_atr_14[i] = 0;
      features.entry_volume[i] = 0;
      features.entry_spread[i] = 0;
      features.trend_direction[i] = 0;
      features.volatility_regime[i] = 0;
    }
  }

  // Compute per-feature correlation, p-value, and quartile spread.
  const entries: FeatureImportanceEntry[] = FEATURE_NAMES.map((name) => {
    const xs = features[name];
    const r = pearson(xs, outcomes);
    const p = pearsonPValue(r, n);

    // Quartile comparison (SHAP-lite).
    const pairs = xs.map((x, i) => ({ x, y: outcomes[i] }));
    pairs.sort((a, b) => a.x - b.x);
    const q = pairs.length;
    const q1End = Math.max(1, Math.floor(q * 0.25));
    const q4Start = Math.min(q - 1, Math.ceil(q * 0.75));
    const lowSlice = pairs.slice(0, q1End).map((p) => p.y);
    const highSlice = pairs.slice(q4Start).map((p) => p.y);
    const lowR = mean(lowSlice);
    const highR = mean(highSlice);
    const shapLite =
      lowSlice.length > 0 && highSlice.length > 0 ? highR - lowR : 0;

    return {
      name,
      correlation: r,
      direction: (r >= 0 ? 'positive' : 'negative') as 'positive' | 'negative',
      pValue: p,
      importance: 0, // filled below
      lowQuartileR: lowR,
      highQuartileR: highR,
      shapLite,
    };
  });

  // Normalize |correlation| to 0–100 across all features.
  const maxAbs = entries.reduce((m, e) => Math.max(m, Math.abs(e.correlation)), 0);
  for (const e of entries) {
    e.importance = maxAbs > 0 ? (Math.abs(e.correlation) / maxAbs) * 100 : 0;
  }

  entries.sort((a, b) => b.importance - a.importance);

  // Build human-readable summary.
  const significant = entries.filter((e) => e.pValue < 0.05);
  const top = entries[0];
  const summaryParts: string[] = [];
  summaryParts.push(`Analyzed ${n} trades across ${FEATURE_NAMES.length} features.`);
  if (top) {
    summaryParts.push(
      `Top feature: ${top.name} (r=${top.correlation.toFixed(3)}, p=${top.pValue.toFixed(3)}, importance=${top.importance.toFixed(1)}).`,
    );
  }
  if (significant.length > 0) {
    summaryParts.push(
      `${significant.length} feature(s) reached p<0.05 significance: ${significant.map((e) => e.name).join(', ')}.`,
    );
  } else {
    summaryParts.push('No feature reached p<0.05 significance.');
  }

  return {
    features: entries,
    summary: summaryParts.join(' '),
    totalTrades: n,
  };
}

/** Test/helper: clear the per-symbol indicator cache. */
export function clearFeatureImportanceCache(): void {
  symbolContextCache.clear();
}
