// ============================================================
// QuantForge – Technical Indicator Library
// Pure functions operating on number arrays (causal, no lookahead).
// All computations use NaN for insufficient data points.
// ============================================================

import type { OHLCVBar, StrategyParamDef } from '@/lib/backtest/types';

// ── Helpers ──────────────────────────────────────────────────

/** Create an array filled with NaN */
function nanArray(length: number): number[] {
  return new Array<number>(length).fill(NaN);
}

/** Check whether a value is a valid (non-NaN) number */
export function isValid(v: number): boolean {
  return !Number.isNaN(v);
}

// ── 1. Simple Moving Average ────────────────────────────────

/**
 * Simple Moving Average.
 * O(n) running-sum implementation.
 * Returns NaN for indices with fewer than `period` preceding values.
 */
export function sma(values: number[], period: number): number[] {
  const n = values.length;
  const result = nanArray(n);
  if (period <= 0 || n < period) return result;

  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) result[i] = sum / period;
  }
  return result;
}

// ── 2. Exponential Moving Average ───────────────────────────

/**
 * Exponential Moving Average.
 * Multiplier k = 2 / (period + 1).
 * Seeded with the SMA of the first `period` values.
 */
export function ema(values: number[], period: number): number[] {
  const n = values.length;
  const result = nanArray(n);
  if (period <= 0 || n < period) return result;

  const k = 2 / (period + 1);

  // Seed: SMA of first `period` values
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  result[period - 1] = sum / period;

  for (let i = period; i < n; i++) {
    result[i] = values[i] * k + result[i - 1] * (1 - k);
  }
  return result;
}

// ── 3. RSI (Wilder's smoothing) ─────────────────────────────

/**
 * Relative Strength Index (0–100).
 * Uses Wilder's smoothing: avg = (prev * (period-1) + current) / period.
 * First RSI appears at index `period` (needs `period` deltas).
 */
export function rsi(closes: number[], period: number = 14): number[] {
  const n = closes.length;
  const result = nanArray(n);
  if (period <= 0 || n < period + 1) return result;

  // Initial average gain / loss over first `period` deltas
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const delta = closes[i] - closes[i - 1];
    if (delta > 0) avgGain += delta;
    else avgLoss += Math.abs(delta);
  }
  avgGain /= period;
  avgLoss /= period;

  // First RSI at index `period`
  result[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  // Wilder's smoothing for subsequent bars
  for (let i = period + 1; i < n; i++) {
    const delta = closes[i] - closes[i - 1];
    const gain = delta > 0 ? delta : 0;
    const loss = delta < 0 ? Math.abs(delta) : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    result[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return result;
}

// ── 4. MACD ─────────────────────────────────────────────────

/**
 * MACD (Moving Average Convergence Divergence).
 * macdLine   = EMA(close, fast) − EMA(close, slow)
 * signalLine = EMA(macdLine, signal)
 * histogram  = macdLine − signalLine
 */
export function macd(
  closes: number[],
  fastPeriod: number = 12,
  slowPeriod: number = 26,
  signalPeriod: number = 9,
): { macdLine: number[]; signalLine: number[]; histogram: number[] } {
  const n = closes.length;
  const fastEma = ema(closes, fastPeriod);
  const slowEma = ema(closes, slowPeriod);

  // MACD line
  const macdLine = nanArray(n);
  for (let i = 0; i < n; i++) {
    if (isValid(fastEma[i]) && isValid(slowEma[i])) {
      macdLine[i] = fastEma[i] - slowEma[i];
    }
  }

  // Collect valid MACD values for signal EMA
  const validMacd: number[] = [];
  const validIdx: number[] = [];
  for (let i = 0; i < n; i++) {
    if (isValid(macdLine[i])) {
      validMacd.push(macdLine[i]);
      validIdx.push(i);
    }
  }

  const signalRaw = ema(validMacd, signalPeriod);
  const signalLine = nanArray(n);
  for (let j = 0; j < validIdx.length; j++) {
    if (isValid(signalRaw[j])) {
      signalLine[validIdx[j]] = signalRaw[j];
    }
  }

  // Histogram
  const histogram = nanArray(n);
  for (let i = 0; i < n; i++) {
    if (isValid(macdLine[i]) && isValid(signalLine[i])) {
      histogram[i] = macdLine[i] - signalLine[i];
    }
  }

  return { macdLine, signalLine, histogram };
}

// ── 5. Bollinger Bands ──────────────────────────────────────

/**
 * Bollinger Bands.
 * middle = SMA(close, period)
 * upper  = middle + stdDevMult × σ
 * lower  = middle − stdDevMult × σ
 */
export function bollingerBands(
  closes: number[],
  period: number = 20,
  stdDevMult: number = 2.0,
): { upper: number[]; middle: number[]; lower: number[] } {
  const n = closes.length;
  const middle = sma(closes, period);
  const sd = stddev(closes, period);

  const upper = nanArray(n);
  const lower = nanArray(n);

  for (let i = 0; i < n; i++) {
    if (isValid(middle[i]) && isValid(sd[i])) {
      upper[i] = middle[i] + stdDevMult * sd[i];
      lower[i] = middle[i] - stdDevMult * sd[i];
    }
  }
  return { upper, middle, lower };
}

// ── 6. Average True Range (Wilder's) ────────────────────────

/**
 * Average True Range.
 * TR = max(H−L, |H−prevC|, |L−prevC|).
 * First ATR = SMA of first `period` TRs; subsequent use Wilder's smoothing.
 */
export function atr(bars: OHLCVBar[], period: number = 14): number[] {
  const n = bars.length;
  const result = nanArray(n);
  if (period <= 0 || n < period + 1) return result;

  // True Range series (index 0 uses H−L only)
  const tr = nanArray(n);
  tr[0] = bars[0].high - bars[0].low;
  for (let i = 1; i < n; i++) {
    tr[i] = Math.max(
      bars[i].high - bars[i].low,
      Math.abs(bars[i].high - bars[i - 1].close),
      Math.abs(bars[i].low - bars[i - 1].close),
    );
  }

  // Seed: SMA of first `period` TRs → index period-1
  let sum = 0;
  for (let i = 0; i < period; i++) sum += tr[i];
  result[period - 1] = sum / period;

  // Wilder's smoothing
  for (let i = period; i < n; i++) {
    result[i] = (result[i - 1] * (period - 1) + tr[i]) / period;
  }
  return result;
}

// ── 7. Standard Deviation (population, rolling) ────────────

/**
 * Rolling population standard deviation over `period` bars.
 * Uses Welford-like running sum approach: Var = (Σx² / n) − μ²
 */
export function stddev(values: number[], period: number = 20): number[] {
  const n = values.length;
  const result = nanArray(n);
  if (period <= 0 || n < period) return result;

  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < period; i++) {
    sum += values[i];
    sumSq += values[i] * values[i];
  }
  {
    const mean = sum / period;
    const variance = sumSq / period - mean * mean;
    result[period - 1] = Math.sqrt(Math.max(0, variance));
  }

  for (let i = period; i < n; i++) {
    const old = values[i - period];
    const cur = values[i];
    sum += cur - old;
    sumSq += cur * cur - old * old;
    const mean = sum / period;
    const variance = sumSq / period - mean * mean;
    result[i] = Math.sqrt(Math.max(0, variance));
  }
  return result;
}

// ── 8. Kaufman's Adaptive Moving Average ────────────────────

/**
 * KAMA – Kaufman's Adaptive Moving Average.
 * ER  = |direction| / volatility   over `period` bars.
 * SC  = (ER × (fastα − slowα) + slowα)²
 * KAMA = KAMA_prev + SC × (price − KAMA_prev)
 */
export function kama(
  values: number[],
  period: number = 10,
  fastSC: number = 2,
  slowSC: number = 30,
): number[] {
  const n = values.length;
  const result = nanArray(n);
  if (period <= 0 || n < period + 1) return result;

  const fastAlpha = 2 / (fastSC + 1);
  const slowAlpha = 2 / (slowSC + 1);

  // Seed: average of first period+1 values
  let seedSum = 0;
  for (let i = 0; i <= period; i++) seedSum += values[i];
  result[period] = seedSum / (period + 1);

  for (let i = period + 1; i < n; i++) {
    const direction = Math.abs(values[i] - values[i - period]);
    let volatility = 0;
    for (let j = i - period + 1; j <= i; j++) {
      volatility += Math.abs(values[j] - values[j - 1]);
    }
    const er = volatility !== 0 ? direction / volatility : 0;
    const sc = Math.pow(er * (fastAlpha - slowAlpha) + slowAlpha, 2);
    result[i] = result[i - 1] + sc * (values[i] - result[i - 1]);
  }
  return result;
}

// ── 9. Supertrend ──────────────────────────────────────────

/**
 * Supertrend indicator.
 * Returns just the supertrend value array (direction can be inferred).
 */
export function supertrend(
  bars: OHLCVBar[],
  period: number = 10,
  multiplier: number = 3.0,
): number[] {
  const n = bars.length;
  const stResult = nanArray(n);
  if (n < period + 1) return stResult;

  const atrVals = atr(bars, period);
  const firstATR = atrVals.findIndex(isValid);
  if (firstATR < 0) return stResult;

  const hl2 = (i: number) => (bars[i].high + bars[i].low) / 2;

  let upperBand = hl2(firstATR) + multiplier * atrVals[firstATR];
  let lowerBand = hl2(firstATR) - multiplier * atrVals[firstATR];
  let isLong = true;

  stResult[firstATR] = lowerBand;

  for (let i = firstATR + 1; i < n; i++) {
    if (!isValid(atrVals[i])) continue;

    const mid = hl2(i);
    const newUpper = mid + multiplier * atrVals[i];
    const newLower = mid - multiplier * atrVals[i];

    // Lower band can only rise (or reset when price fell below it)
    lowerBand =
      newLower > lowerBand || bars[i - 1].close < lowerBand
        ? newLower
        : lowerBand;

    // Upper band can only fall (or reset when price rose above it)
    upperBand =
      newUpper < upperBand || bars[i - 1].close > upperBand
        ? newUpper
        : upperBand;

    if (isLong) {
      if (bars[i].close < lowerBand) {
        isLong = false;
        stResult[i] = upperBand;
      } else {
        stResult[i] = lowerBand;
      }
    } else {
      if (bars[i].close > upperBand) {
        isLong = true;
        stResult[i] = lowerBand;
      } else {
        stResult[i] = upperBand;
      }
    }
  }
  return stResult;
}

// ── 10. ADX (Average Directional Index) ──────────────────────

/**
 * ADX system: { adx, plusDI, minusDI }.
 * Uses Wilder's smoothing throughout.
 */
export function adx(
  bars: OHLCVBar[],
  period: number = 14,
): { adx: number[]; plusDI: number[]; minusDI: number[] } {
  const n = bars.length;
  const adxResult = nanArray(n);
  const plusDIResult = nanArray(n);
  const minusDIResult = nanArray(n);

  if (period <= 0 || n < period + 1) return { adx: adxResult, plusDI: plusDIResult, minusDI: minusDIResult };

  const plusDM = new Array<number>(n).fill(0);
  const minusDM = new Array<number>(n).fill(0);
  const tr = nanArray(n);
  tr[0] = bars[0].high - bars[0].low;

  for (let i = 1; i < n; i++) {
    const upMove = bars[i].high - bars[i - 1].high;
    const downMove = bars[i - 1].low - bars[i].low;
    plusDM[i] = upMove > downMove && upMove > 0 ? upMove : 0;
    minusDM[i] = downMove > upMove && downMove > 0 ? downMove : 0;
    tr[i] = Math.max(
      bars[i].high - bars[i].low,
      Math.abs(bars[i].high - bars[i - 1].close),
      Math.abs(bars[i].low - bars[i - 1].close),
    );
  }

  let sPDM = 0;
  let sMDM = 0;
  let sTR = 0;
  for (let i = 1; i <= period; i++) {
    sPDM += plusDM[i];
    sMDM += minusDM[i];
    sTR += tr[i];
  }

  plusDIResult[period] = sTR !== 0 ? (100 * sPDM) / sTR : 0;
  minusDIResult[period] = sTR !== 0 ? (100 * sMDM) / sTR : 0;

  const dx = nanArray(n);
  {
    const diSum = plusDIResult[period] + minusDIResult[period];
    dx[period] = diSum !== 0 ? (100 * Math.abs(plusDIResult[period] - minusDIResult[period])) / diSum : 0;
  }

  for (let i = period + 1; i < n; i++) {
    sPDM = sPDM - sPDM / period + plusDM[i];
    sMDM = sMDM - sMDM / period + minusDM[i];
    sTR = sTR - sTR / period + tr[i];

    plusDIResult[i] = sTR !== 0 ? (100 * sPDM) / sTR : 0;
    minusDIResult[i] = sTR !== 0 ? (100 * sMDM) / sTR : 0;

    const diSum = plusDIResult[i] + minusDIResult[i];
    dx[i] = diSum !== 0 ? (100 * Math.abs(plusDIResult[i] - minusDIResult[i])) / diSum : 0;
  }

  if (n >= 2 * period) {
    let adxSum = 0;
    for (let i = period; i < 2 * period; i++) adxSum += dx[i];
    adxResult[2 * period - 1] = adxSum / period;

    for (let i = 2 * period; i < n; i++) {
      adxResult[i] = (adxResult[i - 1] * (period - 1) + dx[i]) / period;
    }
  }

  return { adx: adxResult, plusDI: plusDIResult, minusDI: minusDIResult };
}

// ── 11. Stochastic Oscillator ────────────────────────────────

/**
 * Stochastic %K / %D.
 * %K = 100 × (close − lowest) / (highest − lowest)   over kPeriod bars.
 * %D = SMA(%K, dPeriod).
 */
export function stochastic(
  bars: OHLCVBar[],
  kPeriod: number = 14,
  dPeriod: number = 3,
): { k: number[]; d: number[] } {
  const n = bars.length;
  const kResult = nanArray(n);

  if (n < kPeriod) return { k: kResult, d: nanArray(n) };

  for (let i = kPeriod - 1; i < n; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - kPeriod + 1; j <= i; j++) {
      if (bars[j].high > hi) hi = bars[j].high;
      if (bars[j].low < lo) lo = bars[j].low;
    }
    const range = hi - lo;
    kResult[i] = range !== 0 ? (100 * (bars[i].close - lo)) / range : 50;
  }

  const dResult = sma(kResult, dPeriod);

  return { k: kResult, d: dResult };
}

// ── 12. Donchian Channel ────────────────────────────────────

/**
 * Donchian Channel.
 * upper  = highest high  over `period` bars
 * lower  = lowest  low   over `period` bars
 * middle = (upper + lower) / 2
 */
export function donchian(
  bars: OHLCVBar[],
  period: number = 20,
): { upper: number[]; lower: number[]; middle: number[] } {
  const n = bars.length;
  const upper = nanArray(n);
  const lower = nanArray(n);
  const middle = nanArray(n);
  if (n < period) return { upper, lower, middle };

  for (let i = period - 1; i < n; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      if (bars[j].high > hi) hi = bars[j].high;
      if (bars[j].low < lo) lo = bars[j].low;
    }
    upper[i] = hi;
    lower[i] = lo;
    middle[i] = (hi + lo) / 2;
  }
  return { upper, lower, middle };
}

// ── 13. Z-Score ─────────────────────────────────────────────

/**
 * Rolling Z-Score = (value − SMA) / σ
 */
export function zScore(values: number[], period: number = 20): number[] {
  const n = values.length;
  const result = nanArray(n);
  const mean = sma(values, period);
  const sd = stddev(values, period);

  for (let i = 0; i < n; i++) {
    if (isValid(mean[i]) && isValid(sd[i]) && sd[i] !== 0) {
      result[i] = (values[i] - mean[i]) / sd[i];
    }
  }
  return result;
}

// ── 14. Rate of Change ──────────────────────────────────────

/**
 * Rate of Change (%).
 * ROC[i] = ((value[i] − value[i−period]) / value[i−period]) × 100
 */
export function roc(values: number[], period: number = 12): number[] {
  const n = values.length;
  const result = nanArray(n);
  if (period <= 0 || n < period + 1) return result;

  for (let i = period; i < n; i++) {
    result[i] = values[i - period] !== 0
      ? ((values[i] - values[i - period]) / values[i - period]) * 100
      : NaN;
  }
  return result;
}

// ── 15. Historical Volatility (annualized) ──────────────────

/**
 * Historical Volatility = σ(ln-returns, period) × √252
 */
export function hv(closes: number[], period: number = 20): number[] {
  const n = closes.length;
  const result = nanArray(n);
  if (period <= 0 || n < period + 1) return result;

  const logRet = nanArray(n);
  for (let i = 1; i < n; i++) {
    if (closes[i] > 0 && closes[i - 1] > 0) {
      logRet[i] = Math.log(closes[i] / closes[i - 1]);
    }
  }

  for (let i = period; i < n; i++) {
    let sum = 0;
    let count = 0;
    for (let j = i - period + 1; j <= i; j++) {
      if (isValid(logRet[j])) {
        sum += logRet[j];
        count++;
      }
    }
    if (count < period) continue;

    const mean = sum / count;
    let ss = 0;
    for (let j = i - period + 1; j <= i; j++) {
      if (isValid(logRet[j])) {
        ss += (logRet[j] - mean) ** 2;
      }
    }
    const variance = ss / count;
    result[i] = Math.sqrt(Math.max(0, variance)) * Math.sqrt(252);
  }
  return result;
}

// ── 16. Linear Regression Slope ──────────────────────────────

/**
 * Rolling least-squares linear regression slope.
 */
export function linearRegressionSlope(values: number[], period: number = 20): number[] {
  const n = values.length;
  const result = nanArray(n);
  if (period <= 1 || n < period) return result;

  const sumX = ((period - 1) * period) / 2;
  const sumX2 = ((period - 1) * period * (2 * period - 1)) / 6;
  const denom = period * sumX2 - sumX * sumX;
  if (denom === 0) return result;

  for (let i = period - 1; i < n; i++) {
    let sumY = 0;
    let sumXY = 0;
    for (let j = 0; j < period; j++) {
      const y = values[i - period + 1 + j];
      sumY += y;
      sumXY += j * y;
    }
    result[i] = (period * sumXY - sumX * sumY) / denom;
  }
  return result;
}

// ── 17. Parabolic SAR ───────────────────────────────────────

/**
 * Parabolic SAR (Stop and Reverse).
 */
export function parabolicSar(
  bars: OHLCVBar[],
  step: number = 0.02,
  maxStep: number = 0.2,
): { sar: number[]; isLong: boolean[] } {
  const n = bars.length;
  const sarResult = nanArray(n);
  const isLongResult = new Array<boolean>(n).fill(true);

  if (n < 2) return { sar: sarResult, isLong: isLongResult };

  let isLong = bars[1].close >= bars[0].close;
  let af = step;
  let ep = isLong ? bars[0].high : bars[0].low;
  let sar = isLong ? bars[0].low : bars[0].high;

  sarResult[0] = sar;
  isLongResult[0] = isLong;

  for (let i = 1; i < n; i++) {
    sar = sar + af * (ep - sar);

    if (isLong) {
      if (i >= 2) sar = Math.min(sar, bars[i - 1].low, bars[i - 2].low);
      else sar = Math.min(sar, bars[i - 1].low);

      if (bars[i].low <= sar) {
        isLong = false;
        sar = ep;
        ep = bars[i].low;
        af = step;
      } else {
        if (bars[i].high > ep) {
          ep = bars[i].high;
          af = Math.min(af + step, maxStep);
        }
      }
    } else {
      if (i >= 2) sar = Math.max(sar, bars[i - 1].high, bars[i - 2].high);
      else sar = Math.max(sar, bars[i - 1].high);

      if (bars[i].high >= sar) {
        isLong = true;
        sar = ep;
        ep = bars[i].high;
        af = step;
      } else {
        if (bars[i].low < ep) {
          ep = bars[i].low;
          af = Math.min(af + step, maxStep);
        }
      }
    }

    sarResult[i] = sar;
    isLongResult[i] = isLong;
  }

  return { sar: sarResult, isLong: isLongResult };
}

// ── Composite Indicator Computation ─────────────────────────

/**
 * Compute indicator values for a set of bars based on strategy parameter definitions.
 * Returns a flat Record<string, number> of the *last* (most recent) indicator values.
 * Used by the replay engine to show indicator state at each bar.
 */
export function computeIndicators(
  bars: OHLCVBar[],
  paramDefs: StrategyParamDef[],
  params: Record<string, number>,
): Record<string, number> {
  const result: Record<string, number> = {};
  const closes = bars.map((b) => b.close);

  // Derive indicator names from parameter names
  for (const pd of paramDefs) {
    const name = pd.name.toLowerCase();
    const value = params[pd.name] ?? pd.defaultValue;

    if (name.includes('rsi')) {
      const vals = rsi(closes, value);
      const last = vals[vals.length - 1];
      if (isValid(last)) result[`rsi_${value}`] = last;
    } else if (name.includes('bb') || name.includes('bollinger')) {
      const period = value;
      const bb = bollingerBands(closes, period);
      const lastUpper = bb.upper[bb.upper.length - 1];
      const lastMiddle = bb.middle[bb.middle.length - 1];
      const lastLower = bb.lower[bb.lower.length - 1];
      if (isValid(lastUpper)) result[`bb_upper_${period}`] = lastUpper;
      if (isValid(lastMiddle)) result[`bb_middle_${period}`] = lastMiddle;
      if (isValid(lastLower)) result[`bb_lower_${period}`] = lastLower;
    } else if (name.includes('macd')) {
      const fast = params.fastPeriod ?? 12;
      const slow = params.slowPeriod ?? 26;
      const signal = params.signalPeriod ?? 9;
      const m = macd(closes, fast, slow, signal);
      const lastMacd = m.macdLine[m.macdLine.length - 1];
      const lastSignal = m.signalLine[m.signalLine.length - 1];
      const lastHist = m.histogram[m.histogram.length - 1];
      if (isValid(lastMacd)) result['macd_line'] = lastMacd;
      if (isValid(lastSignal)) result['macd_signal'] = lastSignal;
      if (isValid(lastHist)) result['macd_hist'] = lastHist;
    } else if (name.includes('atr')) {
      const vals = atr(bars, value);
      const last = vals[vals.length - 1];
      if (isValid(last)) result[`atr_${value}`] = last;
    } else if (name.includes('fast') || name.includes('slow') || name.includes('signal')) {
      // These are MACD sub-params, skip (handled by MACD block)
    } else if (name.includes('ma') || name.includes('period') || name.includes('sma') || name.includes('ema')) {
      // Generic moving average
      const vals = sma(closes, value);
      const last = vals[vals.length - 1];
      if (isValid(last)) result[`sma_${value}`] = last;
    } else {
      // Fallback: compute SMA with the value as period
      const vals = sma(closes, value);
      const last = vals[vals.length - 1];
      if (isValid(last)) result[`sma_${value}`] = last;
    }
  }

  return result;
}
