import { AlphaDimension, DimensionStats, CategoryCoverage } from '@/types/alpha-universe';

export const ALPHA_DIMENSIONS: AlphaDimension[] = [
  { id: 'price-action', name: 'Price Action', description: 'OHLCV bars, returns, momentum, and price-derived features across multiple timeframes.', category: 'Market Data', status: 'connected', module: 'quantforge', featureKeys: ['close', 'high', 'low', 'open', 'returns_1d', 'returns_5d', 'momentum_10d', 'gap'], signalCount: 23, hypothesesTested: 48, edgeFound: 5, avgSharpe: 0.82, hitRate: 10.4, lastTested: '2025-07-10', priority: 5 },
  { id: 'volume', name: 'Volume Profile', description: 'Volume bars, relative volume, VWAP, volume-weighted returns, and accumulation/distribution.', category: 'Market Data', status: 'connected', module: 'quantforge', featureKeys: ['volume', 'rel_volume_20d', 'vwap', 'vwap_deviation', 'obv', 'vwap_cross'], signalCount: 14, hypothesesTested: 31, edgeFound: 4, avgSharpe: 0.71, hitRate: 12.9, lastTested: '2025-07-09', priority: 4 },
  { id: 'volatility', name: 'Volatility', description: 'Realized volatility, ATR, Bollinger bandwidth, range expansion, and squeeze detection.', category: 'Market Data', status: 'connected', module: 'quantforge', featureKeys: ['atr_14', 'realized_vol_20d', 'bb_width', 'bb_squeeze', 'range_pct', 'keltner_ratio'], signalCount: 18, hypothesesTested: 36, edgeFound: 5, avgSharpe: 0.93, hitRate: 13.9, lastTested: '2025-07-10', priority: 4 },
  { id: 'candlestick-patterns', name: 'Candlestick Patterns', description: 'Doji, engulfing, hammer, shooting star, harami, morning/evening star detection.', category: 'Technical', status: 'connected', module: 'quantforge', featureKeys: ['doji', 'engulfing_bull', 'engulfing_bear', 'hammer', 'shooting_star', 'harami'], signalCount: 9, hypothesesTested: 24, edgeFound: 2, avgSharpe: 0.54, hitRate: 8.3, lastTested: '2025-07-08', priority: 3 },
  { id: 'chart-patterns', name: 'Chart Patterns', description: 'Head & shoulders, double top/bottom, triangles, flags, wedges via structural analysis.', category: 'Technical', status: 'partial', module: 'quantforge', featureKeys: ['h&s', 'double_top', 'double_bottom', 'triangle', 'flag', 'wedge'], signalCount: 3, hypothesesTested: 8, edgeFound: 1, avgSharpe: 0.62, hitRate: 12.5, lastTested: '2025-07-05', priority: 3 },
  { id: 'technical-indicators', name: 'Technical Indicators', description: 'RSI, MACD, Stochastic, ADX, CCI, Williams %R, and oscillator-based signals.', category: 'Technical', status: 'connected', module: 'quantforge', featureKeys: ['rsi_14', 'macd', 'macd_signal', 'stoch_k', 'stoch_d', 'adx', 'cci', 'williams_r'], signalCount: 31, hypothesesTested: 67, edgeFound: 4, avgSharpe: 0.64, hitRate: 6.0, lastTested: '2025-07-10', priority: 3 },
  { id: 'ict-concepts', name: 'ICT / Smart Money', description: 'Fair value gaps, order blocks, liquidity sweeps, institutional candle analysis, PD arrays.', category: 'Technical', status: 'connected', module: 'quantforge', featureKeys: ['fvg_bull', 'fvg_bear', 'ob_bull', 'ob_bear', 'liq_sweep_high', 'liq_sweep_low', 'bos'], signalCount: 12, hypothesesTested: 29, edgeFound: 3, avgSharpe: 0.78, hitRate: 10.3, lastTested: '2025-07-09', priority: 4 },
  { id: 'intermarket', name: 'Intermarket Relationships', description: 'Correlations between FX, bonds, equities, commodities. DXY, yield spreads, risk-on/off.', category: 'Macro & Fundamental', status: 'connected', module: 'quantmacro', featureKeys: ['dxy_corr', 'spy_corr', 'gold_corr', 'oil_corr', 'us10y_corr', 'risk_on_off'], signalCount: 11, hypothesesTested: 19, edgeFound: 4, avgSharpe: 1.12, hitRate: 21.1, lastTested: '2025-07-10', priority: 5 },
  { id: 'economic-data', name: 'Economic Data', description: 'NFP, CPI, GDP, PMI, retail sales, employment, and surprise-based features.', category: 'Macro & Fundamental', status: 'connected', module: 'quantmacro', featureKeys: ['nfp_surprise', 'cpi_surprise', 'gdp_qoq', 'pmi_manufacturing', 'pmi_services', 'retail_sales'], signalCount: 8, hypothesesTested: 16, edgeFound: 3, avgSharpe: 0.97, hitRate: 18.8, lastTested: '2025-07-07', priority: 4 },
  { id: 'yield-curve', name: 'Yield Curve', description: '2s10s spread, 3m10s, term premium, real yields, and curve inversion signals.', category: 'Macro & Fundamental', status: 'connected', module: 'quantmacro', featureKeys: ['spread_2s10s', 'spread_3m10s', 'real_yield_10y', 'term_premium', 'curve_steepness'], signalCount: 10, hypothesesTested: 22, edgeFound: 5, avgSharpe: 1.18, hitRate: 22.7, lastTested: '2025-07-10', priority: 5 },
  { id: 'fundamentals', name: 'Fundamentals', description: 'Earnings, P/E, revenue growth, debt ratios, cash flow — equity-level fundamentals.', category: 'Macro & Fundamental', status: 'planned', module: 'quantmacro', featureKeys: ['pe_ratio', 'eps_growth', 'revenue_growth', 'debt_equity', 'free_cash_flow'], signalCount: 0, hypothesesTested: 0, edgeFound: 0, avgSharpe: null, hitRate: null, lastTested: null, priority: 2, coverageNote: 'Highest value for equity strategies. Low priority for FX-only work.' },
  { id: 'multi-timeframe', name: 'Multi-Timeframe', description: 'Alignment of signals across H1, H4, D1, W1 timeframes. Confluence scoring.', category: 'Alternative', status: 'connected', module: 'quantforge', featureKeys: ['htf_trend_d1', 'htf_trend_w1', 'tf_alignment_score', 'htf_key_level'], signalCount: 7, hypothesesTested: 15, edgeFound: 3, avgSharpe: 0.88, hitRate: 20.0, lastTested: '2025-07-09', priority: 4 },
  { id: 'seasonality', name: 'Seasonality', description: 'Day-of-week, month-end, turn-of-month, January effect, and calendar-based patterns.', category: 'Alternative', status: 'planned', module: 'quantmacro', featureKeys: ['day_of_week', 'month_effect', 'turn_of_month', 'quarter_end', 'holiday_effect'], signalCount: 0, hypothesesTested: 0, edgeFound: 0, avgSharpe: null, hitRate: null, lastTested: null, priority: 4, coverageNote: 'Completely unexplored. Alternative data category has lowest coverage.' },
  { id: 'google-trends', name: 'Google Trends', description: 'Search interest in tickers, economic terms, and fear/greed related queries.', category: 'Alternative', status: 'planned', module: 'quantmacro', featureKeys: ['ticker_search_trend', 'recession_search', 'crypto_search', 'search_momentum'], signalCount: 0, hypothesesTested: 0, edgeFound: 0, avgSharpe: null, hitRate: null, lastTested: null, priority: 2, coverageNote: 'Contrarian signal potential. Lags price by 1-2 weeks.' },
  { id: 'weather', name: 'Weather & Commodity', description: 'Temperature anomalies, drought indices, hurricane tracking for energy and ag markets.', category: 'Alternative', status: 'coming-soon', module: 'quantmacro', featureKeys: ['temp_anomaly', 'drought_index', 'hurricane_season', 'heating_deg_days'], signalCount: 0, hypothesesTested: 0, edgeFound: 0, avgSharpe: null, hitRate: null, lastTested: null, priority: 1, coverageNote: 'Niche but high-impact for energy and agricultural strategies.' },
  { id: 'sentiment', name: 'News & Social Sentiment', description: 'NLP-driven sentiment from Reuters, Bloomberg, Twitter/X, Reddit r/wallstreetbets.', category: 'Sentiment', status: 'connected', module: 'quantmacro', featureKeys: ['news_sentiment_1d', 'news_sentiment_3d', 'social_volume', 'social_sentiment', 'fear_greed_index'], signalCount: 5, hypothesesTested: 12, edgeFound: 1, avgSharpe: 0.89, hitRate: 8.3, lastTested: '2025-07-06', priority: 3 },
  { id: 'market-breadth', name: 'Market Breadth', description: 'Advance/decline, new highs/lows, McClellan oscillator, put/call ratio, breadth thrust.', category: 'Sentiment', status: 'planned', module: 'quantmacro', featureKeys: ['adv_dec_line', 'new_highs_lows', 'mcclellan_osc', 'put_call_ratio', 'breadth_thrust'], signalCount: 0, hypothesesTested: 0, edgeFound: 0, avgSharpe: null, hitRate: null, lastTested: null, priority: 3, coverageNote: 'Strong regime indicator. Pairs well with existing intermarket signals.' },
  { id: 'option-flows', name: 'Option Flows', description: 'Unusual options activity, IV skew, put/call OI, gamma exposure, max pain.', category: 'Derivatives', status: 'planned', module: 'quantmacro', featureKeys: ['unusual_volume', 'iv_skew', 'put_call_oi', 'gex', 'max_pain', 'iv_percentile'], signalCount: 0, hypothesesTested: 0, edgeFound: 0, avgSharpe: null, hitRate: null, lastTested: null, priority: 4, coverageNote: 'High priority. Option flow data shows strong predictive power in equities.' },
  { id: 'dark-pool', name: 'Dark Pool Index', description: 'Dark pool trading volume, institutional dark activity ratio, hidden liquidity signals.', category: 'Derivatives', status: 'coming-soon', module: 'quantmacro', featureKeys: ['dark_volume_pct', 'dark_activity_ratio', 'hidden_liquidity_score', 'institutional_flow'], signalCount: 0, hypothesesTested: 0, edgeFound: 0, avgSharpe: null, hitRate: null, lastTested: null, priority: 2, coverageNote: 'Data access is the bottleneck. Requires Finra ATS or institutional feed.' },
  { id: 'cot-reports', name: 'COT Reports', description: 'Commitment of Traders — commercial, non-commercial, and speculative positioning percentiles.', category: 'Derivatives', status: 'connected', module: 'quantmacro', featureKeys: ['cot_commercial_pct', 'cot_noncommercial_pct', 'cot_net_position', 'cot_change_4w', 'cot_extreme'], signalCount: 16, hypothesesTested: 28, edgeFound: 7, avgSharpe: 1.42, hitRate: 25.0, lastTested: '2025-07-10', priority: 5 },
  { id: 'on-chain', name: 'On-Chain Analytics', description: 'Blockchain data: whale movements, exchange flows, active addresses, MVRV for crypto.', category: 'Experimental', status: 'connected', module: 'quantmacro', featureKeys: ['whale_tx_count', 'exchange_inflow', 'exchange_outflow', 'active_addresses', 'mvrv_ratio'], signalCount: 4, hypothesesTested: 9, edgeFound: 2, avgSharpe: 1.05, hitRate: 22.2, lastTested: '2025-07-08', priority: 3 },
  { id: 'llm-signals', name: 'LLM-Generated Signals', description: 'AI-generated trade signals from GPT-4 analysis of market structure and narrative.', category: 'Experimental', status: 'partial', module: 'quantmind', featureKeys: ['llm_bullish_score', 'llm_bearish_score', 'llm_narrative_shift', 'llm_regime_assessment'], signalCount: 2, hypothesesTested: 5, edgeFound: 1, avgSharpe: 0.73, hitRate: 20.0, lastTested: '2025-07-04', priority: 2 },
];

export function getDimensionStats(): DimensionStats {
  const d = ALPHA_DIMENSIONS;
  return {
    total: d.length,
    connected: d.filter(x => x.status === 'connected').length,
    partial: d.filter(x => x.status === 'partial').length,
    planned: d.filter(x => x.status === 'planned').length,
    comingSoon: d.filter(x => x.status === 'coming-soon').length,
    totalSignals: d.reduce((s, x) => s + x.signalCount, 0),
    totalHypotheses: d.reduce((s, x) => s + x.hypothesesTested, 0),
  };
}

export function getCategoryCoverage(): CategoryCoverage[] {
  const cats = [...new Set(ALPHA_DIMENSIONS.map(d => d.category))];
  return cats.map(cat => {
    const dims = ALPHA_DIMENSIONS.filter(d => d.category === cat);
    const conn = dims.filter(d => d.status === 'connected' || d.status === 'partial').length;
    return { category: cat, total: dims.length, connected: conn, percentage: Math.round((conn / dims.length) * 100), dimensions: dims };
  });
}

export function getSuggestedNext(): (AlphaDimension & { score: number; reason: string })[] {
  const cov = getCategoryCoverage();
  return ALPHA_DIMENSIONS
    .filter(d => d.status === 'planned' || d.status === 'coming-soon')
    .map(d => {
      const cat = cov.find(c => c.category === d.category);
      const gap = cat ? (100 - cat.percentage) : 50;
      const score = (d.priority * 10) + (gap * 0.8) + (d.featureKeys.length * 2);
      const reason = cat && cat.percentage < 50
        ? `Critical gap: ${cat.category} is only ${cat.percentage}% covered. Adds ${d.featureKeys.length} new feature vectors.`
        : `Adds ${d.featureKeys.length} features to ${d.category}. Priority ${d.priority}/5.`;
      return { ...d, score: Math.round(score), reason };
    })
    .sort((a, b) => b.score - a.score);
}

export function getModuleDimensions(mod: string): AlphaDimension[] {
  return ALPHA_DIMENSIONS.filter(d => d.module === mod);
}
