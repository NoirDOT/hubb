// ============================================================
// QuantForge – News/Sentiment Integration
// Ported from python-engine/app/engine/sentiment.py
//
// News/Sentiment:
//   - Fetch news from Alpaca news API (HTTP via fetch())
//   - Keyword-based sentiment scoring (bullish/bearish/alert word lists)
//   - Expose as indicator signal source
//
// (The former simulated on-chain metrics generator was removed: this app
// serves live data only. On-chain analytics would need a real paid/free
// live feed such as CoinGlass — not fabricated numbers.)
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
