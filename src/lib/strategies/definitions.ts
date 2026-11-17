// ============================================================
// QuantForge – Strategy Definitions
// Eight built-in strategies with full generate() implementations.
// All signal detection is strictly causal (current vs previous bar).
// ============================================================

import type {
  StrategyDefinition,
  StrategySignal,
  OHLCVBar,
} from '@/lib/backtest/types';

import {
  rsi, bollingerBands, macd, sma, ema, atr, kama, isValid,
  supertrend, stochastic, donchian, adx, zScore, stddev, parabolicSar,
} from '@/lib/indicators';

// ────────────────────────────────────────────────────────────────
// 1. RSI Mean Reversion
// ────────────────────────────────────────────────────────────────

export const rsiStrategy: StrategyDefinition = {
  id: 'rsi-mean-reversion',
  name: 'RSI Mean Reversion',
  description:
    'Buys when RSI crosses below the oversold threshold and sells when RSI crosses above the overbought threshold. A classic mean-reversion approach that fades momentum extremes.',
  category: 'Mean Reversion',

  paramDefs: [
    { name: 'period', label: 'RSI Period', defaultValue: 14, min: 5, max: 50, step: 1, description: 'Look-back period for RSI calculation' },
    { name: 'oversold', label: 'Oversold Level', defaultValue: 30, min: 10, max: 45, step: 1, description: 'RSI level below which the market is considered oversold' },
    { name: 'overbought', label: 'Overbought Level', defaultValue: 70, min: 55, max: 90, step: 1, description: 'RSI level above which the market is considered overbought' },
  ],

  defaultParams: { period: 14, oversold: 30, overbought: 70 },

  generate(bars: OHLCVBar[], params: Record<string, number>): StrategySignal[] {
    const period = params.period ?? 14;
    const oversold = params.oversold ?? 30;
    const overbought = params.overbought ?? 70;

    const closes = bars.map((b) => b.close);
    const rsiValues = rsi(closes, period);

    const signals: StrategySignal[] = [];

    for (let i = 1; i < bars.length; i++) {
      const prevRsi = rsiValues[i - 1];
      const currRsi = rsiValues[i];

      if (!isValid(prevRsi) || !isValid(currRsi)) continue;

      if (prevRsi >= oversold && currRsi < oversold) {
        signals.push({
          type: 'BUY',
          bar: bars[i],
          barIndex: i,
          reason: `RSI crossed below oversold (${currRsi.toFixed(1)} < ${oversold})`,
          strength: (oversold - currRsi) / oversold,
        });
      }

      if (prevRsi <= overbought && currRsi > overbought) {
        signals.push({
          type: 'SELL',
          bar: bars[i],
          barIndex: i,
          reason: `RSI crossed above overbought (${currRsi.toFixed(1)} > ${overbought})`,
          strength: (currRsi - overbought) / (100 - overbought),
        });
      }
    }

    return signals;
  },
};

// ────────────────────────────────────────────────────────────────
// 2. Bollinger Bands Mean Reversion
// ────────────────────────────────────────────────────────────────

export const bollingerStrategy: StrategyDefinition = {
  id: 'bollinger-mean-reversion',
  name: 'Bollinger Bands',
  description:
    'Buys when price crosses below the lower Bollinger Band and sells when price crosses above the upper band. Exploits statistical extremes assuming mean reversion.',
  category: 'Mean Reversion',

  paramDefs: [
    { name: 'period', label: 'BB Period', defaultValue: 20, min: 10, max: 50, step: 1, description: 'Look-back period for the moving average and standard deviation' },
    { name: 'stdDev', label: 'Std Dev Multiplier', defaultValue: 2.0, min: 1.0, max: 3.0, step: 0.1, description: 'Number of standard deviations for the band width' },
  ],

  defaultParams: { period: 20, stdDev: 2.0 },

  generate(bars: OHLCVBar[], params: Record<string, number>): StrategySignal[] {
    const period = params.period ?? 20;
    const stdDev = params.stdDev ?? 2.0;

    const closes = bars.map((b) => b.close);
    const { upper, lower } = bollingerBands(closes, period, stdDev);

    const signals: StrategySignal[] = [];

    for (let i = 1; i < bars.length; i++) {
      const prevClose = closes[i - 1];
      const currClose = closes[i];
      const prevLower = lower[i - 1];
      const currLower = lower[i];
      const prevUpper = upper[i - 1];
      const currUpper = upper[i];

      if (!isValid(currLower) || !isValid(currUpper) || !isValid(prevLower) || !isValid(prevUpper)) continue;

      if (prevClose >= prevLower && currClose < currLower) {
        const bandWidth = currUpper - currLower;
        signals.push({
          type: 'BUY',
          bar: bars[i],
          barIndex: i,
          reason: `Close crossed below lower band (${currClose.toFixed(2)} < ${currLower.toFixed(2)})`,
          strength: bandWidth > 0 ? (currLower - currClose) / bandWidth : 0,
        });
      }

      if (prevClose <= prevUpper && currClose > currUpper) {
        const bandWidth = currUpper - currLower;
        signals.push({
          type: 'SELL',
          bar: bars[i],
          barIndex: i,
          reason: `Close crossed above upper band (${currClose.toFixed(2)} > ${currUpper.toFixed(2)})`,
          strength: bandWidth > 0 ? (currClose - currUpper) / bandWidth : 0,
        });
      }
    }

    return signals;
  },
};

// ────────────────────────────────────────────────────────────────
// 3. MACD Crossover
// ────────────────────────────────────────────────────────────────

export const macdStrategy: StrategyDefinition = {
  id: 'macd-crossover',
  name: 'MACD Crossover',
  description:
    'Buys on a bullish crossover (MACD line crosses above signal line) and sells on a bearish crossover. A momentum-based trend-following strategy.',
  category: 'Trend Following',

  paramDefs: [
    { name: 'fast', label: 'Fast EMA Period', defaultValue: 12, min: 5, max: 30, step: 1, description: 'Period for the fast EMA component of MACD' },
    { name: 'slow', label: 'Slow EMA Period', defaultValue: 26, min: 15, max: 50, step: 1, description: 'Period for the slow EMA component of MACD' },
    { name: 'signal', label: 'Signal Line Period', defaultValue: 9, min: 3, max: 20, step: 1, description: 'Period for the signal line EMA of the MACD line' },
  ],

  defaultParams: { fast: 12, slow: 26, signal: 9 },

  generate(bars: OHLCVBar[], params: Record<string, number>): StrategySignal[] {
    const fast = params.fast ?? 12;
    const slow = params.slow ?? 26;
    const signalPeriod = params.signal ?? 9;

    const closes = bars.map((b) => b.close);
    const { macdLine, signalLine, histogram } = macd(closes, fast, slow, signalPeriod);

    const signals: StrategySignal[] = [];

    for (let i = 1; i < bars.length; i++) {
      const prevHist = histogram[i - 1];
      const currHist = histogram[i];

      if (!isValid(prevHist) || !isValid(currHist)) continue;

      if (prevHist <= 0 && currHist > 0) {
        signals.push({
          type: 'BUY',
          bar: bars[i],
          barIndex: i,
          reason: `MACD bullish crossover (histogram ${currHist.toFixed(4)})`,
          strength: Math.abs(currHist),
        });
      }

      if (prevHist >= 0 && currHist < 0) {
        signals.push({
          type: 'SELL',
          bar: bars[i],
          barIndex: i,
          reason: `MACD bearish crossover (histogram ${currHist.toFixed(4)})`,
          strength: Math.abs(currHist),
        });
      }
    }

    return signals;
  },
};

// ────────────────────────────────────────────────────────────────
// 4. MA Crossover (Golden Cross / Death Cross)
// ────────────────────────────────────────────────────────────────

export const maCrossStrategy: StrategyDefinition = {
  id: 'ma-crossover',
  name: 'MA Crossover',
  description:
    'Buys when the fast moving average crosses above the slow moving average (golden cross) and sells when it crosses below (death cross). A foundational trend-following strategy.',
  category: 'Trend Following',

  paramDefs: [
    { name: 'fastPeriod', label: 'Fast MA Period', defaultValue: 20, min: 5, max: 100, step: 1, description: 'Period for the fast simple moving average' },
    { name: 'slowPeriod', label: 'Slow MA Period', defaultValue: 50, min: 20, max: 200, step: 1, description: 'Period for the slow simple moving average' },
  ],

  defaultParams: { fastPeriod: 20, slowPeriod: 50 },

  generate(bars: OHLCVBar[], params: Record<string, number>): StrategySignal[] {
    const fastPeriod = params.fastPeriod ?? 20;
    const slowPeriod = params.slowPeriod ?? 50;

    const closes = bars.map((b) => b.close);
    const fastMA = sma(closes, fastPeriod);
    const slowMA = sma(closes, slowPeriod);

    const signals: StrategySignal[] = [];

    for (let i = 1; i < bars.length; i++) {
      const prevFast = fastMA[i - 1];
      const currFast = fastMA[i];
      const prevSlow = slowMA[i - 1];
      const currSlow = slowMA[i];

      if (!isValid(prevFast) || !isValid(currFast) || !isValid(prevSlow) || !isValid(currSlow)) {
        continue;
      }

      if (prevFast <= prevSlow && currFast > currSlow) {
        signals.push({
          type: 'BUY',
          bar: bars[i],
          barIndex: i,
          reason: `Golden cross (fast ${currFast.toFixed(2)} > slow ${currSlow.toFixed(2)})`,
          strength: (currFast - currSlow) / currSlow,
        });
      }

      if (prevFast >= prevSlow && currFast < currSlow) {
        signals.push({
          type: 'SELL',
          bar: bars[i],
          barIndex: i,
          reason: `Death cross (fast ${currFast.toFixed(2)} < slow ${currSlow.toFixed(2)})`,
          strength: (currSlow - currFast) / currSlow,
        });
      }
    }

    return signals;
  },
};

// ────────────────────────────────────────────────────────────────
// 5. ATR Trend Filter
// ────────────────────────────────────────────────────────────────

export const atrTrendStrategy: StrategyDefinition = {
  id: 'atr-trend',
  name: 'ATR Trend Filter',
  description:
    'Long only when price is above the trend MA. Buys on pullbacks where the low is within a specified ATR multiple of the close, then sells when price closes below the trend MA.',
  category: 'Trend Following',

  paramDefs: [
    { name: 'maPeriod', label: 'Trend MA Period', defaultValue: 200, min: 50, max: 300, step: 10, description: 'Period for the trend-determining simple moving average' },
    { name: 'atrPeriod', label: 'ATR Period', defaultValue: 14, min: 5, max: 30, step: 1, description: 'Period for the Average True Range calculation' },
    { name: 'pullbackAtr', label: 'Pullback ATR Multiple', defaultValue: 1.5, min: 0.5, max: 3.0, step: 0.1, description: 'ATR multiple defining a pullback zone from the close' },
  ],

  defaultParams: { maPeriod: 200, atrPeriod: 14, pullbackAtr: 1.5 },

  generate(bars: OHLCVBar[], params: Record<string, number>): StrategySignal[] {
    const maPeriod = params.maPeriod ?? 200;
    const atrPeriod = params.atrPeriod ?? 14;
    const pullbackAtr = params.pullbackAtr ?? 1.5;

    const closes = bars.map((b) => b.close);
    const trendMA = sma(closes, maPeriod);
    const atrValues = atr(bars, atrPeriod);

    const signals: StrategySignal[] = [];

    for (let i = 1; i < bars.length; i++) {
      const currMA = trendMA[i];
      const currAtr = atrValues[i];

      if (!isValid(currMA) || !isValid(currAtr)) continue;

      const currClose = closes[i];
      const currLow = bars[i].low;
      const aboveTrend = currClose > currMA;
      const pullbackLevel = currClose - pullbackAtr * currAtr;
      const isPullback = currLow <= pullbackLevel;

      const prevMA = trendMA[i - 1];
      const prevAtr = atrValues[i - 1];
      if (isValid(prevMA) && isValid(prevAtr)) {
        const prevAboveTrend = closes[i - 1] > prevMA;
        const prevPullbackLevel = closes[i - 1] - pullbackAtr * prevAtr;
        const prevIsPullback = bars[i - 1].low <= prevPullbackLevel;

        if (aboveTrend && isPullback && !(prevAboveTrend && prevIsPullback)) {
          signals.push({
            type: 'BUY',
            bar: bars[i],
            barIndex: i,
            reason: `ATR pullback above trend (close ${currClose.toFixed(2)} > MA ${currMA.toFixed(2)})`,
            strength: (currClose - currLow) / (pullbackAtr * currAtr),
          });
        }
      }

      if (isValid(prevMA)) {
        const prevClose = closes[i - 1];
        if (prevClose >= prevMA && currClose < currMA) {
          signals.push({
            type: 'SELL',
            bar: bars[i],
            barIndex: i,
            reason: `Close crossed below trend MA (${currClose.toFixed(2)} < ${currMA.toFixed(2)})`,
            strength: (currMA - currClose) / currAtr,
          });
        }
      }
    }

    return signals;
  },
};

// ────────────────────────────────────────────────────────────────
// 6. Momentum Breakout (NEW)
// ────────────────────────────────────────────────────────────────

export const momentumStrategy: StrategyDefinition = {
  id: 'momentum-breakout',
  name: 'Momentum Breakout',
  description:
    'Buys when price breaks above the highest high of the last N days (new high), and sells when price breaks below the lowest low. A classic breakout/momentum strategy.',
  category: 'Trend Following',

  paramDefs: [
    { name: 'lookback', label: 'Lookback Period', defaultValue: 20, min: 5, max: 100, step: 1, description: 'Number of bars to look back for the highest high / lowest low' },
  ],

  defaultParams: { lookback: 20 },

  generate(bars: OHLCVBar[], params: Record<string, number>): StrategySignal[] {
    const lookback = params.lookback ?? 20;
    const signals: StrategySignal[] = [];

    for (let i = lookback; i < bars.length; i++) {
      let highestHigh = -Infinity;
      let lowestLow = Infinity;
      for (let j = i - lookback; j < i; j++) {
        if (bars[j].high > highestHigh) highestHigh = bars[j].high;
        if (bars[j].low < lowestLow) lowestLow = bars[j].low;
      }

      const currClose = bars[i].close;

      // Buy: close breaks above the highest high of the lookback period
      if (currClose > highestHigh) {
        signals.push({
          type: 'BUY',
          bar: bars[i],
          barIndex: i,
          reason: `New ${lookback}-day high breakout (${currClose.toFixed(2)} > ${highestHigh.toFixed(2)})`,
          strength: (currClose - highestHigh) / highestHigh,
        });
      }

      // Sell: close breaks below the lowest low of the lookback period
      if (currClose < lowestLow) {
        signals.push({
          type: 'SELL',
          bar: bars[i],
          barIndex: i,
          reason: `New ${lookback}-day low breakdown (${currClose.toFixed(2)} < ${lowestLow.toFixed(2)})`,
          strength: (lowestLow - currClose) / lowestLow,
        });
      }
    }

    return signals;
  },
};

// ────────────────────────────────────────────────────────────────
// 7. Volatility Squeeze Breakout (NEW)
// ────────────────────────────────────────────────────────────────

export const volatilityBreakoutStrategy: StrategyDefinition = {
  id: 'volatility-breakout',
  name: 'Volatility Breakout',
  description:
    'Detects volatility squeeze (BB inside Keltner Channel) and trades the breakout direction. Buys when squeeze releases with upward momentum, sells on downward release.',
  category: 'Momentum',

  paramDefs: [
    { name: 'bbPeriod', label: 'BB Period', defaultValue: 20, min: 10, max: 50, step: 1, description: 'Bollinger Band period' },
    { name: 'bbStd', label: 'BB StdDev', defaultValue: 2.0, min: 1.0, max: 3.0, step: 0.1, description: 'Bollinger Band standard deviation multiplier' },
    { name: 'atrPeriod', label: 'ATR Period', defaultValue: 20, min: 5, max: 50, step: 1, description: 'ATR period for Keltner Channel' },
    { name: 'kcMult', label: 'KC Multiplier', defaultValue: 1.5, min: 0.5, max: 3.0, step: 0.1, description: 'Keltner Channel ATR multiplier' },
  ],

  defaultParams: { bbPeriod: 20, bbStd: 2.0, atrPeriod: 20, kcMult: 1.5 },

  generate(bars: OHLCVBar[], params: Record<string, number>): StrategySignal[] {
    const bbPeriod = params.bbPeriod ?? 20;
    const bbStd = params.bbStd ?? 2.0;
    const atrPeriod = params.atrPeriod ?? 20;
    const kcMult = params.kcMult ?? 1.5;

    const closes = bars.map((b) => b.close);
    const bb = bollingerBands(closes, bbPeriod, bbStd);
    const middleEma = sma(closes, atrPeriod); // EMA-like for KC middle
    const atrVals = atr(bars, atrPeriod);

    const signals: StrategySignal[] = [];
    let prevSqueeze = false;

    for (let i = 1; i < bars.length; i++) {
      if (!isValid(bb.lower[i]) || !isValid(bb.upper[i]) || !isValid(atrVals[i]) || !isValid(middleEma[i])) continue;

      const kcUpper = middleEma[i] + kcMult * atrVals[i];
      const kcLower = middleEma[i] - kcMult * atrVals[i];

      // Squeeze: BB inside KC
      const isSqueeze = bb.lower[i] >= kcLower && bb.upper[i] <= kcUpper;

      // Detect squeeze release
      if (prevSqueeze && !isSqueeze) {
        // Breakout direction: close relative to middle
        if (closes[i] > middleEma[i]) {
          signals.push({
            type: 'BUY',
            bar: bars[i],
            barIndex: i,
            reason: `Volatility squeeze breakout upward (${closes[i].toFixed(2)} > middle ${middleEma[i].toFixed(2)})`,
            strength: (closes[i] - middleEma[i]) / atrVals[i],
          });
        } else if (closes[i] < middleEma[i]) {
          signals.push({
            type: 'SELL',
            bar: bars[i],
            barIndex: i,
            reason: `Volatility squeeze breakout downward (${closes[i].toFixed(2)} < middle ${middleEma[i].toFixed(2)})`,
            strength: (middleEma[i] - closes[i]) / atrVals[i],
          });
        }
      }

      prevSqueeze = isSqueeze;
    }

    return signals;
  },
};

// ────────────────────────────────────────────────────────────────
// 8. Pairs Trading / Z-Score Mean Reversion (NEW)
// ────────────────────────────────────────────────────────────────

export const pairsTradingStrategy: StrategyDefinition = {
  id: 'pairs-zscore',
  name: 'Pairs Z-Score',
  description:
    'Simple mean-reversion using Z-score of price. Buys when Z-score drops below a negative threshold (oversold), sells when Z-score rises above a positive threshold (overbought).',
  category: 'Mean Reversion',

  paramDefs: [
    { name: 'period', label: 'Z-Score Period', defaultValue: 20, min: 5, max: 100, step: 1, description: 'Rolling window for Z-score calculation' },
    { name: 'entryZ', label: 'Entry Z-Score', defaultValue: 2.0, min: 1.0, max: 3.5, step: 0.1, description: 'Z-score threshold for entry (absolute value)' },
    { name: 'exitZ', label: 'Exit Z-Score', defaultValue: 0.5, min: 0.0, max: 1.5, step: 0.1, description: 'Z-score threshold for exit (absolute value)' },
  ],

  defaultParams: { period: 20, entryZ: 2.0, exitZ: 0.5 },

  generate(bars: OHLCVBar[], params: Record<string, number>): StrategySignal[] {
    const period = params.period ?? 20;
    const entryZ = params.entryZ ?? 2.0;
    const exitZ = params.exitZ ?? 0.5;

    const closes = bars.map((b) => b.close);
    const zValues = zScore(closes, period);

    const signals: StrategySignal[] = [];

    for (let i = 1; i < bars.length; i++) {
      const prevZ = zValues[i - 1];
      const currZ = zValues[i];

      if (!isValid(prevZ) || !isValid(currZ)) continue;

      // Buy: Z-score crosses below -entryZ (oversold)
      if (prevZ >= -entryZ && currZ < -entryZ) {
        signals.push({
          type: 'BUY',
          bar: bars[i],
          barIndex: i,
          reason: `Z-score crossed below ${-entryZ} (${currZ.toFixed(2)})`,
          strength: Math.abs(currZ + entryZ) / entryZ,
        });
      }

      // Exit long: Z-score returns to near zero (crosses above -exitZ)
      if (prevZ < -exitZ && currZ >= -exitZ) {
        signals.push({
          type: 'EXIT_LONG',
          bar: bars[i],
          barIndex: i,
          reason: `Z-score returned to neutral (${currZ.toFixed(2)})`,
          strength: Math.abs(currZ + exitZ) / exitZ,
        });
      }

      // Sell: Z-score crosses above +entryZ (overbought)
      if (prevZ <= entryZ && currZ > entryZ) {
        signals.push({
          type: 'SELL',
          bar: bars[i],
          barIndex: i,
          reason: `Z-score crossed above ${entryZ} (${currZ.toFixed(2)})`,
          strength: Math.abs(currZ - entryZ) / entryZ,
        });
      }

      // Exit short: Z-score returns to near zero (crosses below +exitZ)
      if (prevZ > exitZ && currZ <= exitZ) {
        signals.push({
          type: 'EXIT_SHORT',
          bar: bars[i],
          barIndex: i,
          reason: `Z-score returned to neutral (${currZ.toFixed(2)})`,
          strength: Math.abs(currZ - exitZ) / exitZ,
        });
      }
    }

    return signals;
  },
};

// ────────────────────────────────────────────────────────────────
// 9. SAR Flip + Squeeze Release + EMA200 Trend Filter (NEW)
// ────────────────────────────────────────────────────────────────

export const sarSqueezeEmaStrategy: StrategyDefinition = {
  id: 'sar-squeeze-ema',
  name: 'SAR Flip + Squeeze Release + EMA200',
  description:
    'Volatility compression (squeeze) followed by Parabolic SAR flip in direction of EMA200 trend. Entry requires price > EMA200 + squeeze release + SAR below price. Uses SAR as adaptive trailing stop. Exit on SAR flip above price, EMA200 break, or max-hold period.',
  category: 'Trend Following',

  paramDefs: [
    { name: 'emaPeriod', label: 'EMA Period', defaultValue: 200, min: 100, max: 300, step: 10, description: 'Long-term EMA period for trend filter (uptrend confirmation)' },
    { name: 'sarAfStart', label: 'SAR AF Start', defaultValue: 0.02, min: 0.01, max: 0.05, step: 0.01, description: 'Starting acceleration factor for Parabolic SAR' },
    { name: 'sarAfMax', label: 'SAR AF Max', defaultValue: 0.2, min: 0.1, max: 0.3, step: 0.05, description: 'Maximum acceleration factor for Parabolic SAR' },
    { name: 'bbPeriod', label: 'BB Period', defaultValue: 20, min: 10, max: 50, step: 5, description: 'Bollinger Band period for squeeze detection' },
    { name: 'bbStd', label: 'BB StdDev', defaultValue: 2.0, min: 1.0, max: 3.0, step: 0.5, description: 'Bollinger Band standard deviation multiplier' },
    { name: 'kcPeriod', label: 'KC Period', defaultValue: 20, min: 10, max: 50, step: 5, description: 'Keltner Channel period (ATR + EMA middle)' },
    { name: 'kcMult', label: 'KC Multiplier', defaultValue: 1.5, min: 0.5, max: 3.0, step: 0.5, description: 'Keltner Channel ATR multiplier' },
    { name: 'maxHoldBars', label: 'Max Hold Bars', defaultValue: 60, min: 30, max: 100, step: 10, description: 'Maximum bars to hold a position before forced exit' },
  ],

  defaultParams: {
    emaPeriod: 200,
    sarAfStart: 0.02,
    sarAfMax: 0.2,
    bbPeriod: 20,
    bbStd: 2.0,
    kcPeriod: 20,
    kcMult: 1.5,
    maxHoldBars: 60,
  },

  preferredTimeframe: '1d',

  generate(bars: OHLCVBar[], params: Record<string, number>): StrategySignal[] {
    const emaPeriod = params.emaPeriod ?? 200;
    const sarAfStart = params.sarAfStart ?? 0.02;
    const sarAfMax = params.sarAfMax ?? 0.2;
    const bbPeriod = params.bbPeriod ?? 20;
    const bbStd = params.bbStd ?? 2.0;
    const kcPeriod = params.kcPeriod ?? 20;
    const kcMult = params.kcMult ?? 1.5;
    const maxHold = params.maxHoldBars ?? 60;

    const closes = bars.map((b) => b.close);

    // Compute indicators (all causal — no look-ahead)
    const emaVals = ema(closes, emaPeriod);
    const sarResult = parabolicSar(bars, sarAfStart, sarAfMax);
    const sarVals = sarResult.sar;
    const bb = bollingerBands(closes, bbPeriod, bbStd);
    const atrVals = atr(bars, kcPeriod);
    const kcEma = ema(closes, kcPeriod);

    const signals: StrategySignal[] = [];

    // Track position state across the loop (long-only strategy)
    let position: 0 | 1 = 0; // 0 = flat, 1 = long
    let barsHeld = 0;
    let prevSqueeze = false;

    for (let i = 1; i < bars.length; i++) {
      // Skip if key indicators not ready
      if (!isValid(emaVals[i]) || !isValid(sarVals[i]) || !isValid(bb.upper[i])
          || !isValid(bb.lower[i]) || !isValid(atrVals[i]) || !isValid(kcEma[i])) {
        prevSqueeze = false;
        continue;
      }

      // Keltner Channel bounds
      const kcUpper = kcEma[i] + kcMult * atrVals[i];
      const kcLower = kcEma[i] - kcMult * atrVals[i];

      // Squeeze detection: BB inside KC
      const isSqueeze = bb.lower[i] > kcLower && bb.upper[i] < kcUpper;
      const squeezeReleased = !isSqueeze && prevSqueeze;

      const c = closes[i];

      // ── EXIT LOGIC (check first when in position) ──
      if (position === 1) {
        barsHeld += 1;

        let exitReason: string | null = null;
        let exitStrength = 0;

        // Exit: SAR flips above price (trailing stop hit)
        if (sarVals[i] > c) {
          exitReason = `SAR flipped above price (${sarVals[i].toFixed(2)} > ${c.toFixed(2)}) — trailing stop`;
          exitStrength = (sarVals[i] - c) / atrVals[i];
        }
        // Exit: Price below EMA200 (trend broken)
        else if (c < emaVals[i]) {
          exitReason = `Price broke below EMA${emaPeriod} (${c.toFixed(2)} < ${emaVals[i].toFixed(2)})`;
          exitStrength = (emaVals[i] - c) / atrVals[i];
        }
        // Exit: Max hold period exceeded
        else if (barsHeld >= maxHold) {
          exitReason = `Max hold period reached (${barsHeld} bars)`;
          exitStrength = 0.5;
        }

        if (exitReason) {
          signals.push({
            type: 'SELL',
            bar: bars[i],
            barIndex: i,
            reason: exitReason,
            strength: exitStrength,
          });
          position = 0;
          barsHeld = 0;
        }
      }

      // ── ENTRY LOGIC (only when flat) ──
      if (position === 0) {
        // All 3 entry conditions must be met:
        //   1. Price above EMA200 (uptrend)
        //   2. Squeeze just released (volatility expansion)
        //   3. SAR below price (bullish — no immediate resistance)
        if (c > emaVals[i] && squeezeReleased && sarVals[i] < c) {
          const strength = Math.min(1, (c - kcEma[i]) / atrVals[i]);
          signals.push({
            type: 'BUY',
            bar: bars[i],
            barIndex: i,
            reason: `Squeeze release above EMA${emaPeriod} (SAR ${sarVals[i].toFixed(2)} < close ${c.toFixed(2)})`,
            strength,
          });
          position = 1;
          barsHeld = 0;
        }
      }

      prevSqueeze = isSqueeze;
    }

    return signals;
  },
};
