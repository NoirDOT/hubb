'use client';

import { useState } from 'react';
import { useAppStore } from '@/lib/store';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Bitcoin, TrendingUp, TrendingDown, Minus, Activity, ArrowRight, AlertTriangle, Wifi, WifiOff, RefreshCw } from 'lucide-react';

// Map our symbols to CoinGecko IDs
const COINGECKO_IDS: Record<string, string> = {
  BTC: 'bitcoin', ETH: 'ethereum', SOL: 'solana', AVAX: 'avalanche-2', MATIC: 'matic-network',
};

export function OnchainPanel() {
  const { setError } = useAppStore();
  const [symbol, setSymbol] = useState('BTC');
  const [days, setDays] = useState(30);
  const [result, setResult] = useState<any>(null);
  const [isFetching, setIsFetching] = useState(false);
  const [dataSource, setDataSource] = useState<'simulated' | 'glassnode' | 'coinglass'>('simulated');
  const [isLive, setIsLive] = useState(false); // true = real CoinGecko data, false = simulated
  const [hasFetched, setHasFetched] = useState(false); // tracks whether user has clicked fetch
  const [liveError, setLiveError] = useState<string | null>(null);
  const [error, setLocalError] = useState<string | null>(null);

  // Fetch real CoinGecko data via backend proxy (avoids CORS)
  const fetchLiveCoinGecko = async (sym: string, dayCount: number) => {
    const coinId = COINGECKO_IDS[sym] || 'bitcoin';
    const results: any = { markets: null, chart: null, exchanges: null };

    // 1) Market data — proxied through our backend
    try {
      const mr = await fetch(
        `/api/onchain/coingecko?type=markets&coin_id=${coinId}`
      );
      if (mr.ok) results.markets = await mr.json();
    } catch (err) { console.warn('[OnchainPanel] CoinGecko fetch failed:', err); }

    // 2) Price chart data — proxied through our backend
    try {
      const cr = await fetch(
        `/api/onchain/coingecko?type=chart&coin_id=${coinId}&days=${dayCount}`
      );
      if (cr.ok) results.chart = await cr.json();
    } catch (err) { console.warn('[OnchainPanel] CoinGecko fetch failed:', err); }

    // 3) Top exchanges — proxied through our backend
    try {
      const er = await fetch(
        `/api/onchain/coingecko?type=exchanges`
      );
      if (er.ok) results.exchanges = await er.json();
    } catch (err) { console.warn('[OnchainPanel] CoinGecko fetch failed:', err); }

    return results;
  };

  const fetchMetrics = async () => {
    setIsFetching(true);
    setLocalError(null);
    setLiveError(null);
    try {
      // Always fetch simulated on-chain metrics as the base
      const res = await fetch('/api/onchain/metrics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol, days }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || 'Fetch failed');
      const simulatedResult = await res.json();

      // Attempt real CoinGecko data
      let liveData: any = null;
      let live = false;
      try {
        liveData = await fetchLiveCoinGecko(symbol, days);
        if (liveData.markets || liveData.chart || liveData.exchanges) {
          live = true;
          // Merge real price/market data into the result
          const market = liveData.markets?.[0];
          if (market) {
            simulatedResult.live_market = {
              price: market.current_price,
              market_cap: market.market_cap,
              volume_24h: market.total_volume,
              change_24h: market.price_change_percentage_24h,
              high_24h: market.high_24h,
              low_24h: market.low_24h,
            };
          }
          if (liveData.chart?.prices) {
            simulatedResult.live_prices = liveData.chart.prices.map(([ts, p]: [number, number]) => ({
              date: new Date(ts).toISOString().slice(0, 10), price: p
            }));
          }
          if (liveData.exchanges) {
            simulatedResult.live_exchanges = liveData.exchanges.map((ex: any) => ({
              name: ex.name, trust_score: ex.trust_score, volume_24h: ex.trade_volume_24h_btc
            }));
          }
          simulatedResult.note = 'Live market data from CoinGecko + simulated on-chain metrics';
        } else {
          setLiveError('CoinGecko API unavailable (rate limited or network error)');
        }
      } catch {
        setLiveError('CoinGecko API failed — showing simulated data only');
      }

      setIsLive(live);
      setHasFetched(true);
      setResult(simulatedResult);
    } catch (err: unknown) { setLocalError(err instanceof Error ? err.message : 'Fetch failed'); }
    finally { setIsFetching(false); }
  };

  const signalIcon = (val: number) => {
    if (val > 0) return <TrendingUp className="h-3.5 w-3.5 text-stem" />;
    if (val < 0) return <TrendingDown className="h-3.5 w-3.5 text-loss" />;
    return <Minus className="h-3.5 w-3.5 text-muted-fg" />;
  };

  return (
    <div className="space-y-6">
      {error && (
        <div className="p-3 border border-loss/20 bg-loss/5 text-sm loss-text">{error}</div>
      )}
      {/* Data Source Indicator */}
      <div className={`p-3 border flex items-start gap-2 ${isLive ? 'border-emerald-500/30 bg-emerald-500/5' : hasFetched ? 'border-amber-500/30 bg-amber-500/5' : 'border-border bg-muted/5'}`}>
        {isLive ? <Wifi className="h-4 w-4 text-emerald-500 shrink-0 mt-0.5" /> : hasFetched ? <WifiOff className="h-4 w-4 text-amber-500 shrink-0 mt-0.5" /> : <Activity className="h-4 w-4 text-muted-fg shrink-0 mt-0.5" />}
        <div>
          <span className="font-medium text-sm">{isLive ? 'Live Data Connected' : hasFetched ? 'Simulated Data (CoinGecko unavailable)' : 'Ready to Connect'}</span>
          <p className="text-xs text-muted-fg mt-0.5">
            {isLive
              ? 'Real market data from CoinGecko API. On-chain metrics (whale flows, funding) are still simulated — add Glassnode/CoinGlass API keys for full live on-chain data.'
              : hasFetched
                ? 'CoinGecko data was unavailable. Click "Connect & Fetch" to retry. Simulated on-chain metrics are shown as fallback.'
                : 'Click "Connect & Fetch" to load data — CoinGecko real market data is always attempted first, with simulated on-chain metrics as fallback.'}
          </p>
          {liveError && <p className="text-xs text-amber-600 mt-1">⚠ {liveError}</p>}
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="pepy-heading flex items-center gap-2">
            <Bitcoin className="h-5 w-5 text-amber-500" />
            On-Chain Crypto Analytics
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="pepy-body text-sm">
            Monitor on-chain metrics for crypto strategies: whale transaction tracking, exchange inflow/outflow, funding rates, open interest, NVT ratio, and MVRV Z-score. Generates composite on-chain signals for strategy inputs.
          </p>

          {/* Data Source Selector */}
          <div className="space-y-1.5">
            <span className="pepy-label">Data Source</span>
            <select
              value={dataSource}
              onChange={e => setDataSource(e.target.value as 'simulated' | 'glassnode' | 'coinglass')}
              className="w-full border border-rule bg-transparent h-8 text-sm font-serif"
            >
              <option value="simulated">Simulated (Default)</option>
              <option value="glassnode">Glassnode</option>
              <option value="coinglass">CoinGlass</option>
            </select>
          </div>

          {dataSource !== 'simulated' && (
            <div className="p-2 border border-amber-500/20 bg-amber-500/5 text-xs text-muted-fg">
              Set <code className="font-serif bg-paper px-1">{dataSource === 'glassnode' ? 'GLASSNODE_API_KEY' : 'COINGLASS_API_KEY'}</code> in your environment variables to enable {dataSource === 'glassnode' ? 'Glassnode' : 'CoinGlass'} data. Market prices from CoinGecko are always attempted.
            </div>
          )}

          <div className="grid grid-cols-3 gap-3">
            <div>
              <span className="pepy-label">Symbol</span>
              <select value={symbol} onChange={e => setSymbol(e.target.value)} className="w-full border border-rule bg-transparent h-8 text-sm font-serif">
                {['BTC', 'ETH', 'SOL', 'AVAX', 'MATIC'].map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <div>
              <span className="pepy-label">Days</span>
              <Input type="number" value={days} onChange={e => setDays(parseInt(e.target.value) || 30)} min={7} max={365} className="font-serif" />
            </div>
            <div className="flex items-end gap-2">
              <Button onClick={fetchMetrics} disabled={isFetching} className="flex-1 bg-stem hover:bg-stem/90">
                {isFetching ? 'Loading...' : <><RefreshCw className="h-4 w-4 mr-2" />Connect & Fetch</>}
              </Button>
            </div>
          </div>

          {result?.note && <div className={`p-2 border text-xs font-serif italic flex items-center gap-1.5 ${isLive ? 'border-emerald-500/20 bg-emerald-500/5' : 'border-amber-500/20 bg-amber-500/5'}`}>{isLive ? <Wifi className="h-3 w-3 text-emerald-500" /> : <AlertTriangle className="h-3 w-3 text-amber-500" />}{result.note}</div>}

          {/* Live Market Data Summary */}
          {result?.live_market && (
            <div className="p-3 border border-emerald-500/30 bg-emerald-500/5">
              <span className="pepy-label text-emerald-600 dark:text-emerald-400">Live Market Data (CoinGecko)</span>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mt-2">
                <div><span className="pepy-label text-[10px]">Price</span><span className="pepy-value text-sm font-serif">${result.live_market.price?.toLocaleString()}</span></div>
                <div><span className="pepy-label text-[10px]">24h Change</span><span className={`pepy-value text-sm font-serif ${(result.live_market.change_24h ?? 0) >= 0 ? 'profit-text' : 'loss-text'}`}>{(result.live_market.change_24h ?? 0).toFixed(2)}%</span></div>
                <div><span className="pepy-label text-[10px]">Market Cap</span><span className="pepy-value text-sm font-serif">${((result.live_market.market_cap ?? 0) / 1e9).toFixed(1)}B</span></div>
                <div><span className="pepy-label text-[10px]">24h Volume</span><span className="pepy-value text-sm font-serif">${((result.live_market.volume_24h ?? 0) / 1e9).toFixed(1)}B</span></div>
                <div><span className="pepy-label text-[10px]">24h High</span><span className="pepy-value text-sm font-serif">${result.live_market.high_24h?.toLocaleString()}</span></div>
                <div><span className="pepy-label text-[10px]">24h Low</span><span className="pepy-value text-sm font-serif">${result.live_market.low_24h?.toLocaleString()}</span></div>
              </div>
            </div>
          )}

          {/* Live Exchanges */}
          {result?.live_exchanges && result.live_exchanges.length > 0 && (
            <div className="p-3 border border-rule">
              <span className="pepy-label">Top Exchanges (CoinGecko)</span>
              <div className="flex flex-wrap gap-2 mt-2">
                {result.live_exchanges.map((ex: any) => (
                  <Badge key={ex.name} variant="outline" className="text-[10px] font-serif">{ex.name} ({ex.trust_score}/10)</Badge>
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {result && (
        <>
          {/* Signals */}
          <Card>
            <CardHeader><CardTitle className="pepy-heading">On-Chain Signals</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {Object.entries(result.signals || {}).filter(([k]) => k !== 'composite_label').map(([key, val]) => (
                  <div key={key} className="p-3 border border-rule text-center">
                    {typeof val === 'number' && signalIcon(val)}
                    <span className="pepy-label text-[10px] block mt-1 capitalize">{key.replace(/_/g, ' ')}</span>
                    <span className="pepy-value text-sm font-serif">{String(val)}</span>
                  </div>
                ))}
              </div>

              {/* Composite */}
              <div className="p-4 border-2 border-stem/40 bg-stem/5">
                <div className="flex items-center gap-2">
                  {signalIcon(result.signals?.composite || 0)}
                  <span className="font-serif font-semibold text-lg">Composite Signal: {result.signals?.composite}</span>
                  <Badge className={`text-[10px] ${result.signals?.composite_label === 'bullish' ? 'bg-stem' : result.signals?.composite_label === 'bearish' ? 'bg-loss' : 'bg-muted'}`}>
                    {result.signals?.composite_label}
                  </Badge>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Current Summary */}
          <Card>
            <CardHeader><CardTitle className="pepy-heading">Current Summary</CardTitle></CardHeader>
            <CardContent>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {Object.entries(result.current_summary || {}).map(([key, val]) => (
                  <div key={key}>
                    <span className="pepy-label text-[10px] capitalize">{key.replace(/_/g, ' ')}</span>
                    <span className="pepy-value text-sm">{String(val)}</span>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          {/* Daily data table */}
          <Card>
            <CardHeader><CardTitle className="pepy-heading">Daily Metrics</CardTitle></CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
                <table className="w-full text-xs font-serif">
                  <thead>
                    <tr className="border-b border-rule">
                      <th className="py-1 pr-3 pepy-label text-left">Date</th>
                      <th className="py-1 pr-3 pepy-label text-right">Whales</th>
                      <th className="py-1 pr-3 pepy-label text-right">Net Flow</th>
                      <th className="py-1 pr-3 pepy-label text-right">Funding</th>
                      <th className="py-1 pr-3 pepy-label text-right">OI ($B)</th>
                      <th className="py-1 pr-3 pepy-label text-right">MVRV</th>
                      <th className="py-1 pr-3 pepy-label text-right">NVT</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(result.daily_data || []).slice(-10).reverse().map((d: any) => (
                      <tr key={d.date} className="border-b border-rule/50">
                        <td className="py-1 pr-3">{d.date}</td>
                        <td className="py-1 pr-3 text-right">{d.whale_transactions?.toFixed(0)}</td>
                        <td className={`py-1 pr-3 text-right ${(d.net_flow || 0) > 0 ? 'profit-text' : 'loss-text'}`}>{d.net_flow?.toFixed(0)}</td>
                        <td className={`py-1 pr-3 text-right ${(d.funding_rate || 0) > 0 ? 'profit-text' : 'loss-text'}`}>{d.funding_rate?.toFixed(4)}</td>
                        <td className="py-1 pr-3 text-right">{d.open_interest_b?.toFixed(1)}</td>
                        <td className="py-1 pr-3 text-right">{d.mvrv_z?.toFixed(2)}</td>
                        <td className="py-1 pr-3 text-right">{d.nvt_ratio?.toFixed(1)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
