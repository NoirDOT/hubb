// ─── Enum-like types ─────────────────────────────────────────────────────────

export type IdeaType = string
  | 'general_insight';

export type BacktestStatus = string
  | 'testing'
  | 'passed';

export type Complexity = string
  | 'high'
  | 'low'
  | 'medium';

export type TimeHorizon = string
  | 'position';

export type AssetClass = string
  | 'forex'
  | 'indices'
  | 'fx';

export type SourceType = string
  | 'substack'
  | 'aggregator'
  | 'blog'
  | 'research'
  | 'data'
  | 'tools'
  | 'other'
  | 'academic'
  | 'reddit';

export type SourceCategory = string
  | 'substack_feeds'
  | 'quantitative_blogs'
  | 'arxiv_papers'
  | 'ssrn_papers'
  | 'central_bank_research'
  | 'hedge_fund_research'
  | 'quant_forums'
  | 'reddit_communities'
  | 'macro_research'
  | 'trading_education'
  | 'other'
  | 'commodities'
  | 'indices_equities'
  | 'technical_analysis';

export type SourcePriority = string
  | 'critical';

// ─── Core entities ──────────────────────────────────────────────────────────

export interface QmArticle {
  id?: string;
  title?: string;
  summary?: string;
  source?: string;
  url?: string;
  publishedAt?: string;
  published_date?: string;
  sentiment?: number;
  tags?: string[];
  relevance_score?: number;
  fetched_at?: string;
  source_name?: string;
  source_type?: string;
  content_text?: string;
  word_count?: number;
  source_url?: string;
  source_title?: string;
  author?: string;
  _source?: string;
  link?: string;
  pub?: string;
  status?: string;
  generated_at?: string;
  report_id?: string;
  extracted_ideas_count?: number;
}

export interface QmTradingIdea {
  id: string;
  title: string;
  hypothesis?: string;
  status?: string;
  createdAt?: string;
  updatedAt?: string;
  created_at?: string;
  updated_at?: string;
  expectedEdge?: number;
  confidence?: number;
  tags?: string[];
  description?: string;
  idea_type?: IdeaType;
  backtest_status?: BacktestStatus;
  complexity?: Complexity;
  time_horizon?: TimeHorizon;
  asset_classes?: AssetClass[] | string[];
  source_url?: string;
  source_title?: string;
  key_indicators?: string | string[];
  entry_conditions?: string | string[];
  exit_conditions?: string | string[];
  risk_considerations?: string | string[];
  notes?: string;
  author?: string;
  sl?: number;
  tp?: number;
  timeframe?: string;
  reason?: string;
  source?: string;
  verdict?: string;
  backtest_summary?: string;
  followup_notes?: string;
}

export interface QmReport {
  id?: string;
  title?: string;
  summary?: string;
  content?: string;
  type?: string;
  status?: string;
  createdAt?: string;
  updatedAt?: string;
  tags?: string[];
  ideaId?: string;
  report_id?: string;
  generated_at?: string;
  content_text?: string;
  period_covered?: string;
  lessonText?: string;
  recommendations?: string[];
  top_ideas?: unknown[];
  attribution?: Record<string, unknown>;
  analysis?: string;
  risk_considerations?: string;
  key_indicators?: string;
  entry_conditions?: string;
  exit_conditions?: string;
  improvement_rate?: number;
  label?: string;
  total_sources?: number;
  total_ideas?: number;
  total_articles?: number;
  top_edges?: unknown[];
  extracted_ideas_count?: number;
  notes?: string;
  confidence?: number;
  author?: string;
}

export interface QmSource {
  id?: string;
  name: string;
  url?: string;
  type?: SourceType;
  category?: SourceCategory;
  priority?: SourcePriority;
  active?: boolean;
  lastFetchedAt?: string;
  tags?: string[];
}

export interface QmAnalytics {
  totalIdeas?: number;
  totalArticles?: number;
  totalSources?: number;
  avgConfidence?: number;
  avgEdge?: number;
  byStatus?: Record<string, number>;
  byType?: Record<string, number>;
  byAssetClass?: Record<string, number>;
  totals?: Record<string, number | undefined>;
  total_ideas?: number;
  total_articles?: number;
  total_sources?: number;
  top_ideas?: unknown[];
  top_edges?: unknown[];
  top_sources_by_article_count?: unknown[];
  extracted_ideas_count?: number;
  by_idea_type?: Record<string, number>;
  by_confidence_bucket?: Record<string, number>;
  by_backtest_status?: Record<string, number>;
  by_time_horizon?: Record<string, number>;
  improvement_rate?: number;
  by_asset_class?: Record<string, number>;
  _source?: unknown;
}

export interface ExtractedIdeaLLM {
  title: string;
  hypothesis: string;
  idea_type?: IdeaType;
  asset_classes?: AssetClass[];
  time_horizon?: TimeHorizon;
  confidence?: number;
  expectedEdge?: number;
  source?: string;
  source_url?: string;
  entry_conditions?: string | string[];
  exit_conditions?: string | string[];
  key_indicators?: string | string[];
  risk_considerations?: string | string[];
  description?: string;
  complexity?: Complexity;
}
