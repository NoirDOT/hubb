// ─── Macro engine types — mirror of macro_data.json shape ──────────────────
//
// These types are also re-exported from `src/types/quant-macro.ts` for the UI
// layer. We keep the engine-local copies here for self-containment; the engine
// modules import from this file, the API/UI layers can import from either.

import type {
  BestPair,
  CalendarEvent,
  CentralBank,
  CotDetail,
  EconomicDataCcy,
  IntermarketItem,
  MacroData,
  NewsItem,
  PairAnalysis,
  PairTicket,
  PillarAttribution,
  Regime,
  RiskSentiment,
} from "@/types/quant-macro";

// Re-export so engine modules have a single import surface.
//
// `IntermarketRow` is identical in shape to `IntermarketItem` from the public
// types, but we re-export under the engine-local name to match the function
// signatures described in the spec.
export type {
  BestPair,
  CalendarEvent,
  CentralBank,
  CotDetail,
  EconomicDataCcy,
  IntermarketItem,
  MacroData as MacroDataPayload,
  NewsItem,
  PairAnalysis,
  PairTicket,
  PillarAttribution,
  Regime,
  RiskSentiment,
};

// Engine-local alias so the spec's `IntermarketRow` name resolves.
export type IntermarketRow = IntermarketItem;

// ─── Engine-internal types (not part of the public JSON payload) ────────────

/** A single CFTC COT observation row from the Socrata API. */
export interface CotRecord {
  date: string;       // ISO date string (YYYY-MM-DD)
  market_name: string;
  long_all: number;
  short_all: number;
  open_interest: number;
  net_lev: number;    // long_all - short_all
  net_pct: number;
  contract?: string;
  asset?: string;
  currency?: string;    // net_lev / open_interest
  // Engine-internal aliases used by the FRED source mapping.
  long?: number;
  short?: number;
  net?: number;
  long_chg?: number;
  short_chg?: number;
  net_chg?: number;
}

/** A single FRED observation — `{ date: "2024-01-01", value: 3.4 }`. */
export interface FredObservation {
  date: string;
  value: number;
}

export type FredSeries = FredObservation[];

/** Maps a currency → factor → FRED series observations. */
export type FredDataMap = Record<
  string,
  Partial<Record<FredFactor, FredSeries>>
>;

/** Factors tracked per currency in FRED_SERIES. */
export type FredFactor =
  | "rate"
  | "cpi"
  | "unemp"
  | "yield2y"
  | "yield10y"
  | "credit_hy"
  | "gdp";

/** Per-currency fundamentals extracted from FRED data. */
export interface CurrencyDetails {
  current_rate: number;
  policy_path_3m: number;
  cpi_yoy: number;
  unemp: number;
  unemp_chg_6m: number;
  gdp_yoy: number;
  yield10y: number;
  /** Change in CPI YoY vs 3 months ago (pp) — inflation momentum, composite v2. */
  cpi_yoy_chg_3m?: number;
  /** Change in GDP YoY vs 1 year ago (pp) — growth momentum, composite v2. */
  gdp_yoy_chg_1y?: number;
  /** Average of the last 3 monthly CPI % changes — trend nowcast pace. */
  cpi_mom3_avg?: number;
  /** Damped trend extrapolation of GDP YoY (nowcast-lite, labelled as trend). */
  gdp_yoy_next_trend?: number;
}

/**
 * Where one fundamentals field came from.
 *   - "fred"     live or cached FRED observation
 *   - "official" live observation from a central-bank portal or BIS feed
 *   - "fallback" hardcoded KNOWN_RATES / LAST_MOVE value (stale — never trade on it)
 *   - "missing"  no value at all
 */
export type CurrencyFieldSource = "fred" | "official" | "fallback" | "missing";

/** Field provenance for one currency. */
export type CurrencyFieldSources = Partial<
  Record<keyof CurrencyDetails, CurrencyFieldSource>
>;

export type DetailsMap = Record<string, Partial<CurrencyDetails>>;

/** Output of `computeRegime()`. */
export interface RegimeResult {
  regime_label: Regime["regime_label"];
  vix: number;
  hy_oas: number;
  spx_chg: number;
  gold_chg: number;
  /** False when VIX or HY OAS data was missing — label reads UNKNOWN, never a default RISK_ON. */
  data_complete?: boolean;
  /** Markov-switching bear-state probability on SPX returns (0–1), when fittable. */
  p_risk_off?: number | null;
}

/** Output of `computeFearGreed()`. */
export interface FearGreedResult {
  value: number;
  label: string;
}

/** Output of `computeRiskSentiment()`. */
export interface RiskSentimentResult {
  bullish_factors: { text: string }[];
  bearish_factors: { text: string }[];
  /** Canonical Crypto Fear & Greed Index (alternative.me); null when fetch failed. */
  crypto_fear_greed?: { value: number; label: string; asof: string } | null;
}

/** Composite + attribution per currency. */
export interface CompositeResult {
  composite: Record<string, number>;
  attribution: Record<string, PillarAttribution>;
}

/** Output of `computeMacroFundamentals()`. */
export interface MacroFundamentalsResult {
  monetary_sc: Record<string, number>;
  inflation_sc: Record<string, number>;
  growth_sc: Record<string, number>;
  details: DetailsMap;
  /** Per-currency, per-field provenance so callers can label stale data. */
  sources: Record<string, CurrencyFieldSources>;
  /** Latest FRED observation date per currency × factor (YYYY-MM-DD). */
  asOf?: Record<string, Record<string, string>>;
  /** Plain-text warnings about stale or missing inputs. Empty when all live. */
  warnings: string[];
}

/** Bias labels used in pair_analysis notes. */
export const BIAS_LABELS: Record<string, string> = {
  HAWKISH: "hawkish",
  DOVISH: "dovish",
  NEUTRAL: "neutral",
} as const;
