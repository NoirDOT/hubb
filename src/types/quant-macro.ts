export interface MacroData {
  gdp?: number;
  cpi?: number;
  unemployment?: number;
  interestRate?: number;
  vix?: number;
  timestamp?: string;
  regime?: MacroRegime;
  best_pairs?: BestPair[];
  news?: NewsItem[];
  calendar?: MacroCalendarEvent[];
  composite?: number;
  risk_sentiment?: RiskSentiment;
  central_banks?: CentralBank[];
  cot?: CotDetail[];
  intermarket?: IntermarketItem[];
  economic_data?: EconomicDataCcy[];
  pair_analysis?: PairAnalysis[];
  pillar_attribution?: PillarAttribution[];
  attribution?: Record<string, unknown>;
  data_quality?: MacroDataQuality;
  /** One plan per calendar event: what above and below the forecast mean. */
  calendar_playbooks?: CalendarPlaybook[];
  /** The two cross-market factors every pair flow score reads. */
  flow_factors?: FlowFactors;
  /** Background money: Fed balance sheet plus credit spread. Free FRED data. */
  liquidity?: LiquidityForce;
  /** Published state per pair, plus the state waiting to confirm. */
  pair_states?: Record<
    string,
    { state: 'Continuation' | 'Ranging' | 'Reversal Risk'; pending?: { state: string; count: number } }
  >;
  /** USD implied policy path proxy from SOFR futures (free, delayed). */
  implied_path_usd?: {
    source: string;
    contracts: string[];
    implied_rates_pct: number[];
    expected_change_3m_pp: number | null;
    asof: string;
  } | null;
  _source?: string;
  _generatedAt?: string; // ISO timestamp of when the DB row was last written
  _empty?: boolean;
}

export interface MacroDataQuality {
  /** True when FRED_API_KEY reached the pipeline. */
  fred_key_present: boolean;
  /** How many of the 8 currencies had at least one live FRED field. */
  fred_currencies_live: number;
  /** Per currency, per field: "fred" | "fallback" | "missing". */
  field_sources?: Record<string, Record<string, string>>;
  /** Latest FRED observation date per currency × factor. */
  field_asof?: Record<string, Record<string, string>>;
  /** Latest COT record date in the snapshot (YYYY-MM-DD). */
  cot_asof?: string;
  /** Which pillars the composite uses. */
  pillars?: string;
  /** Plain-text warnings about stale or missing inputs. */
  warnings?: string[];
}

export interface RiskSentiment {
  /** Equity risk-appetite PROXY (VIX + S&P change) — NOT the canonical
   *  Crypto Fear & Greed Index. See crypto_fear_greed for that. */
  fear_greed?: number | { value: number; label: string };
  /** Canonical Crypto Fear & Greed Index (alternative.me), free API. */
  crypto_fear_greed?: { value: number; label: string; asof: string } | null;
  value?: number;
  label?: string;
  score?: number;
  bullish_factors?: { text: string }[];
  bearish_factors?: { text: string }[];
}

export interface MacroRegime {
  regime_label: string;
  vix?: number;
  hy_oas?: number;
  spx_chg?: number;
  gold_chg?: number;
  /** False ⇒ label is UNKNOWN because VIX/HY inputs were missing. */
  data_complete?: boolean;
  /** Markov-switching bear probability on SPX daily returns (0–1). */
  p_risk_off?: number | null;
  confidence?: number;
  startDate?: string;
  endDate?: string;
  description?: string;
}

export interface BestPair {
  symbol?: string;
  score?: number;
  direction?: 'long' | 'short' | string;
  conviction?: number | string;
  reason?: string;
  pair?: string;
  score_diff?: number;
  confidence?: number | string;
  base_score?: number;
  quote_score?: number;
  note?: string;
  /** Order details: entry, stop, target, size. Absent when no price data. */
  ticket?: PairTicket;
}

/** A tradeable order built from one ranked macro pair. */
export interface PairTicket {
  pair: string;
  direction: 'Long' | 'Short';
  entry: number;
  entry_type: 'market';
  stop: number;
  target: number;
  atr14: number;
  atr_pips: number;
  stop_pips: number;
  target_pips: number;
  risk_reward: number;
  lots: number;
  units: number;
  notional_usd: number;
  risk_usd: number;
  account_equity: number;
  risk_pct: number;
  est_cost_pips: number;
  drivers: string[];
  invalidation: string;
  expires: string;
  price_time: string;
  source: 'yahoo';
  warnings: string[];
  /** Cross-market flow, −99 to +99. Under ±5 reads as Mixed. */
  flow_score: number;
  flow_label: 'Bullish flows' | 'Bearish flows' | 'Mixed flows';
  /** One line per linked market: did it push with the trade this week? */
  flow_legs: FlowLeg[];
  /** Continuation / Ranging / Reversal Risk — held for 3 runs before it flips. */
  state: 'Continuation' | 'Ranging' | 'Reversal Risk';
  /** Trade / Half size / Wait. */
  action: 'Trade' | 'Half size' | 'Wait';
  state_reason: string;
  /** The state waiting to confirm, and how many runs it has shown. */
  state_pending: { state: 'Continuation' | 'Ranging' | 'Reversal Risk'; count: number };
  /** High-impact releases due now that block a new entry. */
  event_warnings: string[];
  /** Daily-close auction acceptance verdict (imbalance/balance/failed/unknown). */
  auction_state?: string;
  auction_reason?: string;
  /** Free futures volume profile (Yahoo intraday, front contract) when available. */
  futures_profile?: {
    ticker: string;
    poc: number;
    vah: number;
    val: number;
    acceptance: string;
  } | null;
}

export interface FlowLeg {
  name: string;
  ticker: string;
  change_5d_pct: number;
  pushes: 'with' | 'against' | 'neutral';
}

export interface FlowFactors {
  usd: number;
  risk: number;
  legs: FlowLeg[];
  as_of: string;
}

/** One input of the liquidity force. */
export interface LiquidityLeg {
  name: string;
  /** FRED series id, so the reader can check the number. */
  series: string;
  /** The latest value in readable units. */
  latest: number;
  /** Change over the horizon, in the unit below. */
  change: number;
  unit: string;
  pushes: 'more' | 'less' | 'flat';
  note: string;
}

/** Background liquidity, −1 (draining) to +1 (adding). */
export interface LiquidityForce {
  score: number;
  label: 'Adding' | 'Draining' | 'Flat';
  fed: number | null;
  credit: number | null;
  legs: LiquidityLeg[];
  as_of: string;
  limits: string[];
}

export interface CalendarPlaybook {
  id: string;
  date: string;
  time: string;
  currency: string;
  event: string;
  impact: string;
  forecast: string;
  previous: string;
  above: 'good' | 'bad' | 'mixed';
  above_means: string;
  below_means: string;
}

export interface Regime {
  name?: string;
  description?: string;
  startDate?: string;
  endDate?: string;
  characteristics?: string[];
  regime_label?: string;
  vix?: number;
  spx_chg?: number;
  gold_chg?: number;
  hy_oas?: number;
  data_complete?: boolean;
  p_risk_off?: number | null;
}

export interface NewsItem {
  title: string;
  url?: string;
  source?: string;
  publishedAt?: string;
  sentiment?: number | string;
  category?: string;
  impact?: string;
  currency?: string;
  relative_time?: string;
  pub?: string;
  link?: string;
  source_name?: string;
}

export type MacroNewsItem = NewsItem;

export interface MacroCalendarEvent {
  date: string;
  event: string;
  country?: string;
  importance?: 'low' | 'medium' | 'high';
  actual?: number | string;
  forecast?: number | string;
  previous?: number | string;
  time?: string;
  currency?: string;
  /** ISO UTC timestamp of the release (e.g. "2026-12-04T13:30:00Z"). */
  release_ts_utc?: string;
  /** Full ISO-8601 UTC instant. Alias of release_ts_utc. */
  ts_utc?: string;
}

export type CalendarEvent = MacroCalendarEvent;

export interface CentralBank {
  name: string;
  bank_name?: string;
  country?: string;
  currency?: string;
  rate?: number;
  policy_rate?: number;
  change?: number | string;
  rate_change?: number | string;
  lastMeeting?: string;
  nextMeeting?: string;
  next_meeting?: string;
  last_change?: string;
  stance?: 'hawkish' | 'dovish' | 'neutral';
  bias?: number | string;
  analysis?: string;
  confidence?: number;
  sources?: number;
  /** Date of the policy rate observation (YYYY-MM-DD or YYYY-MM). */
  rate_date?: string | null;
  /** Where the policy rate came from (e.g. BoC Valet V39079). */
  rate_source?: string | null;
  /** Short note about the rate series (e.g. monthly average). */
  rate_note?: string | null;
  /** Share of tracked fields sourced live from free official feeds (0–100). Replaces fabricated confidence. */
  data_live_pct?: number;
}

export interface CotDetail {
  symbol?: string;
  name?: string;
  date?: string;
  long?: number;
  short?: number;
  net?: number;
  change?: number;
  source?: CotSource;
  net_pct?: number;
  net_long_k?: number;
  lev_l?: number;
  lev_s?: number;
  corr?: number;
  ccy?: string;
  crowded?: string | number | boolean;
  cot_score?: number;
  percentile?: number;
  chg_1m?: number;
  long_pct?: number;
  short_pct?: number;
}

export type CotSource =
  | 'cftc'
  | 'ice'
  | 'custom'
  | 'csv-file'
  | 'apify'
  | 'cftc-api-json'
  | 'cftc-web'
  | 'cftc-api-csv'
  | 'snapshot'
  | 'cache';

export interface EconomicDataCcy {
  ccy: string;
  name?: string;
  rates?: Record<string, number>;
  changes?: Record<string, number>;
  currency?: string;
  policy_rate?: number;
  bias?: string;
  confidence?: number;
  composite?: number;
}

export interface IntermarketItem {
  symbol?: string;
  name?: string;
  correlation?: number;
  beta?: number;
  r2?: number;
  data?: Record<string, number>;
  corr?: number;
  asset?: string;
  currency?: string;
  relative_time?: string;
  ccy?: string;
  chg_1m?: number;
  note?: string;
  status?: string;
}

export interface PairAnalysis {
  pair?: string;
  score?: number;
  direction?: string;
  factors?: Record<string, number>;
  bias?: string;
  currency?: string;
  cot_score?: number;
  percentile?: number;
  net_long_k?: number;
  crowded?: string | number;
  key_indicators?: string;
  note?: string;
  confidence?: number;
  entry_conditions?: string;
  exit_conditions?: string;
  risk_considerations?: string;
  sl?: number;
  tp?: number;
  timeframe?: string;
  label?: string;
}

export interface PillarAttribution {
  pillar?: string;
  weight?: number;
  contribution?: number;
  detail?: string;
}

export interface ProjectNav {
  id: string;
  label: string;
  shortLabel?: string;
  icon?: string;
  sections: ProjectNavSection[];
  color?: string;
  tagline?: string;
}

export interface ProjectNavSection {
  id: string;
  label: string;
  icon?: string;
  group?: string;
}

export interface FeatureEdgeResults {
  edges?: FeatureEdge[];
  totalEdges?: number;
  byPair?: Record<string, number>;
  top_edges?: FeatureEdge[];
  edge_count?: number;
  best_per_pair?: Record<string, unknown[]>;
  confirmed_edges?: unknown[];
  features_tested?: number;
  pairs_tested?: number;
  total_tests?: number;
  summary?: string;
  generated_at?: string;
  other?: Record<string, unknown>;
  featureResults?: any[];
}

export interface FeatureEdge {
  pair: string;
  feature: string;
  direction?: string;
  strength?: number;
  pValue?: number;
  hold_days?: number;
  sharpe?: number;
  win_rate?: number;
  ic?: number;
  perm_p?: number;
  cagr?: number;
  max_dd?: number;
}

export interface FeatureComboResults {
  combos?: FeatureCombo[];
  totalCombos?: number;
  byPair?: Record<string, number>;
  top_combos?: FeatureCombo[];
  total_combos_tested?: number;
  combos_beating_single?: number;
  by_time_horizon?: Record<string, unknown>;
  analysis?: string;
  pairs_tested?: number;
  total_tests?: number;
  summary?: string;
  generated_at?: string;
  confirmed_edges?: unknown[];
  improvement_rate?: number;
  best_per_pair?: Record<string, unknown[]>;
  other?: Record<string, unknown>;
  best_single_feature?: any;
  worst_combo?: any;
  best_combo?: any;
  correlation_matrix?: any;
  feature_importance?: any;
  regime_filter_results?: any;
  insights?: string[];
  data_quality?: any;
}

export interface FeatureCombo {
  pair: string;
  features: string[];
  direction?: string;
  score?: number;
  sharpe?: number;
  edge?: unknown;
  combo_name?: string;
  method?: string;
  hold_days?: number;
  best_single_sharpe?: number;
  ic?: number;
  perm_p?: number;
}
