import type { BacktestConfig } from '@/lib/backtest/types';

/**
 * Extracts a BacktestConfig from a request body that may be in either:
 * 1. Flat format: { strategyId, symbol, startDate, ... } (what panels send)
 * 2. Nested format: { config: { strategyId, symbol, ... } } (what some APIs expect)
 *
 * Returns a normalized BacktestConfig object.
 */
export function extractBacktestConfig(body: any): BacktestConfig {
  // If body.config exists and has strategyId, use it as the base
  const base = body.config && typeof body.config === 'object' && body.config.strategyId
    ? body.config
    : body;

  return {
    strategyId: base.strategyId,
    symbol: base.symbol,
    startDate: base.startDate,
    endDate: base.endDate,
    initialCapital: base.initialCapital,
    commissionPerTrade: base.commissionPerTrade,
    slippagePct: base.slippagePct,
    positionSizePct: base.positionSizePct,
    riskPerTradePct: base.riskPerTradePct,
    stopLossPct: base.stopLossPct,
    takeProfitR: base.takeProfitR,
    strategyParams: base.strategyParams,
    bars: base.bars,
    timeframe: base.timeframe,
    dataSource: base.dataSource,
    preFetchedBars: base.preFetchedBars,
  };
}
