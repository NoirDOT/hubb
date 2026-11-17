'use client';

import { useState } from 'react';
import { useAppStore } from '@/lib/store';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Play, Square, OctagonX, RefreshCw, Activity, TrendingUp, TrendingDown } from 'lucide-react';

export function PaperTradingPanel() {
  const {
    paperPositions,
    setPaperPositions,
    paperTradeLog,
    setPaperTradeLog,
    isPaperTrading,
    setIsPaperTrading,
    paperKillSwitch,
    setPaperKillSwitch,
    selectedStrategyId,
    selectedSymbol,
    alpacaApiKey,
    alpacaApiSecret,
    alpacaIsPaper,
    setError,
  } = useAppStore();

  const [capital, setCapital] = useState(100000);

  const startPaper = async () => {
    if (!selectedStrategyId) {
      setError('Select a strategy first');
      return;
    }
    setIsPaperTrading(true);
    try {
      const res = await fetch('/api/paper/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          strategy_id: selectedStrategyId,
          symbol: selectedSymbol,
          capital,
          params: {},
          api_key: alpacaApiKey,
          api_secret: alpacaApiSecret,
          is_paper: alpacaIsPaper,
        }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || 'Failed to start paper trading');
      }

      const data = await res.json();
      // Register bot in the bot dashboard (best-effort)
      try {
        await fetch('/api/bots/list', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: data.position_id || data.session_id,
            strategy_id: selectedStrategyId,
            symbol: selectedSymbol,
            capital,
            params: {},
          }),
        });
      } catch { /* bot registration is best-effort */ }
      // Refresh positions
      await refreshPositions();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Paper trading error');
    } finally {
      setIsPaperTrading(false);
    }
  };

  const stopPaper = async (positionId: string) => {
    try {
      await fetch('/api/paper/stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ position_id: positionId }),
      });

      await refreshPositions();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Stop error');
    }
  };

  const toggleKillSwitch = async () => {
    try {
      const res = await fetch('/api/paper/kill-switch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ activate: !paperKillSwitch }),
      });

      if (res.ok) {
        setPaperKillSwitch(!paperKillSwitch);
        await refreshPositions();
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Kill switch error');
    }
  };

  const refreshPositions = async () => {
    try {
      const res = await fetch('/api/paper/positions');
      if (res.ok) {
        const data = await res.json();
        setPaperPositions(data.positions || []);
      }
    } catch { /* ignore */ }
  };

  return (
    <div className="space-y-6">
      {/* ── Control Panel ── */}
      <Card>
        <CardHeader>
          <CardTitle className="pepy-heading flex items-center gap-2">
            <Activity className="h-5 w-5 text-stem" />
            Paper Trading
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="pepy-body text-sm">
            Deploy strategies to paper trading for real-time signal monitoring. Uses Alpaca paper trading API when connected, or simulated execution. The global kill switch halts all paper positions immediately.
          </p>

          {/* Kill Switch */}
          <div className="flex items-center gap-4">
            <Button
              variant={paperKillSwitch ? 'destructive' : 'outline'}
              onClick={toggleKillSwitch}
              className="gap-2"
            >
              <OctagonX className="h-4 w-4" />
              {paperKillSwitch ? 'Kill Switch: ACTIVE' : 'Kill Switch: OFF'}
            </Button>
            {paperKillSwitch && (
              <Badge variant="destructive" className="animate-pulse text-[10px]">
                ALL TRADING HALTED
              </Badge>
            )}
          </div>

          {/* Start new position */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <span className="pepy-label">Capital</span>
              <Input type="number" value={capital} onChange={e => setCapital(parseInt(e.target.value) || 100000)} className="font-serif" />
            </div>
            <div>
              <span className="pepy-label">Strategy</span>
              <span className="pepy-value text-sm">{selectedStrategyId || 'None selected'}</span>
            </div>
            <div>
              <span className="pepy-label">Symbol</span>
              <span className="pepy-value text-sm">{selectedSymbol}</span>
            </div>
            <div className="flex items-end">
              <Button onClick={startPaper} disabled={!selectedStrategyId || paperKillSwitch} className="bg-stem hover:bg-stem/90 w-full">
                <Play className="h-4 w-4 mr-2" />Start
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* ── Active Positions ── */}
      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle className="pepy-heading">Active Positions</CardTitle>
          <Button variant="ghost" size="sm" onClick={refreshPositions}>
            <RefreshCw className="h-3.5 w-3.5" />
          </Button>
        </CardHeader>
        <CardContent>
          {paperPositions.length === 0 ? (
            <p className="pepy-body text-sm text-muted-fg italic">No active paper positions</p>
          ) : (
            <div className="space-y-2">
              {paperPositions.map((pos: any) => (
                <div key={pos.id} className="flex items-center gap-4 p-3 border border-rule bg-paper">
                  <div className="flex-1 grid grid-cols-4 gap-3">
                    <div>
                      <span className="pepy-label">ID</span>
                      <span className="font-serif text-xs">{pos.id}</span>
                    </div>
                    <div>
                      <span className="pepy-label">Strategy</span>
                      <span className="text-sm">{pos.strategy_id}</span>
                    </div>
                    <div>
                      <span className="pepy-label">Equity</span>
                      <span className={`font-serif text-sm ${pos.pnl > 0 ? 'profit-text' : 'loss-text'}`}>
                        ${pos.current_equity?.toLocaleString()}
                      </span>
                    </div>
                    <div>
                      <span className="pepy-label">P&L</span>
                      <span className={`font-serif text-sm flex items-center gap-1 ${pos.pnl > 0 ? 'profit-text' : 'loss-text'}`}>
                        {pos.pnl > 0 ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
                        {pos.pnl > 0 ? '+' : ''}{pos.pnl?.toFixed(2)}
                      </span>
                    </div>
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => stopPaper(pos.id)}>
                    <Square className="h-3 w-3" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── Trade Log ── */}
      <Card>
        <CardHeader>
          <CardTitle className="pepy-heading">Trade Log</CardTitle>
        </CardHeader>
        <CardContent>
          {paperTradeLog.length === 0 ? (
            <p className="pepy-body text-sm text-muted-fg italic">No trades recorded yet</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm font-serif">
                <thead>
                  <tr className="border-b border-rule text-left">
                    <th className="py-1 pr-4 pepy-label">Time</th>
                    <th className="py-1 pr-4 pepy-label">Symbol</th>
                    <th className="py-1 pr-4 pepy-label">Direction</th>
                    <th className="py-1 pr-4 pepy-label text-right">P&L</th>
                  </tr>
                </thead>
                <tbody>
                  {paperTradeLog.slice(-20).map((trade: any, idx: number) => (
                    <tr key={idx} className="border-b border-rule/50">
                      <td className="py-1 pr-4">{trade.timestamp || '-'}</td>
                      <td className="py-1 pr-4">{trade.symbol}</td>
                      <td className="py-1 pr-4">{trade.direction}</td>
                      <td className={`py-1 pr-4 text-right ${(trade.pnl || 0) > 0 ? 'profit-text' : 'loss-text'}`}>
                        {trade.pnl?.toFixed(2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
