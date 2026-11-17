// ============================================================
// QuantForge – Backtest Replay
// Step-by-step replay of a backtest for visualization
// ============================================================

import type {
  BacktestConfig,
  OHLCVBar,
  Position,
  ReplayStep,
  StrategySignal,
} from '@/lib/backtest/types';

import { getStrategyById } from '@/lib/strategies/registry';
import { getSymbolData } from '@/lib/backtest/data';
import { sma, rsi, macd, bollingerBands, atr, stochastic, adx, stddev, isValid } from '@/lib/indicators';

// ── Indicator computation for replay ─────────────────────────

function computeIndicators(
  bars: OHLCVBar[],
  strategyId: string,
  params: Record<string, number>,
): Record<string, number[]> {
  const closes = bars.map((b) => b.close);
  const indicators: Record<string, number[]> = {};

  // Always compute common indicators
  const sma20 = sma(closes, 20);
  const sma50 = sma(closes, 50);
  indicators['sma_20'] = sma20;
  indicators['sma_50'] = sma50;

  // Strategy-specific indicators
  switch (strategyId) {
    case 'rsi-mean-reversion': {
      const period = params.period ?? 14;
      indicators[`rsi_${period}`] = rsi(closes, period);
      break;
    }
    case 'bollinger-mean-reversion': {
      const period = params.period ?? 20;
      const stdDev = params.stdDev ?? 2.0;
      const bb = bollingerBands(closes, period, stdDev);
      indicators['bb_upper'] = bb.upper;
      indicators['bb_middle'] = bb.middle;
      indicators['bb_lower'] = bb.lower;
      break;
    }
    case 'macd-crossover': {
      const fast = params.fast ?? 12;
      const slow = params.slow ?? 26;
      const signal = params.signal ?? 9;
      const m = macd(closes, fast, slow, signal);
      indicators['macd_line'] = m.macdLine;
      indicators['macd_signal'] = m.signalLine;
      indicators['macd_hist'] = m.histogram;
      break;
    }
    case 'ma-crossover': {
      const fastPeriod = params.fastPeriod ?? 20;
      const slowPeriod = params.slowPeriod ?? 50;
      indicators[`sma_fast`] = sma(closes, fastPeriod);
      indicators[`sma_slow`] = sma(closes, slowPeriod);
      break;
    }
    case 'atr-trend': {
      const maPeriod = params.maPeriod ?? 200;
      const atrPeriod = params.atrPeriod ?? 14;
      indicators[`sma_${maPeriod}`] = sma(closes, maPeriod);
      indicators[`atr_${atrPeriod}`] = atr(bars, atrPeriod);
      break;
    }
    case 'momentum-breakout': {
      // No complex indicators needed, compute Donchian-like
      break;
    }
    case 'volatility-breakout': {
      const bbPeriod = params.bbPeriod ?? 20;
      const bbStd = params.bbStd ?? 2.0;
      const bb = bollingerBands(closes, bbPeriod, bbStd);
      indicators['bb_upper'] = bb.upper;
      indicators['bb_middle'] = bb.middle;
      indicators['bb_lower'] = bb.lower;
      const atrPeriod = params.atrPeriod ?? 20;
      indicators[`atr_${atrPeriod}`] = atr(bars, atrPeriod);
      break;
    }
    case 'pairs-zscore': {
      const period = params.period ?? 20;
      // Compute rolling z-score
      const mean = sma(closes, period);
      const sd = stddev(closes, period);
      const zScore = closes.map((c, i) => {
        if (isValid(mean[i]) && isValid(sd[i]) && sd[i] !== 0) {
          return (c - mean[i]) / sd[i];
        }
        return NaN;
      });
      indicators['zscore'] = zScore;
      break;
    }
    default: {
      // Compute RSI as fallback
      indicators['rsi_14'] = rsi(closes, 14);
    }
  }

  return indicators;
}

// ── Main Replay Generator ────────────────────────────────────

/**
 * Generate step-by-step replay data for a backtest.
 * For each bar, records: barIndex, bar, signal (if any), position state,
 * equity, drawdown, and indicator values relevant to the strategy.
 *
 * Honors `config.preFetchedBars` (real bars from Alpaca / yfinance / MT5)
 * when provided — otherwise falls back to the synthetic data generator.
 */
export function generateReplaySteps(config: BacktestConfig): ReplayStep[] {
  const strategy = getStrategyById(config.strategyId);
  if (!strategy) {
    throw new Error(`Strategy not found: ${config.strategyId}`);
  }

  // Get data — prefer pre-fetched real bars, fall back to synthetic generator.
  let bars: OHLCVBar[];
  if (config.preFetchedBars && config.preFetchedBars.length > 0) {
    bars = config.preFetchedBars.filter(
      (b) => b.date >= config.startDate && b.date <= config.endDate,
    );
    console.log(`[Replay] Using ${bars.length} pre-fetched bars (out of ${config.preFetchedBars.length})`);
  } else {
    const allBars = getSymbolData(config.symbol);
    bars = allBars.filter(
      (b) => b.date >= config.startDate && b.date <= config.endDate,
    );
  }

  if (bars.length < 2) return [];

  // Compute indicators for all bars
  const indicators = computeIndicators(bars, config.strategyId, config.strategyParams ?? {});

  // Generate signals
  const signalMap = new Map<number, StrategySignal[]>();
  for (let i = 0; i < bars.length; i++) {
    const visibleBars = bars.slice(0, i + 1);
    const signals = strategy.generate(visibleBars, config.strategyParams ?? {});
    for (const sig of signals) {
      if (sig.barIndex === i) {
        const existing = signalMap.get(i) ?? [];
        existing.push(sig);
        signalMap.set(i, existing);
      }
    }
  }

  // Simulate and record each step
  const steps: ReplayStep[] = [];
  let cash = config.initialCapital ?? 0;
  let position: Position | null = null;
  let peak = config.initialCapital ?? 0;

  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i];
    const signals = signalMap.get(i) ?? [];
    const signal = signals.length > 0 ? signals[0] : null;

    // Process exits
    if (position) {
      const exitSignal = signals.find((s) => {
        if (position!.direction === 'long') return s.type === 'SELL' || s.type === 'EXIT_LONG';
        return s.type === 'BUY' || s.type === 'EXIT_SHORT';
      });

      if (exitSignal) {
        const isLong = position.direction === 'long';
        const fillPrice = isLong
          ? bar.close * (1 - (config.slippagePct ?? 0))
          : bar.close * (1 + (config.slippagePct ?? 0));
        const grossPnl = isLong
          ? (fillPrice - position.entryPrice) * position.quantity
          : (position.entryPrice - fillPrice) * position.quantity;
        const slippageCost = position.quantity * bar.close * (config.slippagePct ?? 0);
        const commission = config.commissionPerTrade ?? 0;
        const netPnl = grossPnl - commission - slippageCost;

        if (isLong) {
          cash += position.quantity * fillPrice - commission - slippageCost;
        } else {
          cash += position.quantity * position.entryPrice + netPnl;
        }
        position = null;
      }
    }

    // Process entries
    if (!position) {
      const entrySignal = signals.find((s) => s.type === 'BUY' || s.type === 'SELL');
      if (entrySignal) {
        const direction: 'long' | 'short' = entrySignal.type === 'BUY' ? 'long' : 'short';
        const fillPrice = direction === 'long'
          ? bar.close * (1 + (config.slippagePct ?? 0))
          : bar.close * (1 - (config.slippagePct ?? 0));
        const positionSize = cash * ((config.positionSizePct ?? 0) / 100);
        const quantity = positionSize / fillPrice;
        const commission = config.commissionPerTrade ?? 0;

        if (direction === 'long') {
          cash -= quantity * fillPrice + commission;
        } else {
          cash += quantity * fillPrice - commission;
        }

        position = {
          direction,
          entryPrice: fillPrice,
          entryDate: bar.date,
          entryBarIndex: i,
          quantity,
          entryReason: entrySignal.reason,
        };
      }
    }

    // Calculate equity
    const marketValue = position
      ? position.direction === 'long'
        ? position.quantity * bar.close
        : position.quantity * (2 * position.entryPrice - bar.close)
      : 0;
    const equity = cash + marketValue;

    peak = Math.max(peak, equity);
    const drawdown = peak - equity;

    // Build indicator values for this bar
    const indicatorValues: Record<string, number> = {};
    for (const [key, values] of Object.entries(indicators)) {
      if (i < values.length) {
        const val = values[i];
        indicatorValues[key] = isValid(val) ? val : NaN;
      }
    }

    steps.push({
      barIndex: i,
      bar,
      signal,
      position: position ? { ...position } : null,
      equity,
      drawdown,
      indicators: indicatorValues,
    });
  }

  return steps;
}
