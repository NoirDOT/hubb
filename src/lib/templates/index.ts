// ============================================================
// QuantForge – Strategy Template Library
// 15+ pre-built strategy templates with code and parameters
// ============================================================

export interface StrategyTemplate {
  id: string;
  name: string;
  description: string;
  category: string;
  code: string;
  paramsJson: string;
}

export const STRATEGY_TEMPLATES: StrategyTemplate[] = [
  {
    id: 'tpl-rsi-mean-reversion',
    name: 'RSI Mean Reversion',
    description: 'Buy when RSI crosses below oversold, sell when RSI crosses above overbought',
    category: 'Mean Reversion',
    code: `// RSI Mean Reversion Strategy
// Buy when RSI < oversold, Sell when RSI > overbought
const rsiValues = rsi(closes, period);
if (prevRsi >= oversold && currRsi < oversold) signal('BUY');
if (prevRsi <= overbought && currRsi > overbought) signal('SELL');`,
    paramsJson: '{"period":14,"oversold":30,"overbought":70}',
  },
  {
    id: 'tpl-bollinger-breakout',
    name: 'Bollinger Breakout',
    description: 'Buy when price breaks above upper BB, sell when price breaks below lower BB',
    category: 'Mean Reversion',
    code: `// Bollinger Bands Strategy
const bb = bollingerBands(closes, period, stdDev);
if (close > bb.upper) signal('BUY');
if (close < bb.lower) signal('SELL');`,
    paramsJson: '{"period":20,"stdDev":2.0}',
  },
  {
    id: 'tpl-pairs-trading',
    name: 'Pairs Trading (Z-Score)',
    description: 'Trade Z-score extremes for mean reversion. Buy below -2σ, sell above +2σ',
    category: 'Mean Reversion',
    code: `// Pairs / Z-Score Mean Reversion
const z = zScore(closes, period);
if (z < -entryZ) signal('BUY');
if (z > entryZ) signal('SELL');`,
    paramsJson: '{"period":20,"entryZ":2.0,"exitZ":0.5}',
  },
  {
    id: 'tpl-momentum',
    name: 'Momentum Breakout',
    description: 'Buy on new N-day highs, sell on new N-day lows',
    category: 'Trend Following',
    code: `// Momentum Breakout
const highestHigh = Math.max(...bars.slice(i-lookback, i).map(b => b.high));
const lowestLow = Math.min(...bars.slice(i-lookback, i).map(b => b.low));
if (close > highestHigh) signal('BUY');
if (close < lowestLow) signal('SELL');`,
    paramsJson: '{"lookback":20}',
  },
  {
    id: 'tpl-volatility-breakout',
    name: 'Volatility Squeeze Breakout',
    description: 'Detect BB/KC squeeze and trade the breakout direction',
    category: 'Momentum',
    code: `// Volatility Breakout (TTM Squeeze)
const bb = bollingerBands(closes, bbPeriod, bbStd);
const kcUpper = sma(close, atrPeriod) + kcMult * atr(bars, atrPeriod);
const kcLower = sma(close, atrPeriod) - kcMult * atr(bars, atrPeriod);
const squeeze = bb.lower >= kcLower && bb.upper <= kcUpper;
if (prevSqueeze && !squeeze && close > middle) signal('BUY');`,
    paramsJson: '{"bbPeriod":20,"bbStd":2.0,"atrPeriod":20,"kcMult":1.5}',
  },
  {
    id: 'tpl-macd',
    name: 'MACD Crossover',
    description: 'Buy on bullish MACD crossover, sell on bearish crossover',
    category: 'Trend Following',
    code: `// MACD Crossover
const {macdLine, signalLine, histogram} = macd(closes, fast, slow, signal);
if (prevHist <= 0 && currHist > 0) signal('BUY');
if (prevHist >= 0 && currHist < 0) signal('SELL');`,
    paramsJson: '{"fast":12,"slow":26,"signal":9}',
  },
  {
    id: 'tpl-mean-reversion-zscore',
    name: 'Mean Reversion Z-Score',
    description: 'Classic Z-score mean reversion with configurable entry/exit thresholds',
    category: 'Mean Reversion',
    code: `// Z-Score Mean Reversion
const z = zScore(closes, period);
if (z < -entryZ) signal('BUY');
if (z > entryZ) signal('SELL');
if (z > -exitZ) signal('EXIT_LONG');
if (z < exitZ) signal('EXIT_SHORT');`,
    paramsJson: '{"period":20,"entryZ":2.0,"exitZ":0.5}',
  },
  {
    id: 'tpl-ma-crossover',
    name: 'MA Crossover',
    description: 'Golden cross / death cross using fast and slow moving averages',
    category: 'Trend Following',
    code: `// MA Crossover
const fastMA = sma(closes, fastPeriod);
const slowMA = sma(closes, slowPeriod);
if (prevFast <= prevSlow && currFast > currSlow) signal('BUY');
if (prevFast >= prevSlow && currFast < currSlow) signal('SELL');`,
    paramsJson: '{"fastPeriod":20,"slowPeriod":50}',
  },
  {
    id: 'tpl-atr-trend',
    name: 'ATR Trend Filter',
    description: 'Buy pullbacks above trend MA, sell when price drops below trend MA',
    category: 'Trend Following',
    code: `// ATR Trend Filter
const trendMA = sma(closes, maPeriod);
const atrVal = atr(bars, atrPeriod);
const pullbackLevel = close - pullbackAtr * atrVal;
if (close > trendMA && low <= pullbackLevel) signal('BUY');
if (close < trendMA) signal('SELL');`,
    paramsJson: '{"maPeriod":200,"atrPeriod":14,"pullbackAtr":1.5}',
  },
  {
    id: 'tpl-supertrend',
    name: 'Supertrend',
    description: 'Follow supertrend indicator for trend direction changes',
    category: 'Trend Following',
    code: `// Supertrend Strategy
const st = supertrend(bars, period, multiplier);
if (close > st[i] && close[i-1] <= st[i-1]) signal('BUY');
if (close < st[i] && close[i-1] >= st[i-1]) signal('SELL');`,
    paramsJson: '{"period":10,"multiplier":3.0}',
  },
  {
    id: 'tpl-stochastic',
    name: 'Stochastic Oscillator',
    description: 'Buy on %K crossing above %D in oversold zone, sell on cross below in overbought',
    category: 'Mean Reversion',
    code: `// Stochastic Oscillator
const {k, d} = stochastic(bars, kPeriod, dPeriod);
if (prevK < prevD && currK > currD && currK < 20) signal('BUY');
if (prevK > prevD && currK < currD && currK > 80) signal('SELL');`,
    paramsJson: '{"kPeriod":14,"dPeriod":3}',
  },
  {
    id: 'tpl-donchian-breakout',
    name: 'Donchian Breakout',
    description: 'Buy on breakout above upper Donchian channel, sell on breakdown below lower',
    category: 'Trend Following',
    code: `// Donchian Breakout
const {upper, lower} = donchian(bars, period);
if (close > upper[i-1]) signal('BUY');
if (close < lower[i-1]) signal('SELL');`,
    paramsJson: '{"period":20}',
  },
  {
    id: 'tpl-kama-crossover',
    name: 'KAMA Crossover',
    description: 'Buy when fast KAMA crosses above slow KAMA, sell on reverse cross',
    category: 'Trend Following',
    code: `// KAMA Crossover
const fastKAMA = kama(closes, fastPeriod, 2, 30);
const slowKAMA = kama(closes, slowPeriod, 2, 30);
if (prevFast <= prevSlow && currFast > currSlow) signal('BUY');
if (prevFast >= prevSlow && currFast < currSlow) signal('SELL');`,
    paramsJson: '{"fastPeriod":10,"slowPeriod":30}',
  },
  {
    id: 'tpl-adx-trend',
    name: 'ADX Trend',
    description: 'Trade with ADX trend strength and directional indicators',
    category: 'Trend Following',
    code: `// ADX Trend Strategy
const {adx, plusDI, minusDI} = adx(bars, period);
if (adx[i] > 25 && plusDI[i] > minusDI[i]) signal('BUY');
if (adx[i] > 25 && minusDI[i] > plusDI[i]) signal('SELL');
if (adx[i] < 20) signal('EXIT');`,
    paramsJson: '{"period":14}',
  },
  {
    id: 'tpl-multi-indicator',
    name: 'Multi-Indicator Confluence',
    description: 'Require 3+ indicators to align for entry signal',
    category: 'Confluence',
    code: `// Multi-Indicator Confluence
const rsiVal = rsi(closes, rsiPeriod)[i];
const macdHist = macd(closes, 12, 26, 9).histogram[i];
const sma50 = sma(closes, 50)[i];
let bullish = 0;
if (rsiVal < 40) bullish++;
if (macdHist > 0) bullish++;
if (close > sma50) bullish++;
if (bullish >= 3) signal('BUY');
let bearish = 0;
if (rsiVal > 60) bearish++;
if (macdHist < 0) bearish++;
if (close < sma50) bearish++;
if (bearish >= 3) signal('SELL');`,
    paramsJson: '{"rsiPeriod":14,"fastPeriod":20,"slowPeriod":50}',
  },
];
