// ─── Navigation ────────────────────────────────────────────────────────────

export type ProjectId = "quantmacro" | "edgelog";

export interface ProjectNav {
  id: ProjectId;
  label: string;
  shortLabel: string;
  icon: string; // lucide icon name
  sections: SectionNav[];
  color: string;
  tagline?: string; // optional footer tagline
}

export interface SectionNav {
  id: string;
  label: string;
  icon: string;
  group?: string; // Optional group header for sidebar demarcation (e.g. "BUILD", "TEST")
}

// ─── Strategy Catalog ──────────────────────────────────────────────────────

export interface Strategy {
  id: string;
  name: string;
  concept: string;
  category: "ICT/SMC" | "Price Action" | "Momentum" | "Mean Reversion" | "Macro" | "Hybrid";
  timeframe: string;
  instruments: string[];
  entryRules: string[];
  invalidation: string;
  rMultiple: number;
  winRate: number;
  sampleSize: number;
  confidence: number;
  tags: string[];
  status: "active" | "testing" | "archived";
}

// ─── Bots ──────────────────────────────────────────────────────────────────

export interface Bot {
  id: string;
  name: string;
  strategy: string;
  instrument: string;
  status: "running" | "paused" | "stopped";
  pnl: number;
  pnlPct: number;
  trades: number;
  winRate: number;
  sharpe: number;
  livePrice?: number;
  deployedAt: string;
}

// ─── Backtest ──────────────────────────────────────────────────────────────

export interface Backtest {
  id: string;
  strategy: string;
  instrument: string;
  timeframe: string;
  from: string;
  to: string;
  totalReturn: number;
  sharpe: number;
  maxDrawdown: number;
  winRate: number;
  trades: number;
  status: "passed" | "failed" | "review" | "testing";
}

// ─── Signal ────────────────────────────────────────────────────────────────

export interface Signal {
  id: string;
  strategy: string;
  instrument: string;
  direction: "long" | "short";
  entryPrice: number;
  livePrice: number;
  delta: number;
  strength: "strong" | "medium" | "weak";
  timeframe: string;
  session: string;
  timestamp: string;
}

// ─── Journal / EdgeLog ─────────────────────────────────────────────────────

export interface JournalEntry {
  id: string;
  date: string;
  title: string;
  content: string;
  session: string;
  bias: "bullish" | "bearish" | "neutral";
  tags: string[];
}

export interface Trade {
  id: string;
  instrument: string;
  direction: "long" | "short";
  entryPrice: number;
  exitPrice: number | null;
  size: number;
  rMultiple: number | null;
  pnl: number | null;
  status: "open" | "closed" | "cancelled";
  setup: string;
  entryDate: string;
  exitDate: string | null;
  notes: string;
}

export interface Playbook {
  id: string;
  name: string;
  setup: string;
  conditions: string[];
  rules: string[];
  rTarget: number;
  instruments: string[];
  notes: string;
  trades: number;
  winRate: number;
}

// ─── Quant Mind ────────────────────────────────────────────────────────────

export interface KnowledgeArticle {
  id: string;
  title: string;
  source: "arxiv" | "reuters" | "bloomberg" | "other";
  url: string;
  summary: string;
  tags: string[];
  relevance: number;
  date: string;
  backtestable: boolean;
}

export interface Paper {
  id: string;
  title: string;
  authors: string[];
  abstract: string;
  tags: string[];
  relevance: number;
  date: string;
  arxivId?: string;
}

export interface Concept {
  id: string;
  name: string;
  description: string;
  source: string;
  tags: string[];
  status: "idea" | "testing" | "validated";
  relatedStrategies: string[];
}

// ─── Quant Macro (legacy mock-data section — kept for Hub/Forge/Mind/EdgeLog pages) ───

export interface MacroIndicator {
  id: string;
  name: string;
  currency: string;
  value: number;
  prev: number;
  change: number;
  type: "CPI" | "GDP" | "Employment" | "Rate" | "Yield" | "PMI" | "Retail" | "Housing";
  trend: "up" | "down" | "flat";
  lastUpdated: string;
}

export interface YieldCurvePoint {
  tenor: string;
  yield: number;
  prevYield: number;
  weeks: YieldWeekData[];
}

export interface YieldWeekData {
  week: string;
  yield: number;
}

export interface FXPair {
  id: string;
  pair: string;
  price: number;
  change: number;
  changePct: number;
  high24h: number;
  low24h: number;
  bias: "bullish" | "bearish" | "neutral";
  strength: number;
  history: number[];
}

export interface CalendarEvent {
  id: string;
  date: string;
  time: string;
  currency: string;
  event: string;
  impact: "high" | "medium" | "low";
  forecast: string;
  previous: string;
  actual?: string;
  /** ISO UTC timestamp of the release (e.g. "2026-12-04T13:30:00Z"). */
  release_ts_utc?: string;
}

export interface WatchlistItem {
  id: string;
  symbol: string;
  name: string;
  price: number;
  change: number;
  changePct: number;
  bias: "risk-on" | "neutral" | "risk-off";
  notes: string;
}

// ─── Chart Data ────────────────────────────────────────────────────────────

export interface ChartPoint {
  label: string;
  [key: string]: string | number;
}

export interface ChipOption {
  id: string;
  label: string;
}

// ─── Hub mock-data shapes (used by src/lib/hub-data.ts + Hub components) ────
// Permissive interfaces matching what hub-data.ts emits; the consuming
// components access fields freely, so an index signature keeps TS happy
// without coupling to any strict payload contract.

export interface BotRow {
  id: string;
  name: string;
  strategy: string;
  instrument: string;
  status: "running" | "paused" | "stopped" | string;
  pnl: number;
  pnlPct: number;
  trades: number;
  winRate: number;
  sharpe: number;
  deployedAt: string;
  [k: string]: unknown;
}

export interface PaperPosition {
  id: string;
  strategy_id: string;
  symbol: string;
  direction: "LONG" | "SHORT" | string;
  entry: number;
  current: number;
  size: number;
  pnl: number;
  pnlPct: number;
  openedAt: string;
  status: string;
  thesis?: string;
  [k: string]: unknown;
}

export interface AiBrief {
  id: string;
  lens?: string;
  createdAt: string;
  regimeLabel?: string;
  headline?: string;
  synthesis?: string;
  briefing?: string;
  patterns?: any[];
  setups?: any[];
  scenarios?: any[];
  crossAssetMatrix?: any[];
  sources?: string[];
  dataSource?: string;
  [k: string]: unknown;
}

// Permissive Hub mock types — accept whatever shape the hub-data mock emits.
// Real Hub pages access fields freely so an index signature avoids coupling.
export interface AssetRegime {
  asset: string;
  yahooSymbol?: string;
  status?: string;
  current_bull_prob_pct?: number;
  current_bear_prob_pct?: number;
  regime?: string;
  dynamic_kelly_pct?: number;
  base_kelly_pct?: number;
  latest_close?: number;
  latest_date?: string;
  p_bull_to_bear?: number;
  p_bear_to_bull?: number;
  kelly_reduction_pct?: number;
  bull_expected_duration_days?: number;
  bear_expected_duration_days?: number;
  bull_mean_daily_pct?: number;
  bear_mean_daily_pct?: number;
  bull_vol_daily_pct?: number;
  bear_vol_daily_pct?: number;
  regime_action?: string;
  [k: string]: unknown;
}

export interface FractalSnapshot {
  date: string;
  generated_at: string;
  risk_profile: string;
  base_kelly_pct: number;
  vix_regime?: {
    vix_level: number;
    regime: string;
    santa_filter_pass: boolean;
  };
  assets: AssetRegime[];
  source?: string;
  [k: string]: unknown;
}

export interface TickerQuote {
  symbol: string;
  label: string;
  price: number;
  changePct: number;
  [k: string]: unknown;
}

export interface HubAlert {
  id: string;
  severity: string;
  title: string;
  detail: string;
  time: string;
  source: string;
  [k: string]: unknown;
}

export interface NewsItem {
  id?: string;
  title?: string;
  headline?: string;
  url?: string;
  source?: string;
  publishedAt?: string;
  time?: string;
  citedIn?: string;
  sentiment?: string | number;
  category?: string;
  impact?: string;
  currency?: string;
  relative_time?: string;
  pub?: string;
  link?: string;
  source_name?: string;
  [k: string]: unknown;
}

export interface DataCheck {
  id: string;
  label: string;
  status: string;
  detail: string;
  lastUpdated: string;
  [k: string]: unknown;
}

export interface MacroData {
  timestamp?: string;
  regime?: unknown;
  risk_profile?: string;
  vix?: number;
  spx_change_pct?: number;
  gold_change_pct?: number;
  dxy_change_pct?: number;
  tenyr_yield?: number;
  best_pairs?: unknown;
  central_banks?: any[];
  cot?: Record<string, any>;
  [k: string]: unknown;
}
