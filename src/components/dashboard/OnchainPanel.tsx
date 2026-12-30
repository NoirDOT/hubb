'use client';

import { useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Bitcoin, Activity, AlertTriangle, Wifi, RefreshCw } from 'lucide-react';

// Map our symbols to CoinGecko IDs
const COINGECKO_IDS: Record<string, string> = {
  BTC: 'bitcoin', ETH: 'ethereum', SOL: 'solana', AVAX: 'avalanche-2', MATIC: 'matic-network',
};

interface MarketRow {
  current_price?: number;
  market_cap?: number;
  total_volume?: number;
  price_change_percentage_24h?: number;
  high_24h?: number;
  low_24h?: number;
}

interface ExchangeRow {
  id: string;
  name: string;
  trust_score?: number;
  trade_volume_24h_btc?: number;
}

interface LiveResult {
  market: MarketRow;
  prices: [number, number][];
  exchanges: ExchangeRow[];
}

async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url);
  const body = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = typeof body?.error === 'string' ? body.error : `HTTP ${r.status}`;
    throw new Error(msg);
  }
  return body as T;
}

function PriceChart({ prices }: { prices: [number, number][] }) {
  if (prices.length < 2) return null;
  const values = prices.map(([, p]) => p);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const w = 600;
  const h = 160;
  const points = prices
    .map(([, p], i) => {
      const x = (i / (prices.length - 1)) * w;
      const y = h - ((p - min) / span) * (h - 12) - 6;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const first = prices[0][1];
  const last = prices[prices.length - 1][1];
  const up = last >= first;

  return (
    <div className="p-3 border border-rule">
      <div className="flex items-center justify-between mb-2">
        <span className="pepy-label">Price history</span>
        <span className={`text-xs font-mono ${up ? 'profit-text' : 'loss-text'}`}>
          {up ? '+' : ''}{(((last - first) / first) * 100).toFixed(2)}%
        </span>
      </div>
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-40" preserveAspectRatio="none">
        <polyline
          fill="none"
          stroke={up ? 'var(--profit)' : 'var(--loss)'}
          strokeWidth="2"
          points={points}
        />
      </svg>
      <div className="flex justify-between text-[10px] text-muted-fg font-mono mt-1">
        <span>${min.toLocaleString()}</span>
        <span>${max.toLocaleString()}</span>
      </div>
    </div>
  );
}

export function OnchainPanel() {
  const [symbol, setSymbol] = useState('BTC');
  const [days, setDays] = useState(30);
  const [result, setResult] = useState<LiveResult | null>(null);
  const [isFetching, setIsFetching] = useState(false);
  const [hasFetched, setHasFetched] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchLive = async () => {
    setIsFetching(true);
    setError(null);
    const coinId = COINGECKO_IDS[symbol] || 'bitcoin';
    try {
      const markets = await getJson<MarketRow[]>(
        `/api/onchain/coingecko?type=markets&coin_id=${coinId}`
      );
      const market = Array.isArray(markets) ? markets[0] : undefined;
      if (!market) throw new Error('CoinGecko returned no market data for this coin');

      // Chart and exchanges are optional: keep the price summary if they fail.
      const [chart, exchanges] = await Promise.all([
        getJson<{ prices?: [number, number][] }>(
          `/api/onchain/coingecko?type=chart&coin_id=${coinId}&days=${days}`
        ).catch(() => ({ prices: [] as [number, number][] })),
        getJson<ExchangeRow[]>(`/api/onchain/coingecko?type=exchanges`).catch(
          () => [] as ExchangeRow[]
        ),
      ]);

      setResult({
        market,
        prices: Array.isArray(chart.prices) ? chart.prices : [],
        exchanges: Array.isArray(exchanges) ? exchanges : [],
      });
      setHasFetched(true);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Fetch failed');
      setHasFetched(true);
    } finally {
      setIsFetching(false);
    }
  };

  // Load BTC market data on open so the page is not empty. The button and
  // the symbol picker still refetch on demand.
  useEffect(() => {
    void fetchLive();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol]);

  const m = result?.market;
  const change = m?.price_change_percentage_24h ?? 0;

  return (
    <div className="space-y-6">
      {/* Data Source Indicator */}
      <div
        className={`p-3 border flex items-start gap-2 ${
          error ? 'border-loss/30 bg-loss/5' : result ? 'border-emerald-500/30 bg-emerald-500/5' : 'border-border bg-muted/5'
        }`}
      >
        {error ? (
          <AlertTriangle className="h-4 w-4 text-loss shrink-0 mt-0.5" />
        ) : result ? (
          <Wifi className="h-4 w-4 text-emerald-500 shrink-0 mt-0.5" />
        ) : (
          <Activity className="h-4 w-4 text-muted-fg shrink-0 mt-0.5" />
        )}
        <div>
          <span className="font-medium text-sm">
            {error ? 'Live data unavailable' : result ? 'Live data connected' : 'Ready to fetch'}
          </span>
          <p className="text-xs text-muted-fg mt-0.5">
            Live crypto prices and market data come from CoinGecko. It is free and needs no key.
            On-chain flow metrics (whale flows, funding rates, MVRV) are not shown: they need a
            paid data key.
          </p>
          {error && <p className="text-xs loss-text mt-1">{error}</p>}
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="pepy-heading flex items-center gap-2">
            <Bitcoin className="h-5 w-5 text-amber-500" />
            Crypto Market Data (on-chain proxies)
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="pepy-body text-sm">
            Live market data for crypto majors from CoinGecko: price, 24h change, market cap,
            volume, price history, and top exchanges. Use it as the crypto risk backdrop for
            your macro view. It is not true on-chain flow data: whale flows, funding rates and
            MVRV need a paid data key, so they are not shown.
          </p>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <span className="pepy-label">Symbol</span>
              <select
                value={symbol}
                onChange={e => setSymbol(e.target.value)}
                className="w-full border border-rule bg-transparent h-8 text-sm font-serif"
              >
                {['BTC', 'ETH', 'SOL', 'AVAX', 'MATIC'].map(s => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
            <div>
              <span className="pepy-label">Days</span>
              <Input
                type="number"
                value={days}
                onChange={e => setDays(Math.min(365, Math.max(1, parseInt(e.target.value) || 30)))}
                min={1}
                max={365}
                className="font-serif"
              />
            </div>
            <div className="flex items-end gap-2">
              <Button onClick={fetchLive} disabled={isFetching} className="flex-1 bg-stem hover:bg-stem/90">
                {isFetching ? 'Loading...' : <><RefreshCw className="h-4 w-4 mr-2" />Fetch live data</>}
              </Button>
            </div>
          </div>

          {!hasFetched && !isFetching && (
            <p className="text-xs text-muted-fg font-serif italic">
              Press Fetch live data to load the latest CoinGecko numbers.
            </p>
          )}
        </CardContent>
      </Card>

      {m && (
        <>
          <Card>
            <CardHeader>
              <CardTitle className="pepy-heading">{symbol} Market Snapshot</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div>
                  <span className="pepy-label text-[10px]">Price</span>
                  <span className="pepy-value text-sm font-serif block">
                    ${m.current_price?.toLocaleString() ?? '—'}
                  </span>
                </div>
                <div>
                  <span className="pepy-label text-[10px]">24h Change</span>
                  <span className={`pepy-value text-sm font-serif block ${change >= 0 ? 'profit-text' : 'loss-text'}`}>
                    {change >= 0 ? '+' : ''}{change.toFixed(2)}%
                  </span>
                </div>
                <div>
                  <span className="pepy-label text-[10px]">Market Cap</span>
                  <span className="pepy-value text-sm font-serif block">
                    ${((m.market_cap ?? 0) / 1e9).toFixed(1)}B
                  </span>
                </div>
                <div>
                  <span className="pepy-label text-[10px]">24h Volume</span>
                  <span className="pepy-value text-sm font-serif block">
                    ${((m.total_volume ?? 0) / 1e9).toFixed(1)}B
                  </span>
                </div>
                <div>
                  <span className="pepy-label text-[10px]">24h High</span>
                  <span className="pepy-value text-sm font-serif block">
                    ${m.high_24h?.toLocaleString() ?? '—'}
                  </span>
                </div>
                <div>
                  <span className="pepy-label text-[10px]">24h Low</span>
                  <span className="pepy-value text-sm font-serif block">
                    ${m.low_24h?.toLocaleString() ?? '—'}
                  </span>
                </div>
              </div>

              {result?.prices && result.prices.length > 1 && (
                <PriceChart prices={result.prices} />
              )}
            </CardContent>
          </Card>

          {result && result.exchanges.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="pepy-heading">Top Exchanges (CoinGecko)</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex flex-wrap gap-2">
                  {result.exchanges.map(ex => (
                    <Badge key={ex.id ?? ex.name} variant="outline" className="text-[10px] font-serif">
                      {ex.name}{ex.trust_score != null ? ` (${ex.trust_score}/10)` : ''}
                    </Badge>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
