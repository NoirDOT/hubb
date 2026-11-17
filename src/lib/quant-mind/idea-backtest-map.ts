// ─── Quant Mind ↔ QuantForge backtest bridge ───────────────────────────────
//
// The primary goal of Quant Mind is to harvest *backtestable* trading ideas
// from crawled articles. This module is the link: it maps a QmTradingIdea's
// metadata (idea_type, asset_classes, time_horizon) onto a concrete
// QuantForge backtest config (strategyId + symbol + timeframe) so the idea
// can be run through the event-driven engine in src/lib/backtest/engine.ts.
//
// The mapping is heuristic — ideas are free-text, strategies are code — so we
// pick the closest built-in strategy by category and annotate the reason so
// the UI can show *why* a given strategy was chosen. The user can always
// override the auto-selection in the backtest panel.

import type {
  AssetClass,
  IdeaType,
  QmTradingIdea,
  TimeHorizon,
} from "@/types/quant-mind";

// ─── Strategy catalog (must match src/lib/strategies/definitions.ts IDs) ────

export interface StrategyOption {
  id: string;
  name: string;
  category: string;
}

export const IDEA_BACKTEST_STRATEGIES: StrategyOption[] = [
  { id: "macd-crossover", name: "MACD Crossover", category: "Trend Following" },
  { id: "ma-crossover", name: "MA Crossover", category: "Trend Following" },
  { id: "atr-trend", name: "ATR Trend Filter", category: "Trend Following" },
  { id: "momentum-breakout", name: "Momentum Breakout", category: "Trend Following" },
  { id: "sar-squeeze-ema", name: "SAR Flip + Squeeze + EMA200", category: "Trend Following" },
  { id: "rsi-mean-reversion", name: "RSI Mean Reversion", category: "Mean Reversion" },
  { id: "bollinger-mean-reversion", name: "Bollinger Bands", category: "Mean Reversion" },
  { id: "pairs-zscore", name: "Pairs Z-Score", category: "Mean Reversion" },
  { id: "volatility-breakout", name: "Volatility Breakout", category: "Momentum" },
];

// ─── idea_type → strategyId heuristic ──────────────────────────────────────
//
// Idea types are semantic; strategies are mechanical. We pair them by the
// *kind of edge* the idea describes:
//   - strategy_hypothesis / market_structure → trend (the most common
//     "hypothesis" is a directional trend bias)
//   - market_anomaly / general_insight       → mean reversion (anomalies
//     are usually fades of extremes)
//   - factor_signal                          → momentum (factors cluster
//     around momentum/value, momentum is the cleaner backtest)
//   - risk_model                             → ATR trend (volatility-aware
//     trend following)
//   - execution_algo                         → volatility breakout
//     (execution edges are breakout-driven)

const IDEA_TYPE_TO_STRATEGY: Record<string, { id: string; reason: string }> = {
  strategy_hypothesis: {
    id: "macd-crossover",
    reason: "Strategy hypothesis → trend-following (MACD) as the default directional edge.",
  },
  market_structure: {
    id: "sar-squeeze-ema",
    reason: "Market structure → SAR/Squeeze/EMA200 detects structure shifts & trend alignment.",
  },
  market_anomaly: {
    id: "bollinger-mean-reversion",
    reason: "Market anomaly → Bollinger Bands fade statistical extremes (mean reversion).",
  },
  general_insight: {
    id: "rsi-mean-reversion",
    reason: "General insight → RSI mean reversion as a classic, broadly-applicable baseline.",
  },
  factor_signal: {
    id: "momentum-breakout",
    reason: "Factor signal → Momentum Breakout captures cross-sectional factor drift.",
  },
  risk_model: {
    id: "atr-trend",
    reason: "Risk model → ATR Trend Filter is volatility-aware trend following.",
  },
  execution_algo: {
    id: "volatility-breakout",
    reason: "Execution algo → Volatility Breakout models breakout-driven execution.",
  },
};

// ─── asset_class → canonical symbol (all verified in symbol-db.ts) ──────────

const ASSET_CLASS_TO_SYMBOL: Record<string, { symbol: string; name: string }> = {
  forex: { symbol: "EURUSD", name: "EUR/USD" },
  equities: { symbol: "AAPL", name: "Apple Inc." },
  crypto: { symbol: "BTCUSD", name: "Bitcoin / USD" },
  commodities: { symbol: "XAUUSD", name: "Gold / USD" },
  bonds: { symbol: "TLT", name: "20+ Yr Treasury Bond ETF" },
};

// ─── time_horizon → timeframe ───────────────────────────────────────────────

const TIME_HORIZON_TO_TIMEFRAME: Record<string, { timeframe: string; bars: number; reason: string }> = {
  intraday: { timeframe: "1h", bars: 1200, reason: "Intraday horizon → 1h bars (~6/day)." },
  swing: { timeframe: "1d", bars: 600, reason: "Swing horizon → daily bars (the engine default)." },
  position: { timeframe: "1w", bars: 400, reason: "Position horizon → weekly bars for long-duration holds." },
};

// ─── Resolved mapping (returned to UI + consumed by the API) ────────────────

export interface IdeaBacktestMapping {
  strategyId: string;
  strategyName: string;
  strategyCategory: string;
  symbol: string;
  symbolName: string;
  timeframe: string;
  bars: number;
  assetClass: AssetClass;
  reasons: string[];
}

export interface IdeaBacktestOverrides {
  strategyId?: string;
  symbol?: string;
  timeframe?: string;
  startDate?: string;
  endDate?: string;
  initialCapital?: number;
  bars?: number;
}

/**
 * Resolve a QmTradingIdea to a concrete backtest mapping.
 * User overrides (if any) take precedence over the heuristic defaults.
 */
export function resolveIdeaBacktestMapping(
  idea: QmTradingIdea,
  overrides?: IdeaBacktestOverrides,
): IdeaBacktestMapping {
  const reasons: string[] = [];

  // ── Strategy ──
  const heuristicStrategy = IDEA_TYPE_TO_STRATEGY[idea.idea_type ?? ""] ?? IDEA_TYPE_TO_STRATEGY.general_insight;
  const strategyId = overrides?.strategyId || heuristicStrategy.id;
  const strategyMeta = IDEA_BACKTEST_STRATEGIES.find((s) => s.id === strategyId);
  if (!overrides?.strategyId) {
    reasons.push(heuristicStrategy.reason);
  } else {
    reasons.push(`Strategy overridden by user → ${strategyMeta?.name ?? strategyId}.`);
  }

  // ── Symbol ──
  const assetClass: AssetClass = idea.asset_classes?.[0] ?? "equities";
  const heuristicSymbol = ASSET_CLASS_TO_SYMBOL[assetClass] ?? ASSET_CLASS_TO_SYMBOL.equities;
  const symbol = overrides?.symbol || heuristicSymbol.symbol;
  if (!overrides?.symbol) {
    reasons.push(`Asset class "${assetClass}" → ${heuristicSymbol.symbol} (${heuristicSymbol.name}).`);
  } else {
    reasons.push(`Symbol overridden by user → ${symbol}.`);
  }

  // ── Timeframe ──
  const horizon: TimeHorizon = idea.time_horizon ?? "swing";
  const heuristicTf = TIME_HORIZON_TO_TIMEFRAME[horizon] ?? TIME_HORIZON_TO_TIMEFRAME.swing;
  const timeframe = overrides?.timeframe || heuristicTf.timeframe;
  const bars = overrides?.bars || heuristicTf.bars;
  if (!overrides?.timeframe) {
    reasons.push(heuristicTf.reason);
  } else {
    reasons.push(`Timeframe overridden by user → ${timeframe}.`);
  }

  return {
    strategyId,
    strategyName: strategyMeta?.name ?? strategyId,
    strategyCategory: strategyMeta?.category ?? "—",
    symbol,
    symbolName: heuristicSymbol.name,
    timeframe,
    bars,
    assetClass,
    reasons,
  };
}

// ─── Default date range ─────────────────────────────────────────────────────
//
// The synthetic OHLCV generator (src/lib/backtest/data.ts) starts at
// 2023-01-03 and emits `bars` bars forward. To guarantee overlap regardless
// of timeframe (1200 1h bars span ~10 months; 600 daily bars span ~2.5y;
// 400 weekly bars span ~8y), we use a wide window from the generator's
// start date through ~7 years forward. Real-data sources (Alpaca/yfinance)
// would use the user's actual window, but idea backtests default to
// synthetic data, so this window must match the generator.

export function defaultBacktestDateRange(): { startDate: string; endDate: string } {
  return { startDate: "2023-01-03", endDate: "2030-12-31" };
}

// ─── Pass/fail verdict (drives QmIdea.backtestStatus update) ────────────────
//
// "Passed" = positive total return AND non-negative Sharpe — i.e. the idea
// showed a real, risk-adjusted edge on this symbol/timeframe. Anything else
// is "failed" (which just means "no edge found under this mapping", not that
// the idea is bad — the user can re-run with a different strategy/symbol).

export function verdictForBacktest(result: {
  metrics: { totalReturn: number; sharpeRatio: number; totalTrades: number };
}): "passed" | "failed" {
  const { totalReturn, sharpeRatio, totalTrades } = result.metrics;
  if (totalTrades === 0) return "failed";
  return totalReturn > 0 && sharpeRatio >= 0 ? "passed" : "failed";
}
