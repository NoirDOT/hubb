'use client';

import { useEffect, useState } from 'react';
import { useAppStore } from '@/lib/store';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Newspaper, TrendingUp, TrendingDown, Minus, Activity, Wifi, WifiOff } from 'lucide-react';

interface AlpacaEnvStatus {
  envSet: boolean;
  hasKey: boolean;
  hasSecret: boolean;
  source: 'env';
}

export function SentimentPanel() {
  const { alpacaApiKey, alpacaApiSecret, selectedSymbol } = useAppStore();
  const [text, setText] = useState('');
  const [sentiment, setSentiment] = useState<any>(null);
  const [newsResult, setNewsResult] = useState<any>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [envStatus, setEnvStatus] = useState<AlpacaEnvStatus | null>(null);

  // On mount, check whether the backend has ALPACA_API_KEY / ALPACA_API_SECRET
  // set in .env. The real check is the env audit route.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/quant-macro/env-audit', { cache: 'no-store' });
        if (res.ok) {
          const json = await res.json();
          const keys: Array<{ envVar: string; status: string; present: boolean }> = Array.isArray(json?.keys) ? json.keys : [];
          const keyOk = keys.some((k) => k.envVar === 'ALPACA_API_KEY' && k.present && k.status === 'ok');
          const secretOk = keys.some((k) => k.envVar === 'ALPACA_API_SECRET' && k.present && k.status === 'ok');
          if (!cancelled) setEnvStatus({ envSet: keyOk && secretOk, hasKey: keyOk, hasSecret: secretOk, source: 'env' });
        }
      } catch {
        // Status check is informational — leave envStatus null on failure.
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const analyzeText = async () => {
    if (!text.trim()) return;
    setIsAnalyzing(true);
    setError(null);
    try {
      const res = await fetch('/api/sentiment/score', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      if (res.ok) setSentiment(await res.json());
      else throw new Error('Sentiment analysis failed');
    } catch (err: unknown) { setError(err instanceof Error ? err.message : 'Analysis failed'); }
    finally { setIsAnalyzing(false); }
  };

  const fetchNews = async () => {
    setIsAnalyzing(true);
    setError(null);
    try {
      const body: Record<string, any> = {
        symbol: selectedSymbol || 'SPY',
        limit: 20,
      };
      // Only send keys if available in the store; backend falls back to env vars
      if (alpacaApiKey) body.api_key = alpacaApiKey;
      if (alpacaApiSecret) body.api_secret = alpacaApiSecret;

      const res = await fetch('/api/sentiment/news', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (res.ok) {
        setNewsResult(await res.json());
      } else {
        // Surface the actual backend error (detail / error field) instead of a
        // generic "News fetch failed" — the backend already produces a clear
        // message describing what went wrong (missing key, bad symbol, etc.).
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody.detail || errBody.error || `News fetch failed (HTTP ${res.status})`);
      }
    } catch (err: unknown) { setError(err instanceof Error ? err.message : 'News fetch failed'); }
    finally { setIsAnalyzing(false); }
  };

  const sentimentIcon = (label: string) => {
    if (label === 'bullish') return <TrendingUp className="h-4 w-4 text-stem" />;
    if (label === 'bearish') return <TrendingDown className="h-4 w-4 text-loss" />;
    return <Minus className="h-4 w-4 text-muted-fg" />;
  };

  return (
    <div className="space-y-6">
      {error && (
        <div className="p-3 border border-loss/20 bg-loss/5 text-sm loss-text">{error}</div>
      )}
      <Card>
        <CardHeader>
          <CardTitle className="pepy-heading flex items-center gap-2">
            <Newspaper className="h-5 w-5 text-stem" />
            News & Sentiment Analysis
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="pepy-body text-sm">
            Analyze market sentiment from news headlines and text. Uses keyword-based sentiment scoring with bullish/bearish classification. Fetches real news via Alpaca API.
          </p>

          {/* API Status Indicator — green when EITHER the store has keys OR the
              backend has them in .env (auto-detected). Amber only when NEITHER
              source has keys, so the user doesn't see a misleading "not
              connected" warning when the backend is actually wired up. */}
          {(() => {
            const storeSet = !!alpacaApiKey;
            const envSet = !!envStatus?.envSet;
            const connected = storeSet || envSet;
            const tone = connected
              ? 'border-emerald-500/30 bg-emerald-500/5'
              : 'border-amber-500/30 bg-amber-500/5';
            return (
              <div className={`p-2.5 border flex items-center gap-2 ${tone}`}>
                {connected ? (
                  <>
                    <Wifi className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                    <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                      {storeSet
                        ? 'Using Alpaca API from Data Source settings'
                        : 'Using ALPACA_API_KEY from .env (auto-detected)'}
                    </span>
                  </>
                ) : (
                  <>
                    <WifiOff className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                    <span className="text-xs text-amber-600 dark:text-amber-400">
                      Alpaca API not configured — set <code className="font-serif bg-paper px-0.5">ALPACA_API_KEY</code> in .env or in Data Source settings
                    </span>
                  </>
                )}
              </div>
            );
          })()}

          {/* Text analysis */}
          <div>
            <span className="pepy-label">Analyze Text</span>
            <Textarea value={text} onChange={e => setText(e.target.value)} placeholder="Enter market news or commentary to analyze..." className="min-h-[80px] font-serif text-sm bg-transparent border-rule" />
          </div>

          <div className="flex gap-2">
            <Button onClick={analyzeText} disabled={isAnalyzing || !text.trim()} className="bg-stem hover:bg-stem/90">
              <Activity className="h-4 w-4 mr-2" />Analyze
            </Button>
            <Button variant="outline" onClick={fetchNews} disabled={isAnalyzing}>
              <Newspaper className="h-4 w-4 mr-2" />Fetch Alpaca News
            </Button>
          </div>

          {/* No manual API key entry needed — keys come from store or env */}
        </CardContent>
      </Card>

      {/* Sentiment result */}
      {sentiment && (
        <Card>
          <CardHeader><CardTitle className="pepy-heading">Sentiment Result</CardTitle></CardHeader>
          <CardContent>
            <div className="flex items-center gap-3 mb-4">
              {sentimentIcon(sentiment.label)}
              <span className="font-serif font-semibold text-lg capitalize">{sentiment.label}</span>
              <span className="font-serif text-sm">Score: {sentiment.score}</span>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div><span className="pepy-label">Magnitude</span><span className="pepy-value text-sm">{sentiment.magnitude}</span></div>
              <div><span className="pepy-label">Bullish Keywords</span><span className="pepy-value text-sm profit-text">{sentiment.bullish_keywords}</span></div>
              <div><span className="pepy-label">Bearish Keywords</span><span className="pepy-value text-sm loss-text">{sentiment.bearish_keywords}</span></div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* News result */}
      {newsResult && (
        <Card>
          <CardHeader>
            <CardTitle className="pepy-heading flex items-center gap-2">
              <Newspaper className="h-5 w-5 text-stem" />
              News Feed — {newsResult.symbol}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {newsResult.error && (
              <div className="p-3 border border-amber-500/30 bg-amber-500/5 text-sm">{newsResult.error}</div>
            )}

            {newsResult.avg_sentiment !== undefined && (
              <div className="flex items-center gap-3 p-3 border border-rule">
                {sentimentIcon(newsResult.sentiment_label)}
                <span className="font-serif font-semibold">Average Sentiment: {newsResult.avg_sentiment}</span>
                <Badge className={`text-[10px] ${newsResult.sentiment_label === 'bullish' ? 'bg-stem' : newsResult.sentiment_label === 'bearish' ? 'bg-loss' : 'bg-muted'}`}>
                  {newsResult.sentiment_label}
                </Badge>
              </div>
            )}

            {newsResult.sentiment_distribution && (
              <div className="grid grid-cols-3 gap-2">
                <div className="p-2 border border-stem/30 text-center">
                  <span className="pepy-value text-sm profit-text">{newsResult.sentiment_distribution.bullish}</span>
                  <span className="pepy-label text-[10px] block">Bullish</span>
                </div>
                <div className="p-2 border border-rule text-center">
                  <span className="pepy-value text-sm">{newsResult.sentiment_distribution.neutral}</span>
                  <span className="pepy-label text-[10px] block">Neutral</span>
                </div>
                <div className="p-2 border border-loss/30 text-center">
                  <span className="pepy-value text-sm loss-text">{newsResult.sentiment_distribution.bearish}</span>
                  <span className="pepy-label text-[10px] block">Bearish</span>
                </div>
              </div>
            )}

            {newsResult.articles?.slice(0, 10).map((article: any, idx: number) => (
              <div key={idx} className="p-3 border border-rule">
                <div className="flex items-start gap-2">
                  {sentimentIcon(article.sentiment?.label || 'neutral')}
                  <div className="flex-1">
                    <p className="font-serif text-sm">{article.headline}</p>
                    <div className="flex items-center gap-2 mt-1">
                      <span className="pepy-label text-[10px]">{article.source}</span>
                      <span className="pepy-label text-[10px]">{article.created_at?.slice(0, 10)}</span>
                      <Badge variant="outline" className={`text-[10px] ${article.sentiment?.label === 'bullish' ? 'text-stem' : article.sentiment?.label === 'bearish' ? 'text-loss' : ''}`}>
                        {article.sentiment?.score ?? 0} {article.sentiment?.label}
                      </Badge>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
