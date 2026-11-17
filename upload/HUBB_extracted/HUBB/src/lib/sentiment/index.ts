// ============================================================
// QuantForge – News/Sentiment Integration & On-chain Crypto Analytics
// Ported from python-engine/app/engine/sentiment.py
//
// News/Sentiment:
//   - Fetch news from Alpaca news API (HTTP via fetch())
//   - Keyword-based sentiment scoring (bullish/bearish/alert word lists)
//   - Expose as indicator signal source
//
// On-chain Crypto Analytics:
//   - Simulated on-chain metrics (whale movements, exchange flows, funding)
//   - Seeded PRNG (deterministic per symbol) — mirrors numpy RandomState
//   - In production, these would come from Glassnode / CoinGlass / Dune
//
// Pure-math port: numpy → seeded LCG + plain arrays; pandas.bdate_range →
// custom business-day generator.
// ============================================================

// ── Keyword Lists (ported verbatim) ──────────────────────────

export const BULLISH_KEYWORDS: string[] = [
  'surge', 'rally', 'breakout', 'bullish', 'upgrade', 'beat', 'exceed', 'growth',
  'profit', 'gain', 'high', 'record', 'strong', 'positive', 'optimism', 'buy',
  'accumulate', 'outperform', 'upgrade', 'launch', 'partnership', 'adoption',
];

export const BEARISH_KEYWORDS: string[] = [
  'crash', 'plunge', 'bearish', 'downgrade', 'miss', 'decline', 'loss', 'drop',
  'low', 'weak', 'negative', 'pessimism', 'sell', 'dump', 'underperform',
  'risk', 'regulatory', 'ban', 'hack', 'exploit', 'liquidation', 'fear',
];

export const ALERT_KEYWORDS: string[] = [
  'sec', 'fed', 'rate', 'inflation', 'recession', 'war', 'sanctions',
  'emergency', 'halt', 'circuit breaker', 'black swan',
];

// ── Sentiment Scoring ───────────────────────────────────────

export interface SentimentScore {
  score: number;
  magnitude: number;
  bullish_keywords: number;
  bearish_keywords: number;
  alert_keywords: number;
  label: 'bullish' | 'bearish' | 'neutral';
}

/**
 * Score sentiment of a text using keyword matching.
 *
 * Returns score from -1.0 (very bearish) to +1.0 (very bullish).
 * Mirrors python-engine `score_sentiment`.
 */
export function scoreSentiment(text: string): SentimentScore {
  const textLower = (text || '').toLowerCase();

  let bullishCount = 0;
  let bearishCount = 0;
  let alertCount = 0;

  for (const kw of BULLISH_KEYWORDS) {
    if (textLower.includes(kw)) bullishCount += 1;
  }
  for (const kw of BEARISH_KEYWORDS) {
    if (textLower.includes(kw)) bearishCount += 1;
  }
  for (const kw of ALERT_KEYWORDS) {
    if (textLower.includes(kw)) alertCount += 1;
  }

  const total = bullishCount + bearishCount;
  let score = 0;
  if (total > 0) {
    score = (bullishCount - bearishCount) / total;
  }

  // Alert modifier — reduce confidence during alerts
  if (alertCount > 0) {
    score *= 0.7;
  }

  const magnitude = Math.min(1.0, total / 5);
  const label: SentimentScore['label'] =
    score > 0.2 ? 'bullish' : score < -0.2 ? 'bearish' : 'neutral';

  return {
    score: Math.round(score * 1000) / 1000,
    magnitude: Math.round(magnitude * 1000) / 1000,
    bullish_keywords: bullishCount,
    bearish_keywords: bearishCount,
    alert_keywords: alertCount,
    label,
  };
}

// ── Alpaca News Fetcher ─────────────────────────────────────

export interface AlpacaArticle {
  id: string;
  headline: string;
  source: string;
  url: string;
  created_at: string;
  sentiment: SentimentScore;
}

export interface AlpacaNewsResult {
  symbol: string;
  articles: AlpacaArticle[];
  total_articles: number;
  avg_sentiment: number;
  sentiment_label: 'bullish' | 'bearish' | 'neutral';
  sentiment_distribution: {
    bullish: number;
    neutral: number;
    bearish: number;
  };
  error?: string;
}

/**
 * Fetch news from Alpaca news API.
 *
 * Mirrors python-engine `fetch_alpaca_news`. Uses native fetch() instead of httpx.
 * Returns a structured result — never throws (network errors become { error } field).
 *
 * @param apiKey     Alpaca API key ID
 * @param apiSecret  Alpaca API secret key
 * @param symbol     Ticker symbol (default "SPY")
 * @param limit      Max number of articles (default 20)
 */
export async function fetchAlpacaNews(
  apiKey: string,
  apiSecret: string,
  symbol = 'SPY',
  limit = 20,
): Promise<AlpacaNewsResult> {
  if (!apiKey || !apiSecret) {
    return {
      symbol,
      articles: [],
      total_articles: 0,
      avg_sentiment: 0,
      sentiment_label: 'neutral',
      sentiment_distribution: { bullish: 0, neutral: 0, bearish: 0 },
      error: 'Missing Alpaca API credentials',
    };
  }

  try {
    const url = `https://data.alpaca.markets/v1beta1/news?symbols=${encodeURIComponent(symbol)}&limit=${limit}`;
    const headers: Record<string, string> = {
      'APCA-API-KEY-ID': apiKey,
      'APCA-API-SECRET-KEY': apiSecret,
    };

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000);

    const response = await fetch(url, { headers, signal: controller.signal });
    clearTimeout(timeoutId);

    if (!response.ok) {
      return {
        symbol,
        articles: [],
        total_articles: 0,
        avg_sentiment: 0,
        sentiment_label: 'neutral',
        sentiment_distribution: { bullish: 0, neutral: 0, bearish: 0 },
        error: `Alpaca API returned ${response.status}`,
      };
    }

    const data = (await response.json()) as { news?: Array<Record<string, unknown>> };
    const rawArticles = data.news ?? [];

    const scoredArticles: AlpacaArticle[] = [];
    const sentiments: number[] = [];

    for (const article of rawArticles) {
      const headline = String(article.headline ?? '');
      const summary = String(article.summary ?? '');
      const text = `${headline} ${summary}`;

      const sentiment = scoreSentiment(text);
      sentiments.push(sentiment.score);

      scoredArticles.push({
        id: String(article.id ?? ''),
        headline,
        source: String(article.source ?? ''),
        url: String(article.url ?? ''),
        created_at: String(article.created_at ?? ''),
        sentiment,
      });
    }

    const avgSentiment =
      sentiments.length > 0
        ? sentiments.reduce((a, b) => a + b, 0) / sentiments.length
        : 0;

    const distribution = {
      bullish: scoredArticles.filter((a) => a.sentiment.label === 'bullish').length,
      neutral: scoredArticles.filter((a) => a.sentiment.label === 'neutral').length,
      bearish: scoredArticles.filter((a) => a.sentiment.label === 'bearish').length,
    };

    return {
      symbol,
      articles: scoredArticles,
      total_articles: scoredArticles.length,
      avg_sentiment: Math.round(avgSentiment * 1000) / 1000,
      sentiment_label:
        avgSentiment > 0.2 ? 'bullish' : avgSentiment < -0.2 ? 'bearish' : 'neutral',
      sentiment_distribution: distribution,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      symbol,
      articles: [],
      total_articles: 0,
      avg_sentiment: 0,
      sentiment_label: 'neutral',
      sentiment_distribution: { bullish: 0, neutral: 0, bearish: 0 },
      error: message,
    };
  }
}

// ── Sentiment Signal Generation ─────────────────────────────

export interface SentimentSignal {
  signal: -1 | 0 | 1;
  confidence: number;
  avg_sentiment?: number;
  label: 'bullish' | 'bearish' | 'neutral';
  articles_analyzed: number;
}

/**
 * Generate a trading signal from sentiment analysis.
 * +1 = bullish, -1 = bearish, 0 = neutral.
 * Mirrors python-engine `analyze_sentiment_signal`.
 */
export function analyzeSentimentSignal(
  articles: Array<{ sentiment?: { score?: number } }>,
  lookback = 10,
): SentimentSignal {
  if (!articles || articles.length === 0) {
    return { signal: 0, confidence: 0, label: 'neutral', articles_analyzed: 0 };
  }

  const recent = articles.slice(0, Math.min(lookback, articles.length));
  const scores: number[] = [];
  for (const a of recent) {
    const s = a.sentiment?.score ?? 0;
    scores.push(s);
  }

  if (scores.length === 0) {
    return { signal: 0, confidence: 0, label: 'neutral', articles_analyzed: 0 };
  }

  const avgScore = scores.reduce((a, b) => a + b, 0) / scores.length;
  const confidence = Math.min(1.0, Math.abs(avgScore) * 2 + (scores.length / lookback) * 0.3);

  let signal: -1 | 0 | 1 = 0;
  let label: SentimentSignal['label'] = 'neutral';
  if (avgScore > 0.3) {
    signal = 1;
    label = 'bullish';
  } else if (avgScore < -0.3) {
    signal = -1;
    label = 'bearish';
  }

  return {
    signal,
    confidence: Math.round(confidence * 1000) / 1000,
    avg_sentiment: Math.round(avgScore * 1000) / 1000,
    label,
    articles_analyzed: recent.length,
  };
}

// ── On-chain Crypto Analytics ───────────────────────────────

/**
 * Seeded PRNG — small LCG (Linear Congruential Generator).
 *
 * Python used `np.random.RandomState(hash(symbol) % 2**31)` which is a
 * Mersenne Twister seeded from a hash. We can't fully reproduce MT19937
 * here in pure JS, but a seeded LCG gives us the same essential property:
 * deterministic-per-symbol output with reasonable uniformity.
 */
class SeededRng {
  private state: number;
  constructor(seed: number) {
    // LCG constants from Numerical Recipes
    this.state = (seed >>> 0) || 1;
  }
  /** Uniform float in [0, 1). */
  next(): number {
    // state = (state * 1664525 + 1013904223) mod 2^32
    this.state = (Math.imul(this.state, 1664525) + 1013904223) >>> 0;
    return this.state / 0x100000000;
  }
  /** Uniform float in [min, max). */
  uniform(min: number, max: number): number {
    return min + this.next() * (max - min);
  }
  /** Sample `n` uniforms in [min, max). */
  uniformArray(min: number, max: number, n: number): number[] {
    const out = new Array<number>(n);
    for (let i = 0; i < n; i++) out[i] = this.uniform(min, max);
    return out;
  }
}

/** FNV-1a hash of a string — used to seed the PRNG from the symbol name. */
function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Generate `n` business days ending today (YYYY-MM-DD strings, Mon-Fri only). */
function businessDayRange(n: number): string[] {
  const out: string[] = [];
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  let collected = 0;
  while (collected < n) {
    const day = d.getUTCDay(); // 0=Sun, 6=Sat
    if (day !== 0 && day !== 6) {
      out.unshift(d.toISOString().slice(0, 10));
      collected += 1;
    }
    d.setUTCDate(d.getUTCDate() - 1);
  }
  return out;
}

export interface OnchainDailyPoint {
  date: string;
  whale_transactions: number;
  exchange_inflow: number;
  exchange_outflow: number;
  net_flow: number;
  funding_rate: number;
  open_interest_b: number;
  active_addresses: number;
  nvt_ratio: number;
  mvrv_z: number;
}

export interface OnchainMetricsResult {
  symbol: string;
  days: number;
  data_source: 'simulated';
  note: string;
  daily_data: OnchainDailyPoint[];
  current_summary: {
    net_flow_7d: number;
    avg_funding_rate: number;
    whale_activity: 'high' | 'normal';
    mvrv_zone: 'overvalued' | 'undervalued' | 'fair';
    nvt_trend: 'rising' | 'falling';
  };
  signals: {
    net_flow: -1 | 0 | 1;
    whale: -1 | 1;
    funding: -1 | 0 | 1;
    mvrv: -1 | 0 | 1;
    composite: number;
    composite_label: 'bullish' | 'bearish' | 'neutral';
  };
}

/**
 * Generate simulated on-chain metrics for crypto analytics.
 *
 * In production these would come from Glassnode, CoinGlass, Dune Analytics, etc.
 * The simulated data provides realistic distributions for strategy development.
 *
 * Mirrors python-engine `generate_onchain_metrics`.
 */
export function generateOnchainMetrics(symbol = 'BTC', days = 30): OnchainMetricsResult {
  const seed = hashString(symbol) % 0x80000000; // mod 2^31 (Python used % 2**31)
  const rng = new SeededRng(seed);
  const dates = businessDayRange(days);

  // Simulated metrics with realistic ranges
  const whaleTransactions = rng.uniformArray(50, 500, days);
  const exchangeInflow = rng.uniformArray(1000, 5000, days);
  const exchangeOutflow = rng.uniformArray(1200, 5500, days);
  const netFlow = exchangeOutflow.map((v, i) => v - exchangeInflow[i]); // Positive = bullish
  const fundingRate = rng.uniformArray(-0.05, 0.05, days);
  const openInterest = rng.uniformArray(10, 25, days).map((v) => v * 1e9);
  const activeAddresses = rng.uniformArray(800000, 1200000, days);
  const nvtRatio = rng.uniformArray(40, 80, days);
  const mvrvZ = rng.uniformArray(-1, 3, days);

  // Compute signals (recent week = last 7 days)
  const mean7 = (arr: number[]) =>
    arr.slice(-7).reduce((s, v) => s + v, 0) / Math.min(7, arr.length);
  const meanAll = (arr: number[]) =>
    arr.reduce((s, v) => s + v, 0) / arr.length;

  const netFlowSignal: -1 | 0 | 1 = mean7(netFlow) > 0 ? 1 : mean7(netFlow) < 0 ? -1 : 0;
  const whaleSignal: -1 | 1 = mean7(whaleTransactions) > meanAll(whaleTransactions) ? 1 : -1;

  const recentFunding = mean7(fundingRate);
  let fundingSignal: -1 | 0 | 1 = 0;
  if (recentFunding > 0.01) fundingSignal = -1;
  else if (recentFunding < -0.01) fundingSignal = 1;

  const recentMvrv = mean7(mvrvZ);
  let mvrvSignal: -1 | 0 | 1 = 0;
  if (recentMvrv > 2) mvrvSignal = -1;
  else if (recentMvrv < 0) mvrvSignal = 1;

  // Composite on-chain signal
  const composite =
    0.3 * netFlowSignal + 0.25 * whaleSignal + 0.2 * fundingSignal + 0.25 * mvrvSignal;
  const compositeLabel: OnchainMetricsResult['signals']['composite_label'] =
    composite > 0.5 ? 'bullish' : composite < -0.5 ? 'bearish' : 'neutral';

  const dailyData: OnchainDailyPoint[] = [];
  for (let i = 0; i < days; i++) {
    dailyData.push({
      date: dates[i],
      whale_transactions: Math.round(whaleTransactions[i]),
      exchange_inflow: Math.round(exchangeInflow[i]),
      exchange_outflow: Math.round(exchangeOutflow[i]),
      net_flow: Math.round(netFlow[i]),
      funding_rate: Math.round(fundingRate[i] * 10000) / 10000,
      open_interest_b: Math.round((openInterest[i] / 1e9) * 100) / 100,
      active_addresses: Math.round(activeAddresses[i]),
      nvt_ratio: Math.round(nvtRatio[i] * 10) / 10,
      mvrv_z: Math.round(mvrvZ[i] * 100) / 100,
    });
  }

  // Percentile helper (75th percentile of whaleTransactions)
  const sortedWhales = [...whaleTransactions].sort((a, b) => a - b);
  const p75Whale = sortedWhales.length > 0
    ? sortedWhales[Math.floor(sortedWhales.length * 0.75)]
    : 0;

  const currentSummary: OnchainMetricsResult['current_summary'] = {
    net_flow_7d: Math.round(netFlow.slice(-7).reduce((s, v) => s + v, 0)),
    avg_funding_rate: Math.round(mean7(fundingRate) * 10000) / 10000,
    whale_activity: mean7(whaleTransactions) > p75Whale ? 'high' : 'normal',
    mvrv_zone:
      recentMvrv > 2 ? 'overvalued' : recentMvrv < 0 ? 'undervalued' : 'fair',
    nvt_trend: nvtRatio[nvtRatio.length - 1] > meanAll(nvtRatio) ? 'rising' : 'falling',
  };

  return {
    symbol,
    days,
    data_source: 'simulated',
    note: 'Simulated on-chain data. Connect Glassnode/CoinGlass APIs for live data.',
    daily_data: dailyData,
    current_summary: currentSummary,
    signals: {
      net_flow: netFlowSignal,
      whale: whaleSignal,
      funding: fundingSignal,
      mvrv: mvrvSignal,
      composite: Math.round(composite * 100) / 100,
      composite_label: compositeLabel,
    },
  };
}
