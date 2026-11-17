// ─── Trading keyword & heuristic lexicons (verbatim port) ────────────────────
//
// These constant arrays are ported verbatim from quant_brain.py —
// they drive relevance scoring, confidence estimation, complexity
// estimation, time-horizon estimation, asset-class estimation, and
// technical-indicator extraction.

// 24 trading keywords — used by calculate_relevance (quant_brain.py lines 72-79)
export const TRADING_KEYWORDS: string[] = [
  "trading",
  "strategy",
  "alpha",
  "momentum",
  "mean reversion",
  "arbitrage",
  "quantitative",
  "backtest",
  "edge",
  "setup",
  "entry",
  "exit",
  "risk management",
  "position sizing",
  "market microstructure",
  "liquidity",
  "order flow",
  "technical analysis",
  "fundamental",
  "factor",
  "carry",
  "breakout",
  "reversal",
  "trend following",
  "statistical",
];

// 18 trading terms — used by _calculate_confidence Factor 2 (lines 669-671)
export const TRADING_TERMS_FOR_CONFIDENCE: string[] = [
  "entry",
  "exit",
  "stop",
  "target",
  "profit",
  "risk",
  "signal",
  "breakout",
  "reversal",
  "trend",
  "support",
  "resistance",
  "volume",
  "volatility",
  "momentum",
  "mean reversion",
  "backtest",
  "alpha",
];

// _estimate_complexity (lines 705-706)
export const COMPLEX_TERMS: string[] = [
  "regime",
  "machine learning",
  "neural",
  "kalman",
  "nonlinear",
  "multivariate",
];

export const SIMPLE_TERMS: string[] = [
  "moving average",
  "rsi",
  "macd",
  "support",
  "resistance",
  "breakout",
];

// _estimate_time_horizon (lines 717-719)
export const INTRADAY_TERMS: string[] = [
  "intraday",
  "5-minute",
  "15-minute",
  "1-hour",
  "scalp",
  "day trade",
];

export const POSITION_TERMS: string[] = [
  "position",
  "long-term",
  "monthly",
  "quarterly",
  "annual",
];

// _estimate_asset_classes (lines 728-737)
export interface AssetClassKeywords {
  forex: string[];
  equities: string[];
  crypto: string[];
  commodities: string[];
  bonds: string[];
}

export const ASSET_CLASS_KEYWORDS: AssetClassKeywords = {
  forex: ["forex", "currency", "eur", "usd", "jpy", "gbp"],
  equities: ["stock", "equity", "s&p", "nasdaq", "index"],
  crypto: ["crypto", "bitcoin", "ethereum", "btc", "eth"],
  commodities: ["gold", "silver", "oil", "commodity", "futures"],
  bonds: ["bond", "yield", "treasury", "fixed income"],
};

// _extract_indicators (lines 752-754) — 17 indicators
export const KNOWN_INDICATORS: string[] = [
  "RSI",
  "MACD",
  "EMA",
  "SMA",
  "Bollinger",
  "ATR",
  "VWAP",
  "Stochastic",
  "Fibonacci",
  "Volume",
  "ADX",
  "CCI",
  "Williams %R",
  "Ichimoku",
  "Parabolic SAR",
  "OBV",
  "MFI",
];
