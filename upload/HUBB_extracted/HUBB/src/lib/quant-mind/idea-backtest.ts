// ─────────────────────────────────────────────────────────────────────────────
// idea-backtest.ts — Bridge between Quant Mind trading ideas and the
// QuantForge event-driven backtest engine.
//
// The problem: QmTradingIdea stores entry/exit conditions as free-text
// strings ("Price sweeps PDH during 03:00-05:00 EST"), while the backtest
// engine expects a structured BacktestConfig (strategyId + params + symbol
// + date range). This module is the translator.
//
// Approach: template matching. We score each idea against a library of
// strategy templates by keyword-matching on ideaType, keyIndicators,
// entry/exit text, and tags. The highest-scoring template wins; if no
// template clears a minimum confidence threshold, we fall back to a
// sensible default strategy (mean-reversion) and flag low confidence.
//
// The actual strategy execution is delegated to the existing engine
// (src/lib/backtest/engine.ts → runBacktest). We do NOT re-implement
// strategy logic here — we only translate the idea into a config the
// engine can consume.
// ─────────────────────────────────────────────────────────────────────────────

import { runBacktest } from "@/lib/backtest/engine";
import type { BacktestConfig, BacktestResult, OHLCVBar } from "@/lib/backtest/types";
import type { QmTradingIdea, IdeaType, TimeHorizon } from "@/types/quant-mind";
import { getStrategyById } from "@/lib/strategies/registry";
import { fetchMarketBars } from "@/lib/quant-mind/market-data-router";

// ── Pass/fail thresholds (the "verdict" rule) ──────────────────────────────
//
// An idea's backtest is marked "passed" when ALL of:
//   • totalTrades >= minTrades        (enough sample to be meaningful)
//   • sharpeRatio >= minSharpe        (positive risk-adjusted edge after costs)
//   • totalReturn > minTotalReturn     (absolute profitability bar)
//   • maxDrawdown <= maxDrawdown      (didn't blow up)
//
// Different strategy categories have *materially* different statistical
// profiles — a mean-reversion strategy naturally takes many small trades
// (needs a higher trade-count bar to be meaningful), while a trend-following
// strategy takes fewer large trades (lower trade-count bar but higher return
// bar). A one-size-fits-all rule was too lenient for some categories and too
// strict for others, so we maintain a per-category registry below.
//
// The `default` rule is the historical starter threshold (the original
// VERDICT_RULE) — used for any strategy whose category isn't in the registry
// (e.g. user-imported custom strategies with an unknown category string).
export interface VerdictRule {
  /** Minimum trade count to consider the result statistically meaningful. */
  minTrades: number;
  /** Minimum Sharpe ratio (risk-adjusted edge after costs). */
  minSharpe: number;
  /** Minimum total return (absolute profitability bar, in percent). */
  minTotalReturn: number;
  /** Maximum acceptable max drawdown (as a fraction, e.g. 0.20 = 20%). */
  maxDrawdown: number;
}

/**
 * Category labels recognised by the per-strategy verdict registry.
 *
 * These match the `category` field on the built-in StrategyDefinitions in
 * `src/lib/strategies/definitions.ts` plus a few extra well-known labels
 * ("Volatility", "Pairs", "Hybrid") that cover strategies the registry
 * might pick up later / via user imports. Any unrecognised category falls
 * back to the `default` rule.
 */
export type StrategyCategory =
  | "Mean Reversion"
  | "Trend Following"
  | "Momentum"
  | "Volatility"
  | "Pairs"
  | "Hybrid"
  | "default"
  // (string fallback for custom strategies with arbitrary categories)
  | (string & {});

/**
 * Per-strategy-category verdict thresholds.
 *
 * Rationale per category:
 *
 *   • Mean Reversion — Many small trades, often market-neutral-ish. Needs
 *     MORE trades to be statistically significant (15 vs the default 10)
 *     and a TIGHTER drawdown tolerance (20%) because mean-reversion
 *     strategies tend to "catch falling knives" when they break.
 *
 *   • Trend Following — Few, large trades. Lower trade-count bar (8) is OK
 *     because each trade is sized larger, but a HIGHER return bar (5%) and
 *     LARGER drawdown tolerance (35%) reflect that trend strategies
 *     legitimately sit through extended adverse excursions before the
 *     trend resumes.
 *
 *   • Momentum — Between mean-rev and trend. Moderate trade count (10),
 *     moderate Sharpe bar (0.7), moderate DD tolerance (30%), small
 *     positive return required (3%).
 *
 *   • Volatility — Vol breakout / vol-expansion strategies. Lower Sharpe
 *     baseline (0.5) because vol regimes are noisy; 12 trades needed for
 *     significance; DD tolerance 25%.
 *
 *   • Pairs — Market-neutral (long X / short Y). Should have HIGHER Sharpe
 *     (1.0+ because market-neutral returns are smoother) and LOWER DD (15%)
 *     since the whole point is hedged exposure. 12 trades for significance.
 *
 *   • Hybrid — Mixed strategies (e.g. trend filter + mean-rev entry).
 *     Middle-ground thresholds across the board.
 *
 *   • default — The historical starter thresholds. Used for any strategy
 *     whose category isn't explicitly listed above (custom strategies,
 *     user-imported, etc.).
 */
export const VERDICT_RULES_BY_CATEGORY: Record<StrategyCategory, VerdictRule> = {
  "Mean Reversion": { minTrades: 15, minSharpe: 0.8, minTotalReturn: 0, maxDrawdown: 0.20 },
  "Trend Following": { minTrades: 8, minSharpe: 0.6, minTotalReturn: 0.05, maxDrawdown: 0.35 },
  "Momentum": { minTrades: 10, minSharpe: 0.7, minTotalReturn: 0.03, maxDrawdown: 0.30 },
  "Volatility": { minTrades: 12, minSharpe: 0.5, minTotalReturn: 0, maxDrawdown: 0.25 },
  "Pairs": { minTrades: 12, minSharpe: 1.0, minTotalReturn: 0, maxDrawdown: 0.15 },
  "Hybrid": { minTrades: 10, minSharpe: 0.6, minTotalReturn: 0.02, maxDrawdown: 0.30 },
  "default": { minTrades: 10, minSharpe: 0.5, minTotalReturn: 0, maxDrawdown: 0.5 },
};

/**
 * The original static verdict rule (kept for backwards compatibility —
 * existing callers that import VERDICT_RULE continue to work). This is the
 * same as `VERDICT_RULES_BY_CATEGORY.default`.
 */
export const VERDICT_RULE: VerdictRule = VERDICT_RULES_BY_CATEGORY.default;

/**
 * Look up the verdict rule for a strategy by its id.
 *
 * Reads the strategy's `category` from the registry and returns the matching
 * rule from `VERDICT_RULES_BY_CATEGORY`. Falls back to the `default` rule
 * when the strategy isn't registered or its category isn't in the registry.
 *
 * Pure function — safe to call from server components / API routes.
 */
export function getVerdictRuleForStrategy(strategyId: string): VerdictRule {
  const def = getStrategyById(strategyId);
  const category = def?.category;
  if (!category) return { ...VERDICT_RULES_BY_CATEGORY.default };
  // The Record<StrategyCategory, VerdictRule> type narrows to the union,
  // but at runtime custom strategies can carry any string — fall back to
  // `default` when the category isn't a known key.
  const rule = (VERDICT_RULES_BY_CATEGORY as Record<string, VerdictRule>)[category];
  return rule ? { ...rule } : { ...VERDICT_RULES_BY_CATEGORY.default };
}

/**
 * Slugify a strategy category for display, e.g. "Mean Reversion" →
 * "mean_reversion". Used in the verdict reason string so the UI can show
 * "(mean_reversion threshold)" without spaces.
 */
export function categorySlug(category: string): string {
  return category.toLowerCase().replace(/\s+/g, "_");
}

export type BacktestVerdict = "passed" | "failed" | "error";

/**
 * Provenance of the bars used in a backtest — surfaced to the UI so the user
 * can see whether the run used real broker/exchange data or synthetic data.
 *
 *   • source           — the actual data source that produced the bars
 *                        ("mt5" | "alpaca" | "yfinance" | "synthetic").
 *                        When all real sources fail and we fall back to
 *                        synthetic, this is "synthetic (fallback: <reason>)".
 *   • attemptedSources — the ordered list of sources the router tried
 *                        (e.g. ["mt5", "yfinance(python)", "alpaca"]).
 *   • barsFetched      — number of bars returned by the router (0 on
 *                        synthetic fallback).
 *   • fallbackReason   — when source==="synthetic (fallback: ...)", the
 *                        underlying error message from the router.
 */
export interface DataProvenance {
  source: string;
  attemptedSources: string[];
  barsFetched: number;
  fallbackReason?: string;
}

export interface IdeaBacktestRun {
  ideaId: string;
  ideaTitle: string;
  matchedStrategy: string;
  matchConfidence: number; // 0-1
  matchNotes: string;
  config: BacktestConfig;
  result: BacktestResult | null;
  verdict: BacktestVerdict;
  verdictReason: string;
  /**
   * The verdict rule actually used to classify this run (per-strategy
   * category rule, optionally patched with verdictOverrides). Persisted
   * on the row so the UI can show "Rule: mean_reversion (Sharpe≥0.8, …)"
   * and so re-hydrated runs reproduce the exact verdict the engine
   * produced at run time.
   */
  verdictRule?: VerdictRule;
  /** True when verdictOverrides were applied to the rule (UI cue). */
  verdictRuleCustomized?: boolean;
  engineMs: number;
  dataSource: string;
  /** Provenance of the bars used (real source + bar count, or fallback reason). */
  dataProvenance?: DataProvenance;
  errorMessage?: string;
  runAt: string;
}

// ── Strategy templates ─────────────────────────────────────────────────────
//
// Each template maps a *category* of trading idea to one of the 9 built-in
// engine strategies. Scoring is keyword-based: every hit in the idea's
// text adds to the template's score. The template with the highest score
// above MIN_MATCH_CONFIDENCE wins.

interface StrategyTemplate {
  strategyId: string; // must match a StrategyDefinition.id in registry
  strategyName: string;
  // Keywords that, if present in the idea, suggest this template.
  // Weighted: ideaType match is strongest, then keyIndicators, then text.
  ideaTypes: IdeaType[];
  indicatorKeywords: string[]; // match against key_indicators + entry/exit text
  textKeywords: string[]; // match against title + description + entry/exit
  // Default strategy params to use (overridable by numeric extraction below).
  defaultParams: Record<string, number>;
  // Preferred timeframe for this template.
  timeframe: "1d" | "1h" | "4h" | "15m" | "5m";
  notes: string;
  paramsJson?: string;
}

const TEMPLATES: StrategyTemplate[] = [
  {
    strategyId: "rsi-mean-reversion",
    strategyName: "RSI Mean Reversion",
    ideaTypes: ["strategy_hypothesis", "market_anomaly", "factor_signal"],
    indicatorKeywords: ["rsi", "oversold", "overbought", "reversion", "reversal"],
    textKeywords: ["mean reversion", "fade", "oversold", "overbought", "reversal", "snap back"],
    defaultParams: { period: 14, oversold: 30, overbought: 70 },
    timeframe: "1d",
    notes: "RSI crosses below oversold → buy; crosses above overbought → sell.",
  },
  {
    strategyId: "bollinger-mean-reversion",
    strategyName: "Bollinger Bands",
    ideaTypes: ["strategy_hypothesis", "market_anomaly"],
    indicatorKeywords: ["bollinger", "bb", "bands", "standard deviation", "squeeze"],
    textKeywords: ["bollinger", "band", "squeeze", "fade extreme", "revert to mean"],
    defaultParams: { period: 20, stdDev: 2 },
    timeframe: "1d",
    notes: "Price pierces lower band → buy; pierces upper band → sell.",
  },
  {
    strategyId: "macd-crossover",
    strategyName: "MACD Crossover",
    ideaTypes: ["strategy_hypothesis", "factor_signal"],
    indicatorKeywords: ["macd", "moving average convergence", "histogram"],
    textKeywords: ["macd", "crossover", "signal line cross", "momentum shift"],
    defaultParams: { fastPeriod: 12, slowPeriod: 26, signalPeriod: 9 },
    timeframe: "1d",
    notes: "MACD line crosses above signal → buy; below → sell.",
  },
  {
    strategyId: "ma-crossover",
    strategyName: "MA Crossover",
    ideaTypes: ["strategy_hypothesis", "factor_signal", "market_structure"],
    indicatorKeywords: ["sma", "ema", "moving average", "golden cross", "death cross"],
    textKeywords: ["moving average", "ma cross", "golden cross", "death cross", "trend follow"],
    defaultParams: { fastPeriod: 20, slowPeriod: 50 },
    timeframe: "1d",
    notes: "Fast MA crosses above slow MA → buy; below → sell.",
  },
  {
    strategyId: "atr-trend",
    strategyName: "ATR Trend Filter",
    ideaTypes: ["strategy_hypothesis", "market_structure", "risk_model"],
    indicatorKeywords: ["atr", "average true range", "volatility"],
    textKeywords: ["atr", "volatility filter", "trend filter", "choppy filter"],
    defaultParams: { atrPeriod: 14, atrMultiplier: 1.5 },
    timeframe: "1d",
    notes: "Trend-following with ATR-based chop filter.",
  },
  {
    strategyId: "momentum-breakout",
    strategyName: "Momentum Breakout",
    ideaTypes: ["strategy_hypothesis", "market_structure", "execution_algo"],
    indicatorKeywords: ["momentum", "breakout", "donchian", "channel"],
    textKeywords: ["breakout", "momentum", "new high", "range break", "expansion"],
    defaultParams: { period: 20, threshold: 1.5 },
    timeframe: "1d",
    notes: "Price makes new N-period high → buy; low → sell.",
  },
  {
    strategyId: "volatility-breakout",
    strategyName: "Volatility Breakout",
    ideaTypes: ["strategy_hypothesis", "market_anomaly", "execution_algo"],
    indicatorKeywords: ["volatility", "bollinger", "atr", "keltner"],
    textKeywords: ["volatility breakout", "expansion", "squeeze release", "range expansion"],
    defaultParams: { period: 20, multiplier: 2 },
    timeframe: "1h",
    notes: "Volatility expansion from squeeze → breakout entry.",
  },
  {
    strategyId: "sar-squeeze-ema",
    strategyName: "SAR Flip + Squeeze + EMA200",
    ideaTypes: ["strategy_hypothesis", "market_structure"],
    indicatorKeywords: ["parabolic sar", "sar", "squeeze", "ema200"],
    textKeywords: ["sar flip", "squeeze release", "ema filter", "trend confirm"],
    defaultParams: {},
    timeframe: "1d",
    notes: "SAR flip + Bollinger squeeze release + EMA200 trend filter.",
  },
];

// Minimum score (0-1) a template must clear to be considered a confident match.
// Below this, we still pick the best template but flag low confidence.
const MIN_MATCH_CONFIDENCE = 0.25;

// ── Symbol mapping ──────────────────────────────────────────────────────────
//
// The engine's synthetic data generator needs a symbol it knows. We map
// the idea's asset classes → a representative liquid symbol. When real
// Alpaca data is available (preFetchedBars), this symbol is what the
// Alpaca fetch uses too.
export function pickSymbol(idea: QmTradingIdea): string {
  const classes = idea.asset_classes ?? [];
  const text = `${idea.title ?? ""} ${idea.description ?? ""}`.toUpperCase();

  // ── Try to extract specific instrument from idea text ──

  // Forex pairs: "EUR/USD", "EURUSD", "GBP/JPY", etc.
  const forexPairs = [
    "EURUSD", "GBPUSD", "USDJPY", "AUDUSD", "USDCAD", "USDCHF", "NZDUSD",
    "EURGBP", "EURJPY", "GBPJPY", "AUDJPY", "CHFJPY", "EURAUD", "GBPAUD",
    "GBPCAD", "EURCAD", "AUDCAD", "AUDNZD", "EURNZD", "GBPNZD", "NZDJPY",
    "CADJPY", "CADCHF", "AUDCHF",
  ];
  // Also match slash-separated pairs like EUR/USD
  const slashPairMatch = text.match(/\b([A-Z]{3})\/([A-Z]{3})\b/);
  if (slashPairMatch) {
    const normalized = slashPairMatch[1] + slashPairMatch[2];
    if (forexPairs.includes(normalized)) return normalized;
  }
  for (const pair of forexPairs) {
    if (text.includes(pair)) return pair;
  }

  // Commodity keywords
  if (text.includes("GOLD") || text.includes("XAUUSD") || text.includes("XAU/USD")) return "XAUUSD";
  if (text.includes("SILVER") || text.includes("XAGUSD")) return "XAGUSD";
  if (text.includes("OIL") || text.includes("WTI") || text.includes("CRUDE") || text.includes("USO")) return "USO";
  if (text.includes("NAT GAS") || text.includes("NATURAL GAS")) return "NG";

  // Equity tickers (match whole word to avoid false positives)
  const equityTickers = [
    "AAPL", "TSLA", "NVDA", "MSFT", "GOOGL", "AMZN", "META", "SPY", "QQQ",
    "IWM", "GLD", "EEM", "XLE", "XLF", "XLK", "XLI", "XLP", "XLV", "XLU",
    "XLB", "XLRE", "XLC", "SMH", "SOXX", "IBB", "TLT", "IEF", "AGG", "GDX",
    "GDXJ", "NEM", "ABX", "USO", "VIX",
  ];
  for (const ticker of equityTickers) {
    const re = new RegExp(`\\b${ticker}\\b`);
    if (re.test(text)) return ticker;
  }

  // Crypto
  if (text.includes("BTC") || text.includes("BITCOIN")) return "BTCUSD";
  if (text.includes("ETH") || text.includes("ETHEREUM")) return "ETHUSD";

  // ── Fall back to asset-class defaults ──
  if (classes.includes("forex")) return "EURUSD";
  if (classes.includes("commodities")) return "XAUUSD";
  if (classes.includes("crypto")) return "BTCUSD";
  if (classes.includes("bonds")) return "TLT";
  if (classes.includes("equities")) return "SPY";
  return "SPY"; // safe default — SPY is more representative than AAPL
}

// ── Multi-symbol portfolio mapping ──────────────────────────────────────────
//
// pickSymbol() returns ONE representative symbol per idea — enough for the
// single-symbol bridge but not for portfolio backtesting. An idea like
// "long gold miners on breakout" should backtest GLD + GDX + GDXJ + NEM,
// not just GLD. pickSymbols() returns 1-5 symbols appropriate to the
// idea's asset class(es):
//
//   • equities    → ["AAPL", "SPY", "QQQ"]  (or sector-specific set
//                   when detectable — e.g. "gold miners" → GDX/GDXJ/NEM,
//                   "semis" → SMH/AMD/NVDA)
//   • forex       → ["EURUSD", "GBPUSD", "USDJPY"] (or the first pair
//                   mentioned in the idea text, e.g. "USDJPY breakout"
//                   → ["USDJPY", "EURUSD", "GBPUSD"])
//   • commodities → ["GLD", "USO", "XLE"]  (or commodity-specific:
//                   gold → GLD, oil → USO, energy sector → XLE)
//   • crypto      → ["BTCUSD", "ETHUSD"]
//   • bonds       → ["TLT", "IEF", "AGG"]
//
// When the idea spans MULTIPLE asset classes, we return ONE representative
// symbol per class (so a 3-class idea yields 3 symbols), capped at 5.
// Single-class ideas get the full 2-3 symbol set for that class.
//
// Detection is heuristic — keyword-matches on the idea's title +
// description + entry/exit text. Falls back to the class default when no
// specific instrument is named.

/** A symbol entry for the labelled variant of pickSymbols. */
export interface PickedSymbol {
  symbol: string;
  /** Human-readable label, e.g. "Apple Inc." or "Euro / US Dollar". */
  label: string;
  /** Why this symbol was picked (shown in the UI). */
  rationale: string;
}

/** Human-readable labels for the well-known symbols used here. */
const SYMBOL_LABELS: Record<string, string> = {
  // Equities — generic
  AAPL: "Apple Inc.",
  SPY: "S&P 500 ETF",
  QQQ: "Nasdaq 100 ETF",
  // Equities — gold miners
  GDX: "VanEck Gold Miners ETF",
  GDXJ: "Junior Gold Miners ETF",
  NEM: "Newmont (gold miner)",
  // Equities — semis
  SMH: "VanEck Semiconductor ETF",
  NVDA: "NVIDIA",
  AMD: "Advanced Micro Devices",
  // Forex majors
  EURUSD: "Euro / US Dollar",
  GBPUSD: "British Pound / US Dollar",
  USDJPY: "US Dollar / Japanese Yen",
  USDCHF: "US Dollar / Swiss Franc",
  AUDUSD: "Australian Dollar / US Dollar",
  USDCAD: "US Dollar / Canadian Dollar",
  NZDUSD: "New Zealand Dollar / US Dollar",
  // Commodities — spot
  XAUUSD: "Gold (spot)",
  XAGUSD: "Silver (spot)",
  // Commodities — ETFs
  GLD: "SPDR Gold Trust",
  USO: "United States Oil Fund",
  XLE: "Energy Sector ETF",
  XLF: "Financial Sector ETF",
  // Crypto
  BTCUSD: "Bitcoin / US Dollar",
  ETHUSD: "Ethereum / US Dollar",
  // Bonds
  TLT: "20+ Year Treasury ETF",
  IEF: "7-10 Year Treasury ETF",
  AGG: "Core US Aggregate Bond ETF",
};

/** Build the lowercase text blob used for keyword detection. */
function ideaTextBlob(idea: QmTradingIdea): string {
  return [
    idea.title,
    idea.description,
    ...(idea.entry_conditions ?? []),
    ...(idea.exit_conditions ?? []),
    ...(idea.key_indicators ?? []),
    ...(idea.tags ?? []),
  ]
    .join(" ")
    .toLowerCase();
}

/**
 * Detect a forex pair mentioned in the idea text. Returns the canonical
 * upper-case symbol (e.g. "EURUSD") if a known pair is mentioned, else
 * null. Recognises both "EURUSD" (no separator) and "EUR/USD" / "EUR-USD"
 * / "EUR USD" formats.
 */
function detectForexPair(text: string): string | null {
  const pairs = [
    "EURUSD", "GBPUSD", "USDJPY", "USDCHF",
    "AUDUSD", "USDCAD", "NZDUSD",
  ];
  // Normalise separators: "EUR/USD" → "EURUSD".
  const compact = text.replace(/[\s\/\-]/g, "").toUpperCase();
  for (const p of pairs) {
    if (compact.includes(p)) return p;
  }
  return null;
}

/**
 * Detect a specific equity sector mentioned in the idea text. Returns a
 * 3-symbol set tailored to that sector, or null when no sector is
 * detectable (caller falls back to the generic AAPL/SPY/QQQ set).
 */
function detectEquitiesSector(text: string): string[] | null {
  // Gold miners / miners
  if (
    text.includes("gold miner") ||
    text.includes("gold mining") ||
    text.includes("miners") ||
    text.includes("gdx") ||
    text.includes("newmont") ||
    text.includes("barrick")
  ) {
    return ["GDX", "GDXJ", "NEM"];
  }
  // Semiconductors
  if (
    text.includes("semiconductor") ||
    text.includes("semis") ||
    text.includes("chip stocks") ||
    text.includes("nvda") ||
    text.includes("amd") ||
    text.includes("smh")
  ) {
    return ["SMH", "NVDA", "AMD"];
  }
  // Energy / oil equities
  if (
    text.includes("energy stocks") ||
    text.includes("oil stocks") ||
    text.includes("energy sector") ||
    text.includes("xle") ||
    text.includes("xom") ||
    text.includes("cvx")
  ) {
    return ["XLE", "XOM", "CVX"];
  }
  return null;
}

/**
 * Detect a specific commodity mentioned in the idea text. Returns a
 * 3-symbol set tailored to that commodity, or null when no specific
 * commodity is detectable (caller falls back to GLD/USO/XLE).
 */
function detectCommoditiesSet(text: string): string[] | null {
  // Gold
  if (
    text.includes("gold") ||
    text.includes("xau") ||
    text.includes("gld")
  ) {
    return ["GLD", "GDX", "XAUUSD"];
  }
  // Oil / crude
  if (
    text.includes("oil") ||
    text.includes("crude") ||
    text.includes("wti") ||
    text.includes("brent") ||
    text.includes("uso")
  ) {
    return ["USO", "XLE", "XOP"];
  }
  // Silver
  if (text.includes("silver") || text.includes("xag")) {
    return ["SLV", "XAGUSD", "PSLV"];
  }
  return null;
}

/** Symbols that are NOT in the SYMBOL_LABELS map — synthesise a label. */
function labelFor(symbol: string): string {
  return SYMBOL_LABELS[symbol] ?? symbol;
}

/**
 * Resolve the symbol set for a SINGLE asset class (no cross-class cap).
 * Returns the detected-sector set when an instrument is named, else the
 * class default set. Returns 2-3 symbols per class.
 */
function symbolsForAssetClass(idea: QmTradingIdea, cls: string): PickedSymbol[] {
  const text = ideaTextBlob(idea);
  switch (cls) {
    case "equities": {
      const detected = detectEquitiesSector(text);
      const set = detected ?? ["AAPL", "SPY", "QQQ"];
      const rationale = detected
        ? `Sector-specific equities set (detected from idea text).`
        : `Default equities set — large-cap tech (AAPL) + broad indices (SPY, QQQ).`;
      return set.map((symbol) => ({
        symbol,
        label: labelFor(symbol),
        rationale,
      }));
    }
    case "forex": {
      const detected = detectForexPair(text);
      const set = detected
        ? [detected, "EURUSD", "GBPUSD"]
        : ["EURUSD", "GBPUSD", "USDJPY"];
      // Dedupe — if the detected pair is one of EURUSD/GBPUSD, the
      // list above will duplicate it. Drop dupes but preserve order.
      const seen = new Set<string>();
      const unique = set.filter((s) => {
        if (seen.has(s)) return false;
        seen.add(s);
        return true;
      });
      const rationale = detected
        ? `First forex pair mentioned in the idea (${detected}) plus two other majors for diversification.`
        : `Three most-traded USD forex majors.`;
      return unique.map((symbol) => ({
        symbol,
        label: labelFor(symbol),
        rationale,
      }));
    }
    case "commodities": {
      const detected = detectCommoditiesSet(text);
      const set = detected ?? ["GLD", "USO", "XLE"];
      const rationale = detected
        ? `Commodity-specific set (detected from idea text).`
        : `Default commodities set — gold (GLD) + oil (USO) + energy equities (XLE).`;
      return set.map((symbol) => ({
        symbol,
        label: labelFor(symbol),
        rationale,
      }));
    }
    case "crypto": {
      const rationale = `Default crypto set — the two largest cryptocurrencies by market cap.`;
      return ["BTCUSD", "ETHUSD"].map((symbol) => ({
        symbol,
        label: labelFor(symbol),
        rationale,
      }));
    }
    case "bonds": {
      const rationale = `Default bonds set — long (TLT), intermediate (IEF), and aggregate (AGG) duration buckets.`;
      return ["TLT", "IEF", "AGG"].map((symbol) => ({
        symbol,
        label: labelFor(symbol),
        rationale,
      }));
    }
    default:
      return [
        {
          symbol: "AAPL",
          label: labelFor("AAPL"),
          rationale: `Unknown asset class — safe default equity.`,
        },
      ];
  }
}

/**
 * Pick 1-5 symbols for portfolio backtesting based on the idea's asset
 * class(es). Single-class ideas get the full 2-3 symbol set for that
 * class; multi-class ideas get ONE representative symbol per class (the
 * first in each class's set), capped at 5 total.
 *
 * Pure function — safe to call from server components / API routes.
 */
export function pickSymbols(idea: QmTradingIdea): string[] {
  const classes = idea.asset_classes ?? [];
  if (classes.length === 0) return ["AAPL"]; // safe default
  const result: string[] = [];
  if (classes.length === 1) {
    // Single-class idea → use the full set for that class.
    for (const { symbol } of symbolsForAssetClass(idea, classes[0])) {
      if (result.length >= 5) break;
      if (!result.includes(symbol)) result.push(symbol);
    }
  } else {
    // Multi-class idea → one representative symbol per class.
    for (const cls of classes) {
      if (result.length >= 5) break;
      const syms = symbolsForAssetClass(idea, cls);
      const first = syms[0]?.symbol;
      if (first && !result.includes(first)) result.push(first);
    }
  }
  if (result.length === 0) result.push("AAPL");
  return result;
}

/**
 * Same as pickSymbols() but returns richer metadata per symbol so the UI
 * can render a "why was this symbol picked?" rationale next to each chip.
 *
 * Pure function — safe to call from server components / API routes.
 */
export function pickSymbolsWithLabels(idea: QmTradingIdea): PickedSymbol[] {
  const classes = idea.asset_classes ?? [];
  if (classes.length === 0) {
    return [
      {
        symbol: "AAPL",
        label: labelFor("AAPL"),
        rationale: "Idea has no asset classes listed — safe default equity.",
      },
    ];
  }
  const out: PickedSymbol[] = [];
  const seen = new Set<string>();
  if (classes.length === 1) {
    for (const entry of symbolsForAssetClass(idea, classes[0])) {
      if (out.length >= 5) break;
      if (seen.has(entry.symbol)) continue;
      seen.add(entry.symbol);
      out.push(entry);
    }
  } else {
    for (const cls of classes) {
      if (out.length >= 5) break;
      const syms = symbolsForAssetClass(idea, cls);
      const first = syms[0];
      if (!first) continue;
      if (seen.has(first.symbol)) continue;
      seen.add(first.symbol);
      // Tag the rationale with the originating class so the UI can show
      // "equities representative" vs "forex representative".
      out.push({
        ...first,
        rationale: `${cls} representative — ${first.rationale}`,
      });
    }
  }
  if (out.length === 0) {
    out.push({
      symbol: "AAPL",
      label: labelFor("AAPL"),
      rationale: "No symbols resolved — safe default equity.",
    });
  }
  return out;
}

// ── Timeframe picker (for real-data fetches) ────────────────────────────────
//
// Map the idea's time_horizon → a real-data fetch timeframe. The translator
// template's preferred timeframe is used for the SYNTHETIC engine config (it
// controls how synthetic bars are generated); when we go to fetch REAL bars,
// we use the horizon-based mapping below so e.g. an intraday idea fetches
// 15-minute bars from MT5/yfinance rather than daily bars.
//
//   scalp     → 5m    (very short-horizon, intraday micro-structure)
//   intraday  → 15m   (London/NY session setups, killzone sweeps, etc.)
//   swing     → 1h    (multi-day holds, 1h resolution is enough)
//   position  → 1d    (multi-week holds, daily bars are the right grain)
//   default   → 1d    (safe — daily is the most widely-supported timeframe)
export function timeframeForHorizon(horizon: string): string {
  switch (horizon) {
    case "scalp":
      return "5m";
    case "intraday":
      return "15m";
    case "swing":
      return "1h";
    case "position":
      return "1d";
    default:
      return "1d";
  }
}

// ── Date range mapping ──────────────────────────────────────────────────────
//
// Map the idea's time horizon → a backtest window. Two modes:
//
//   • synthetic (default, no Alpaca keys): the synthetic generator starts at
//     Jan 3, 2023 and produces 600 daily bars (≈2.4 years, ending ~May 2025).
//     We anchor the window INSIDE that range so the date filter actually
//     matches bars. Real `new Date()` would be Aug 2026 → 0 bars match.
//
//   • alpaca (real data): anchor end to real now, look back per horizon.
//
// The translator doesn't know at config-build time whether real bars will be
// supplied (the API route decides that), so it picks synthetic mode by
// default — which is correct for the current engine.
export function dateRangeForHorizon(
  horizon: TimeHorizon,
  dataSource: "synthetic" | "alpaca" = "synthetic"
): { start: string; end: string } {
  if (dataSource === "alpaca") {
    const end = new Date();
    const start = new Date();
    // These windows must respect Yahoo's per-interval intraday lookback caps
    // (see YFINANCE_MAX_LOOKBACK_DAYS in market-data-router.ts), since
    // real-bar fetches for "scalp"/"intraday" horizons hit 5m/15m timeframes
    // (see timeframeForHorizon below), not the daily bars this used to
    // implicitly assume. A full 1-year window at 15m silently returned 0
    // bars from Yahoo (60-day cap) — this was the root cause of yfinance
    // "failures" that looked like a broken symbol or dead API.
    // market-data-router.ts also clamps defensively, but picking a sane
    // window here means most requests succeed on the first attempt instead
    // of needing the clamp fallback.
    switch (horizon) {
      // Note: TimeHorizon is "intraday" | "swing" | "position" — "scalp" is
      // not a real value on QmTradingIdea today (timeframeForHorizon below
      // has a "scalp" → 5m case, but nothing currently produces that horizon
      // string; kept for forward-compat if a "scalp" horizon is added later).
      case "intraday": // real fetch timeframe: 15m (60-day Yahoo cap)
        start.setDate(start.getDate() - 55);
        break;
      case "swing": // real fetch timeframe: 1h (730-day Yahoo cap)
        start.setFullYear(start.getFullYear() - 2);
        break;
      case "position": // real fetch timeframe: 1d (no cap)
        start.setFullYear(start.getFullYear() - 3);
        break;
      default: // real fetch timeframe: 1d (no cap)
        start.setFullYear(start.getFullYear() - 2);
    }
    return {
      start: start.toISOString().slice(0, 10),
      end: end.toISOString().slice(0, 10),
    };
  }

  // Synthetic mode — generator epoch is Jan 3, 2023, ~600 daily bars.
  // Pick a window fully inside that range, sized by horizon.
  // Generator end ≈ Jan 3, 2023 + 600 trading days ≈ May 2025.
  const generatorStart = "2023-01-03";
  const generatorEnd = "2025-05-01"; // safe cap inside the 600-bar range
  switch (horizon) {
    case "intraday": // 1y window, recent
      return { start: "2024-05-01", end: "2025-05-01" };
    case "swing": // 2y window
      return { start: "2023-05-01", end: "2025-05-01" };
    case "position": // full range
      return { start: generatorStart, end: generatorEnd };
    default:
      return { start: "2023-05-01", end: "2025-05-01" };
  }
}

// ── Numeric param extraction ────────────────────────────────────────────────
//
// Best-effort: scan entry/exit text for numbers near known param keywords
// and override the template defaults. E.g. "RSI below 25" → oversold: 25.
// Conservative — only overrides when the number is in a sane range.
function extractParams(
  text: string,
  template: StrategyTemplate
): Record<string, number> {
  const params = { ...template.defaultParams };
  const lower = text.toLowerCase();

  // RSI oversold / overbought
  if ("oversold" in params) {
    const m = lower.match(/rsi[^.]*?(?:below|under|<)\s*(\d{1,2})/);
    if (m) {
      const v = parseInt(m[1], 10);
      if (v >= 10 && v <= 45) params.oversold = v;
    }
  }
  if ("overbought" in params) {
    const m = lower.match(/rsi[^.]*?(?:above|over|>)\s*(\d{1,2})/);
    if (m) {
      const v = parseInt(m[1], 10);
      if (v >= 55 && v <= 90) params.overbought = v;
    }
  }

  // Moving average periods
  if ("fastPeriod" in params) {
    const m = lower.match(/(\d{1,3})\s*(?:day|period)?\s*(?:sma|ema|ma)\b/);
    if (m) {
      const v = parseInt(m[1], 10);
      if (v >= 5 && v <= 100) params.fastPeriod = v;
    }
  }
  if ("slowPeriod" in params) {
    const m = lower.match(/(\d{1,3})\s*(?:day|period)?\s*(?:sma|ema|ma)\b.*?(\d{1,3})/);
    if (m) {
      const v = parseInt(m[2], 10);
      if (v >= 20 && v <= 250) params.slowPeriod = v;
    }
  }

  // Bollinger period / stdDev
  if ("period" in params && template.strategyId === "bollinger-mean-reversion") {
    const m = lower.match(/(\d{1,2})\s*(?:day|period)?\s*(?:bollinger|bb|bands)/);
    if (m) {
      const v = parseInt(m[1], 10);
      if (v >= 5 && v <= 50) params.period = v;
    }
  }

  return params;
}

// ── Template scoring ────────────────────────────────────────────────────────

interface ScoredTemplate {
  template: StrategyTemplate;
  score: number; // 0-1 normalized
  hits: string[];
}

function scoreTemplate(idea: QmTradingIdea, template: StrategyTemplate): ScoredTemplate {
  let raw = 0;
  const hits: string[] = [];

  // IdeaType match — strongest signal (weight 3)
  if (template.ideaTypes.includes(idea.idea_type ?? "")) {
    raw += 3;
    hits.push(`ideaType:${idea.idea_type}`);
  }

  // Key indicators — weight 2 each (cap at 4)
  const indicatorsLower = ((Array.isArray(idea.key_indicators) ? idea.key_indicators : []) as string[]).map((k) => k.toLowerCase());
  for (const kw of template.indicatorKeywords) {
    if (indicatorsLower.some((ind) => ind.includes(kw))) {
      raw += 2;
      hits.push(`indicator:${kw}`);
    }
  }

  // Text keywords across title + description + entry/exit — weight 1 each (cap at 5)
  const textBlob = [
    idea.title,
    idea.description,
    ...(idea.entry_conditions ?? []),
    ...(idea.exit_conditions ?? []),
    ...(idea.tags ?? []),
  ]
    .join(" ")
    .toLowerCase();
  let textHits = 0;
  for (const kw of template.textKeywords) {
    if (textBlob.includes(kw)) {
      raw += 1;
      hits.push(`text:${kw}`);
      textHits++;
      if (textHits >= 5) break;
    }
  }

  // Normalize: ideaType(3) + indicators(up to ~8) + text(up to 5) = max ~16
  const score = Math.min(raw / 8, 1);
  return { template, score, hits };
}

export interface TranslationResult {
  template: StrategyTemplate;
  confidence: number;
  hits: string[];
  config: BacktestConfig;
  notes: string;
}

// ── Main translator ─────────────────────────────────────────────────────────

/**
 * Options for translating an idea into a BacktestConfig.
 *
 *   • realBars   — pre-fetched OHLCV bars from a real data source (MT5,
 *                  Alpaca, yfinance). When provided AND non-empty, the
 *                  config carries them as `preFetchedBars` (the engine
 *                  checks this field first) and `dataSource` is set to
 *                  the supplied source label. The date range is switched
 *                  to "alpaca" mode (real now anchoring) so the engine's
 *                  internal date filter doesn't strip the real bars out.
 *   • dataSource — label to stamp on the config ("mt5" | "alpaca" |
 *                  "yfinance" | "synthetic"). Defaults to "yfinance"
 *                  when realBars is empty; defaults to "alpaca" when
 *                  realBars is non-empty but dataSource is omitted.
 */
export interface TranslateOptions {
  realBars?: OHLCVBar[];
  dataSource?: string;
}

export function translateIdeaToConfig(
  idea: QmTradingIdea,
  opts?: TranslateOptions
): TranslationResult {
  const scored = TEMPLATES.map((t) => scoreTemplate(idea, t)).sort(
    (a, b) => b.score - a.score
  );
  const best = scored[0];
  const confidence = best.score;

  // Even if confidence is below MIN_MATCH_CONFIDENCE, we still pick the best
  // template — but we flag it in notes so the UI can show a low-confidence
  // warning. We never refuse to backtest; a weak match is still informative.
  const symbol = pickSymbol(idea);

  // ── Data source + date range ────────────────────────────────────────────
  // If real bars were supplied, switch to "alpaca" mode date anchoring so
  // the engine's date filter passes (the bars are real, anchored to recent
  // time, not the synthetic generator's Jan-2023 epoch).
  const hasRealBars = !!(opts?.realBars && opts.realBars.length > 0);
  const dataSourceLabel: string = hasRealBars
    ? (opts?.dataSource || "alpaca")
    : "yfinance";
  // dateRangeForHorizon only takes "synthetic" | "alpaca" — pass "alpaca"
  // when we have real bars so the window covers them. When no real bars are
  // supplied we still use "alpaca" mode (recent anchoring) so the yfinance
  // date range covers recent market data rather than the synthetic Jan-2023 epoch.
  const dateMode: "synthetic" | "alpaca" = "alpaca";
  const { start, end } = dateRangeForHorizon(idea.time_horizon ?? "", dateMode);

  const textForParams = [
    idea.title,
    idea.description,
    ...(idea.entry_conditions ?? []),
    ...(idea.exit_conditions ?? []),
  ].join(" ");
  const params = extractParams(textForParams, best.template);

  const notesParts: string[] = [];
  if (confidence < MIN_MATCH_CONFIDENCE) {
    notesParts.push(
      `Low-confidence match (${(confidence * 100).toFixed(0)}%) — no template clearly fit. ` +
        `Defaulted to ${best.template.strategyName}. Verify the strategy choice matches the idea intent.`
    );
  }
  if (best.hits.length > 0) {
    notesParts.push(`Matched on: ${best.hits.slice(0, 5).join(", ")}.`);
  }
  notesParts.push(
    `Symbol ${symbol} chosen from asset classes [${(idea.asset_classes ?? []).join(", ")}]. ` +
      `Window ${start} → ${end} from time horizon "${idea.time_horizon}".`
  );
  // The display timeframe below (best.template.timeframe) drives the
  // synthetic engine config; the REAL-bar fetch uses a different mapping
  // (timeframeForHorizon) that can silently diverge — e.g. an idea that
  // shows "Timeframe: 1d" may actually pull 15m real bars. Surface both so
  // this isn't invisible in the UI (this mismatch previously caused
  // confusing yfinance "no data" errors that looked unrelated to timeframe).
  const realFetchTimeframe = timeframeForHorizon(String(idea.time_horizon ?? ""));
  if (realFetchTimeframe !== best.template.timeframe) {
    notesParts.push(
      `Note: displayed timeframe is ${best.template.timeframe} (synthetic engine config), ` +
        `but real-bar fetches for this idea use ${realFetchTimeframe} bars — data availability ` +
        `and Yahoo/MT5 lookback limits are governed by ${realFetchTimeframe}, not ${best.template.timeframe}.`
    );
  }
  if (hasRealBars) {
    notesParts.push(
      `Real data source: ${dataSourceLabel} (${(opts?.realBars?.length ?? 0)} bars pre-fetched, timeframe ${realFetchTimeframe}).`
    );
  } else {
    notesParts.push(
      `Data source: yfinance (no pre-fetched real bars; engine will use yfinance label; ` +
        `real fetch would target ${realFetchTimeframe} bars).`
    );
  }

  const config: BacktestConfig = {
    strategyId: best.template.strategyId,
    symbol,
    startDate: start,
    endDate: end,
    initialCapital: 10000,
    commissionPerTrade: 5,
    slippagePct: 0.05,
    positionSizePct: 10,
    timeframe: best.template.timeframe,
    dataSource: dataSourceLabel as BacktestConfig["dataSource"],
    bars: 600,
    strategyParams: params,
    // Stamp pre-fetched real bars onto the config — the engine checks this
    // field first and skips synthetic generation when it's non-empty.
    ...(hasRealBars ? { preFetchedBars: opts?.realBars ?? [] } : {}),
  };

  return {
    template: best.template,
    confidence,
    hits: best.hits,
    config,
    notes: notesParts.join(" "),
  };
}

// ── Verdict classification ──────────────────────────────────────────────────

/**
 * Result of classifying a backtest run against a verdict rule. Includes the
 * rule that was actually used (so the caller can persist it) plus a
 * human-readable reason that names the strategy category threshold applied.
 */
export interface VerdictClassification {
  verdict: BacktestVerdict;
  reason: string;
  /** The rule that was used (per-strategy category rule, optionally patched). */
  rule: VerdictRule;
  /** The strategy category slug used for the rule (e.g. "mean_reversion"). */
  ruleCategorySlug: string;
  /** True when verdictOverrides were applied (UI cue). */
  customized: boolean;
}

/**
 * Classify a backtest result against a verdict rule.
 *
 * @param result   The engine result to classify.
 * @param strategyId  The matched strategy id (used to look up the per-category
 *                    verdict rule via `getVerdictRuleForStrategy`).
 * @param verdictOverrides  Optional per-field overrides that win over the
 *                          per-category rule (e.g. `{ minSharpe: 1.2 }`
 *                          tightens the Sharpe bar while keeping the other
 *                          fields from the category rule).
 */
export function classifyVerdict(
  result: BacktestResult,
  strategyId: string,
  verdictOverrides?: Partial<VerdictRule>
): VerdictClassification {
  const m = result.metrics;

  // Resolve the per-strategy category rule, then patch with overrides.
  const def = getStrategyById(strategyId);
  const category = def?.category ?? "default";
  const baseRule = getVerdictRuleForStrategy(strategyId);
  const customized =
    !!verdictOverrides && Object.keys(verdictOverrides).length > 0;
  const rule: VerdictRule = customized
    ? { ...baseRule, ...verdictOverrides }
    : { ...baseRule };
  const slug = categorySlug(category);

  const reasons: string[] = [];
  let passed = true;

  if (m.totalTrades < rule.minTrades) {
    passed = false;
    reasons.push(`only ${m.totalTrades} trades (need ≥ ${rule.minTrades})`);
  }
  if (m.sharpeRatio < rule.minSharpe) {
    passed = false;
    reasons.push(
      `Sharpe ${m.sharpeRatio.toFixed(2)} < ${rule.minSharpe}`
    );
  }
  if (m.totalReturn <= rule.minTotalReturn) {
    passed = false;
    reasons.push(
      `total return ${m.totalReturn.toFixed(2)}% ≤ ${rule.minTotalReturn}`
    );
  }
  if (m.maxDrawdown > rule.maxDrawdown) {
    passed = false;
    reasons.push(
      `max DD ${(m.maxDrawdown * 100).toFixed(1)}% > ${(rule.maxDrawdown * 100).toFixed(0)}%`
    );
  }

  if (passed) {
    return {
      verdict: "passed",
      reason:
        `Passed: Sharpe ${m.sharpeRatio.toFixed(2)} ≥ ${rule.minSharpe} ` +
        `(${slug} threshold), total return ${m.totalReturn.toFixed(1)}% > ${rule.minTotalReturn}, ` +
        `max DD ${(m.maxDrawdown * 100).toFixed(1)}% ≤ ${(rule.maxDrawdown * 100).toFixed(0)}%, ` +
        `${m.totalTrades} trades ≥ ${rule.minTrades}.`,
      rule,
      ruleCategorySlug: slug,
      customized,
    };
  }
  return {
    verdict: "failed",
    reason: `Failed (${slug}${customized ? " · custom" : ""}): ${reasons.join("; ")}.`,
    rule,
    ruleCategorySlug: slug,
    customized,
  };
}

// ── Top-level runner ────────────────────────────────────────────────────────
//
// translateIdeaToConfig + runBacktest + classifyVerdict, all in one call.
// Returns everything the persist layer + API need. Does NOT throw on engine
// failure — captures the error into verdict="error" so the UI can show it.
//
// `opts` is threaded straight through to `translateIdeaToConfig` — supply
// `{ realBars, dataSource }` to run the engine on real broker/exchange bars;
// omit it (or supply empty realBars) to use the synthetic generator.
//
// `verdictOverrides` is an optional partial VerdictRule that patches the
// per-strategy category rule (overrides win per-field). It's persisted on
// the run row so the UI can show "(custom)" when applied.
//
// `onStage` is an optional sync callback invoked at each internal boundary
// (translating / fetching-bars / running / complete) so the API route can
// broadcast progress events to the realtime-svc. Sync because
// runIdeaBacktest itself is sync — emitProgress internally queues a fetch
// and never throws, so calling it from a sync context is safe.

export type IdeaBacktestStageCallback = (info: {
  stage: "translating" | "fetching-bars" | "running" | "complete";
  progress: number; // 0-100
  message: string;
}) => void;

export function runIdeaBacktest(
  idea: QmTradingIdea,
  opts?: TranslateOptions,
  onStage?: IdeaBacktestStageCallback,
  verdictOverrides?: Partial<VerdictRule>
): IdeaBacktestRun {
  onStage?.({
    stage: "translating",
    progress: 10,
    message: `Matching idea "${idea.title}" to a strategy template…`,
  });
  const translation = translateIdeaToConfig(idea, opts);
  const t0 = Date.now();

  let result: BacktestResult | null = null;
  let verdict: BacktestVerdict = "error";
  let verdictReason = "";
  let verdictRule: VerdictRule | undefined;
  let verdictRuleCustomized = false;
  let errorMessage: string | undefined;

  try {
    // The engine's first step is loading bars (either from preFetchedBars
    // or by generating synthetic OHLC). Tell the UI we're in that phase
    // before the engine call actually starts.
    onStage?.({
      stage: "fetching-bars",
      progress: 30,
      message: `Loading bars for ${translation.config.symbol} (${translation.config.bars} bars, ${translation.config.dataSource})…`,
    });
    onStage?.({
      stage: "running",
      progress: 60,
      message: `Running ${translation.template.strategyName} strategy over ${translation.config.bars} bars…`,
    });
    result = runBacktest(translation.config);
    const cls = classifyVerdict(
      result,
      translation.template.strategyId,
      verdictOverrides
    );
    verdict = cls.verdict;
    verdictReason = cls.reason;
    verdictRule = cls.rule;
    verdictRuleCustomized = cls.customized;
    onStage?.({
      stage: "complete",
      progress: 100,
      message: `Backtest complete — verdict: ${verdict}.`,
    });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    errorMessage = msg;
    verdictReason = `Engine error: ${msg}`;
  }

  const engineMs = Date.now() - t0;

  return {
    ideaId: idea.id,
    ideaTitle: idea.title,
    matchedStrategy: translation.template.strategyName,
    matchConfidence: translation.confidence,
    matchNotes: translation.notes,
    config: translation.config,
    result,
    verdict,
    verdictReason,
    verdictRule,
    verdictRuleCustomized,
    engineMs,
    dataSource: translation.config.dataSource || "yfinance",
    errorMessage,
    runAt: new Date().toISOString(),
  };
}

// ── Real-bars fetcher ──────────────────────────────────────────────────────
//
// Pick a symbol + timeframe for the idea, ask the market-data router to fetch
// real bars (MT5 → yfinance → Alpaca for intraday; Alpaca → yfinance for
// daily+), and return the result. NEVER throws — wraps everything in
// try/catch and returns `{ bars: [], source: "synthetic", attemptedSources: [],
// error: msg }` on any failure so the caller can fall back to the synthetic
// engine path without a 500.
//
// The caller (API route) decides what to do with the result:
//   • bars.length > 0  → pass { realBars, dataSource: source } to runIdeaBacktest
//   • bars.length === 0 → fall back to synthetic (runIdeaBacktest with no opts)
//                        and surface `error` as a fallbackReason on the response.

export interface FetchRealBarsResult {
  bars: OHLCVBar[];
  source: string; // "mt5" | "alpaca" | "yfinance" | "synthetic"
  attemptedSources: string[];
  error?: string;
}

export async function fetchRealBarsForIdea(
  idea: QmTradingIdea
): Promise<FetchRealBarsResult> {
  try {
    const symbol = pickSymbol(idea);
    const timeframe = timeframeForHorizon(
      String(idea.time_horizon ?? "")
    );
    // Use "alpaca" mode date anchoring (real now) — we're fetching real bars,
    // not synthetic. The router will request the appropriate recent window.
    const { start, end } = dateRangeForHorizon(
      idea.time_horizon ?? "",
      "alpaca"
    );

    const result = await fetchMarketBars({
      symbol,
      timeframe,
      startDate: start,
      endDate: end,
      preferSource: "auto",
    });

    return {
      bars: result.bars,
      source: result.source,
      attemptedSources: result.attemptedSources,
      error: result.error,
    };
  } catch (e: unknown) {
    // Defensive: fetchMarketBars is supposed to never throw, but if something
    // upstream blows up (bad idea shape, etc.) we still don't want to 500
    // the API route. Surface the error and let the caller fall back.
    const msg = e instanceof Error ? e.message : String(e);
    console.warn(
      `[idea-backtest] fetchRealBarsForIdea failed unexpectedly for idea ${idea.id}: ${msg}`
    );
    return {
      bars: [],
      source: "synthetic",
      attemptedSources: [],
      error: `Real-bars fetcher threw: ${msg}`,
    };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// buildStrategyJson() — export a strategy as a portable JSON document.
//
// The user asked for a "generate JSON for the strategy" feature. This builds a
// comprehensive, self-describing JSON document that captures everything about
// how a QmTradingIdea was translated into an executable strategy:
//
//   • idea           — the source trading idea (free-text conditions + metadata)
//   • translation    — which template matched, with what confidence + hits
//   • strategy       — the matched strategy definition (id, name, category,
//                      paramDefs, defaultParams, preferredTimeframe) — this is
//                      the serializable subset of StrategyDefinition (minus the
//                      `generate` function, which can't be JSON-encoded)
//   • backtestConfig — the exact BacktestConfig the engine consumes
//   • verdictRule    — the pass/fail thresholds applied to the backtest result
//   • backtest       — the latest backtest result (if one has been run)
//
// The document is versioned ($schema) so downstream tools can detect format
// changes. It's plain JSON — no functions, no Dates, no BigInts — so it can be
// saved to disk, checked into git, shared, or re-imported into another tool.
// ─────────────────────────────────────────────────────────────────────────────

export interface StrategyJsonDocument {
  /** Schema version tag — bump when the shape changes. */
  $schema: "quantmind.strategy.v1";
  /** ISO timestamp of when this document was generated. */
  generatedAt: string;
  /** Where this document came from. */
  source: "quant-mind-ideas";

  /** The source trading idea (free-text conditions + metadata). */
  idea: {
    id: string;
    title: string;
    description: string;
    ideaType: IdeaType;
    confidence: number;
    complexity: "low" | "medium" | "high";
    timeHorizon: TimeHorizon;
    assetClasses: string[];
    keyIndicators: string[];
    entryConditions: string[];
    exitConditions: string[];
    riskConsiderations: string[];
    tags: string[];
    sourceUrl?: string;
    sourceTitle?: string;
    createdAt?: string;
    backtestStatus?: string;
  };

  /** How the idea was matched to a built-in strategy template. */
  translation: {
    matchedStrategyId: string;
    matchedStrategyName: string;
    matchConfidence: number;
    matchHits: string[];
    notes: string;
    minMatchConfidence: number;
  };

  /** The matched strategy definition (serializable subset). */
  strategy: {
    id: string;
    name: string;
    description: string;
    category: string;
    preferredTimeframe?: string;
    paramDefs: Array<{
      name: string;
      label: string;
      defaultValue: number;
      min: number;
      max: number;
      step: number;
      description: string;
    }>;
    defaultParams: Record<string, number>;
    /** The params actually resolved for this idea (template defaults + any
     *  numbers extracted from the idea's entry/exit text). */
    resolvedParams: Record<string, number>;
  };

  /** The exact config the QuantForge backtest engine consumes. */
  backtestConfig: {
    strategyId: string;
    symbol: string;
    startDate: string;
    endDate: string;
    initialCapital: number;
    commissionPerTrade: number;
    slippagePct: number;
    positionSizePct: number;
    timeframe: string;
    dataSource: string;
    bars: number;
    strategyParams: Record<string, number>;
  };

  /** The pass/fail thresholds used to classify the backtest result. */
  verdictRule: {
    minTrades: number;
    minSharpe: number;
    minTotalReturn: number;
    maxDrawdown: number;
  };

  /** The latest backtest result, if one has been run for this idea. */
  backtest:
    | {
        verdict: BacktestVerdict;
        verdictReason: string;
        runAt: string;
        engineMs: number;
        dataSource: string;
        finalEquity: number;
        initialCapital: number;
        totalTrades: number;
        metrics: {
          totalReturn: number;
          annualizedReturn: number;
          sharpeRatio: number;
          sortinoRatio: number;
          maxDrawdown: number;
          winRate: number;
          profitFactor: number;
          expectancy: number;
        } | null;
      }
    | null;
}

/**
 * Minimal structural type for the optional `lastRun` parameter of
 * `buildStrategyJson()`. Both a fresh `IdeaBacktestRun` (from the engine) and
 * a re-hydrated `BacktestRow` (from the DB, where `result` is an untyped JSON
 * blob) satisfy this shape. Using a structural type instead of `IdeaBacktestRun`
 * directly avoids coupling the JSON builder to the full engine result type.
 */
export interface StrategyJsonBacktestInput {
  verdict: BacktestVerdict;
  verdictReason: string;
  runAt: string;
  engineMs: number;
  dataSource: string;
  result: {
    finalEquity: number;
    config: { initialCapital?: number };
    metrics: {
      totalReturn: number;
      annualizedReturn: number;
      sharpeRatio: number;
      sortinoRatio: number;
      maxDrawdown: number;
      winRate: number;
      profitFactor: number;
      expectancy: number;
      totalTrades: number;
    };
  } | null;
}

/**
 * Build a portable JSON document describing how `idea` translates into a
 * strategy + backtest config. Optionally include the latest backtest run.
 *
 * This is what the "Generate strategy JSON" feature returns — it can be
 * copied to the clipboard, downloaded as a .json file, or re-imported.
 *
 * Pure function — no side effects, no engine calls. Safe to call from a
 * Server Component or API route.
 *
 * @param idea The source trading idea.
 * @param lastRun Optional last backtest run (fresh IdeaBacktestRun or
 *   re-hydrated BacktestRow from the DB). When provided, the `backtest`
 *   section of the output is populated; otherwise it's `null`.
 */
export function buildStrategyJson(
  idea: QmTradingIdea,
  lastRun?: StrategyJsonBacktestInput | null
): StrategyJsonDocument {
  const translation = translateIdeaToConfig(idea);
  const tmpl = translation.template;

  // Look up the full strategy definition from the registry to get the
  // paramDefs + category + official description. Fall back to a minimal
  // shape if the strategy isn't registered (shouldn't happen for built-in
  // templates, but be defensive).
  const def = getStrategyById(tmpl.strategyId);
  const strategy: StrategyJsonDocument["strategy"] = {
    id: tmpl.strategyId,
    name: tmpl.strategyName,
    description: def?.description ?? tmpl.notes,
    category: def?.category ?? "Quant Mind",
    preferredTimeframe: def?.preferredTimeframe ?? tmpl.timeframe,
    paramDefs: def
      ? def.paramDefs.map((p) => ({
          name: p.name,
          label: p.label,
          defaultValue: p.defaultValue,
          min: p.min,
          max: p.max,
          step: p.step,
          description: p.description,
        }))
      : [],
    defaultParams: def?.defaultParams ?? tmpl.defaultParams,
    resolvedParams: translation.config.strategyParams ?? tmpl.defaultParams,
  };

  const cfg = translation.config;
  const backtestConfig: StrategyJsonDocument["backtestConfig"] = {
    strategyId: cfg.strategyId,
    symbol: cfg.symbol,
    startDate: cfg.startDate,
    endDate: cfg.endDate,
    initialCapital: cfg.initialCapital ?? 10000,
    commissionPerTrade: cfg.commissionPerTrade ?? 5,
    slippagePct: cfg.slippagePct ?? 0.05,
    positionSizePct: cfg.positionSizePct ?? 10,
    timeframe: cfg.timeframe ?? "1d",
    dataSource: cfg.dataSource ?? "yfinance",
    bars: cfg.bars ?? 600,
    strategyParams: cfg.strategyParams ?? {},
  };

  const backtest: StrategyJsonDocument["backtest"] = lastRun && lastRun.result
    ? {
        verdict: lastRun.verdict,
        verdictReason: lastRun.verdictReason,
        runAt: lastRun.runAt,
        engineMs: lastRun.engineMs,
        dataSource: lastRun.dataSource,
        finalEquity: lastRun.result.finalEquity,
        initialCapital: lastRun.result.config.initialCapital ?? cfg.initialCapital ?? 10000,
        totalTrades: lastRun.result.metrics.totalTrades,
        metrics: {
          totalReturn: lastRun.result.metrics.totalReturn,
          annualizedReturn: lastRun.result.metrics.annualizedReturn,
          sharpeRatio: lastRun.result.metrics.sharpeRatio,
          sortinoRatio: lastRun.result.metrics.sortinoRatio,
          maxDrawdown: lastRun.result.metrics.maxDrawdown,
          winRate: lastRun.result.metrics.winRate,
          profitFactor: lastRun.result.metrics.profitFactor,
          expectancy: lastRun.result.metrics.expectancy,
        },
      }
    : null;

  return {
    $schema: "quantmind.strategy.v1",
    generatedAt: new Date().toISOString(),
    source: "quant-mind-ideas",
    idea: {
      id: idea.id,
      title: idea.title,
      description: idea.description ?? "",
      ideaType: idea.idea_type ?? "",
      confidence: idea.confidence ?? 0,
      complexity: (idea.complexity ?? "medium") as "low" | "medium" | "high",
      timeHorizon: idea.time_horizon ?? "",
      assetClasses: (idea.asset_classes ?? []) as string[],
      keyIndicators: (idea.key_indicators ?? []) as string[],
      entryConditions: (idea.entry_conditions ?? []) as string[],
      exitConditions: (idea.exit_conditions ?? []) as string[],
      riskConsiderations: (idea.risk_considerations ?? []) as string[],
      tags: idea.tags ?? [],
      sourceUrl: idea.source_url,
      sourceTitle: idea.source_title,
      createdAt: idea.created_at,
      backtestStatus: idea.backtest_status,
    },
    translation: {
      matchedStrategyId: tmpl.strategyId,
      matchedStrategyName: tmpl.strategyName,
      matchConfidence: translation.confidence,
      matchHits: translation.hits,
      notes: translation.notes,
      minMatchConfidence: MIN_MATCH_CONFIDENCE,
    },
    strategy,
    backtestConfig,
    verdictRule: { ...getVerdictRuleForStrategy(tmpl.strategyId) },
    backtest,
  };
}
