'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useAppStore } from '@/lib/store';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Activity, RefreshCw, Play, Square, Trash2, TrendingUp, TrendingDown,
  Bot, Clock, Zap, AlertTriangle, ChevronDown, ChevronUp, Radio,
  ArrowUpRight, ArrowDownRight, Minus, CheckCircle2, XCircle,
} from 'lucide-react';
import { cn } from '@/lib/utils';

interface BotInfo {
  id: string;
  strategy_id: string;
  symbol: string;
  capital: number;
  status: string;
  started_at: string;
  last_heartbeat: string;
  current_equity: number;
  pnl: number;
  pnl_pct: number;
  trade_count: number;
  win_rate: number;
  sharpe: number;
  max_drawdown: number;
  uptime_seconds: number;
  signal_count: number;
  last_signal: { type: string; timestamp: string; price: number } | null;
  params: Record<string, any>;
  equity_history?: { timestamp: string; equity: number; pnl: number }[];
  recent_trades?: { timestamp: string; side: string; price: number; qty: number; pnl: number }[];
}

interface DashboardSummary {
  total_bots: number;
  running_bots: number;
  stopped_bots: number;
  total_capital: number;
  total_equity: number;
  total_pnl: number;
  total_pnl_pct: number;
  total_trades: number;
  avg_win_rate: number;
  avg_sharpe: number;
  best_bot: string | null;
  worst_bot: string | null;
}

function formatUptime(seconds: number): string {
  if (seconds < 60) return `${Math.floor(seconds)}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${Math.floor(seconds % 60)}s`;
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  return `${hrs}h ${mins}m`;
}

function timeAgo(iso: string): string {
  try {
    const diff = Date.now() - new Date(iso).getTime();
    if (diff < 60000) return 'just now';
    if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
    if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
    return `${Math.floor(diff / 86400000)}d ago`;
  } catch {
    return '-';
  }
}

// Mini sparkline using SVG
function MiniSparkline({ data, color }: { data: number[]; color: string }) {
  if (data.length < 2) return <span className="text-muted-fg text-xs">—</span>;

  const min = Math.min(...data);
  const max = Math.max(...data);
  const range = max - min || 1;
  const w = 80;
  const h = 24;

  const points = data.map((v, i) => {
    const x = (i / (data.length - 1)) * w;
    const y = h - ((v - min) / range) * h;
    return `${x},${y}`;
  }).join(' ');

  return (
    <svg width={w} height={h} className="inline-block">
      <polyline
        points={points}
        fill="none"
        stroke={color}
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function BotDashboardPanel() {
  const { setError } = useAppStore();
  const [bots, setBots] = useState<BotInfo[]>([]);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [expandedBot, setExpandedBot] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const intervalRef = useRef<NodeJS.Timeout | null>(null);

  const fetchBots = useCallback(async () => {
    setIsLoading(true);
    try {
      const [botsRes, summaryRes] = await Promise.all([
        fetch('/api/bots/list'),
        fetch('/api/bots/summary'),
      ]);

      if (botsRes.ok) {
        const botsData = await botsRes.json();
        setBots(botsData.bots || []);
      }
      if (summaryRes.ok) {
        setSummary(await summaryRes.json());
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to fetch bot data');
    } finally {
      setIsLoading(false);
    }
  }, [setError]);

  const fetchBotDetail = useCallback(async (botId: string) => {
    try {
      const res = await fetch(`/api/bots/detail/${botId}`);
      if (res.ok) {
        const detail = await res.json();
        setBots(prev => prev.map(b => b.id === botId ? { ...b, ...detail } : b));
      }
    } catch (err) { console.warn('[BotDashboard] Detail fetch failed:', err); }
  }, []);

  const botAction = useCallback(async (botId: string, action: 'stop' | 'restart' | 'delete' | 'approve' | 'reject') => {
    try {
      const res = await fetch(`/api/bots/detail/${botId}`, {
        method: action === 'delete' ? 'DELETE' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      if (res.ok) {
        await fetchBots();
      } else {
        const err = await res.json().catch(() => ({}));
        setError(err.detail || `Failed to ${action} bot`);
      }
    } catch (err: unknown) {
      // BATCH-QFORGE: narrow unknown → Error before reading .message.
      setError(err instanceof Error ? err.message : `${action} failed`);
    }
  }, [fetchBots, setError]);

  // Auto-refresh (pauses when tab is hidden to avoid unnecessary polling)
  useEffect(() => {
    fetchBots();
    if (autoRefresh) {
      intervalRef.current = setInterval(() => {
        if (document.visibilityState === 'visible') {
          fetchBots();
        }
      }, 5000); // 5s for live feel
    }
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, [autoRefresh, fetchBots]);

  // Fetch detail when expanded
  useEffect(() => {
    if (expandedBot) fetchBotDetail(expandedBot);
  }, [expandedBot, fetchBotDetail]);

  const statusColor = (status: string) => {
    switch (status) {
      case 'running': return 'text-green-500';
      case 'stopped': return 'text-yellow-500';
      case 'killed': return 'text-red-500';
      default: return 'text-muted-fg';
    }
  };

  const statusBadge = (status: string) => {
    switch (status) {
      case 'running': return <Badge className="bg-green-500/20 text-green-500 border-green-500/30 text-[10px]">RUNNING</Badge>;
      case 'stopped': return <Badge variant="outline" className="text-yellow-500 border-yellow-500/30 text-[10px]">STOPPED</Badge>;
      case 'killed': return <Badge variant="destructive" className="text-[10px]">KILLED</Badge>;
      default: return <Badge variant="outline" className="text-[10px]">{status.toUpperCase()}</Badge>;
    }
  };

  return (
    <div className="space-y-6">
      {/* ── Dashboard Header ── */}
      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle className="pepy-heading flex items-center gap-2">
            <Bot className="h-5 w-5 text-stem" />
            Bot Dashboard
          </CardTitle>
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={autoRefresh}
                onChange={(e) => setAutoRefresh(e.target.checked)}
                className="size-3.5 accent-stem"
              />
              <span className="pepy-label text-xs">Auto-refresh</span>
            </label>
            <Button variant="ghost" size="sm" onClick={fetchBots} disabled={isLoading}>
              <RefreshCw className={cn('h-3.5 w-3.5', isLoading && 'animate-spin')} />
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          <p className="pepy-body text-sm">
            Monitor all deployed paper trading bots in real time. Each bot tracks equity,
            P&L, win rate, and signals. Use this dashboard to manage running strategies,
            diagnose issues, and compare bot performance.
          </p>
        </CardContent>
      </Card>

      {/* ── Summary Stats ── */}
      {summary && (
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-4">
          <Card className="p-4">
            <span className="pepy-label">Total Bots</span>
            <span className="pepy-value text-xl">{summary.total_bots}</span>
          </Card>
          <Card className="p-4">
            <span className="pepy-label">Running</span>
            <span className="pepy-value text-xl text-green-500">{summary.running_bots}</span>
          </Card>
          <Card className="p-4">
            <span className="pepy-label">Total P&L</span>
            <span className={cn('pepy-value text-xl', summary.total_pnl > 0 ? 'text-green-500' : summary.total_pnl < 0 ? 'text-red-500' : '')}>
              {summary.total_pnl > 0 ? '+' : ''}{summary.total_pnl.toFixed(2)}
            </span>
          </Card>
          <Card className="p-4">
            <span className="pepy-label">Total Equity</span>
            <span className="pepy-value text-xl">${summary.total_equity.toLocaleString()}</span>
          </Card>
          <Card className="p-4">
            <span className="pepy-label">Avg Win Rate</span>
            <span className="pepy-value text-xl">{summary.avg_win_rate.toFixed(1)}%</span>
          </Card>
          <Card className="p-4">
            <span className="pepy-label">Avg Sharpe</span>
            <span className="pepy-value text-xl">{summary.avg_sharpe.toFixed(2)}</span>
          </Card>
        </div>
      )}

      {/* ── Bot List ── */}
      <Card>
        <CardHeader>
          <CardTitle className="pepy-heading">Deployed Bots</CardTitle>
        </CardHeader>
        <CardContent>
          {bots.length === 0 ? (
            <div className="text-center py-12">
              <Bot className="h-12 w-12 text-muted-fg mx-auto mb-4" />
              <p className="pepy-body text-sm text-muted-fg">
                No bots deployed yet. Go to the Paper Trade tab to deploy a strategy,
                or use the register endpoint to add a bot.
              </p>
              <Button
                variant="outline"
                className="mt-4"
                onClick={() => {
                  // Quick-launch a demo bot
                  const registerBot = async () => {
                    try {
                      await fetch('/api/bots/list', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          strategy_id: 'sma_crossover',
                          symbol: 'EURUSD',
                          capital: 100000,
                          params: { fast_period: 10, slow_period: 30 },
                        }),
                      });
                      fetchBots();
                    } catch (err: unknown) {
                      setError(err instanceof Error ? err.message : 'Failed to register demo bot');
                    }
                  };
                  registerBot();
                }}
              >
                <Play className="h-4 w-4 mr-2" />
                Launch Demo Bot
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              {bots.map((bot) => {
                const isExpanded = expandedBot === bot.id;
                const equityData = bot.equity_history?.map(h => h.equity) || [];
                const sparkColor = bot.pnl >= 0 ? '#22c55e' : '#ef4444';

                return (
                  <div key={bot.id} className="border border-rule">
                    {/* ── Bot Row ── */}
                    <div
                      className="flex items-center gap-4 p-4 cursor-pointer hover:bg-sidebar-accent/30 transition-colors"
                      onClick={() => setExpandedBot(isExpanded ? null : bot.id)}
                    >
                      {/* Status indicator */}
                      <div className="flex items-center gap-2 min-w-[90px]">
                        <span className={cn('inline-block h-2 w-2 rounded-full', bot.status === 'running' ? 'bg-green-500 animate-pulse' : bot.status === 'killed' ? 'bg-red-500' : 'bg-yellow-500')} />
                        {statusBadge(bot.status)}
                      </div>

                      {/* Bot identity */}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-serif text-sm truncate">{bot.strategy_id}</span>
                          <Badge variant="outline" className="text-[9px] font-serif">{bot.symbol}</Badge>
                        </div>
                        <div className="flex items-center gap-3 mt-1">
                          <span className="pepy-label text-[10px]">
                            <Clock className="inline h-3 w-3 mr-1" />
                            {formatUptime(bot.uptime_seconds)}
                          </span>
                          <span className="pepy-label text-[10px]">
                            {bot.trade_count} trades
                          </span>
                          <span className="pepy-label text-[10px]">
                            Win: {bot.win_rate.toFixed(0)}%
                          </span>
                        </div>
                      </div>

                      {/* Sparkline */}
                      <div className="hidden sm:block">
                        <MiniSparkline data={equityData} color={sparkColor} />
                      </div>

                      {/* Equity & PnL */}
                      <div className="text-right min-w-[120px]">
                        <div className="font-serif text-sm">
                          ${bot.current_equity.toLocaleString(undefined, { maximumFractionDigits: 0 })}
                        </div>
                        <div className={cn('font-serif text-xs flex items-center justify-end gap-1', bot.pnl > 0 ? 'text-green-500' : bot.pnl < 0 ? 'text-red-500' : 'text-muted-fg')}>
                          {bot.pnl > 0 ? <ArrowUpRight className="h-3 w-3" /> : bot.pnl < 0 ? <ArrowDownRight className="h-3 w-3" /> : <Minus className="h-3 w-3" />}
                          {bot.pnl > 0 ? '+' : ''}{bot.pnl.toFixed(2)} ({bot.pnl_pct > 0 ? '+' : ''}{bot.pnl_pct.toFixed(2)}%)
                        </div>
                      </div>

                      {/* Sharpe */}
                      <div className="hidden lg:block text-right min-w-[60px]">
                        <span className="pepy-label text-[10px]">Sharpe</span>
                        <div className={cn('font-serif text-xs', bot.sharpe > 1 ? 'text-green-500' : 'text-muted-fg')}>
                          {bot.sharpe.toFixed(2)}
                        </div>
                      </div>

                      {/* Expand arrow */}
                      {isExpanded ? <ChevronUp className="h-4 w-4 text-muted-fg" /> : <ChevronDown className="h-4 w-4 text-muted-fg" />}
                    </div>

                    {/* ── Expanded Detail ── */}
                    {isExpanded && (
                      <div className="border-t border-rule p-4 bg-sidebar-accent/10 space-y-4">
                        {/* Metrics Grid */}
                        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-4">
                          <div>
                            <span className="pepy-label">Max Drawdown</span>
                            <span className="font-serif text-sm text-red-500">{bot.max_drawdown.toFixed(2)}%</span>
                          </div>
                          <div>
                            <span className="pepy-label">Signals</span>
                            <span className="font-serif text-sm">{bot.signal_count}</span>
                          </div>
                          <div>
                            <span className="pepy-label">Started</span>
                            <span className="font-serif text-xs">{timeAgo(bot.started_at)}</span>
                          </div>
                          <div>
                            <span className="pepy-label">Last Heartbeat</span>
                            <span className="font-serif text-xs">{timeAgo(bot.last_heartbeat)}</span>
                          </div>
                          <div>
                            <span className="pepy-label">Capital</span>
                            <span className="font-serif text-sm">${bot.capital.toLocaleString()}</span>
                          </div>
                          <div>
                            <span className="pepy-label">Sharpe</span>
                            <span className={cn('font-serif text-sm', bot.sharpe > 1 ? 'text-green-500' : '')}>{bot.sharpe.toFixed(2)}</span>
                          </div>
                        </div>

                        {/* Last Signal */}
                        {bot.last_signal && (
                          <div className="flex items-center gap-2">
                            <Zap className="h-3.5 w-3.5 text-yellow-500" />
                            <span className="pepy-label">Last Signal:</span>
                            <Badge variant="outline" className={cn('text-[10px] font-serif', bot.last_signal.type === 'BUY' ? 'text-green-500 border-green-500/30' : 'text-red-500 border-red-500/30')}>
                              {bot.last_signal.type}
                            </Badge>
                            <span className="font-serif text-xs text-muted-fg">
                              @ {bot.last_signal.price} · {timeAgo(bot.last_signal.timestamp)}
                            </span>
                          </div>
                        )}

                        {/* Recent Trades */}
                        {bot.recent_trades && bot.recent_trades.length > 0 && (
                          <div>
                            <span className="pepy-label">Recent Trades</span>
                            <div className="mt-2 overflow-x-auto">
                              <table className="w-full text-xs font-serif">
                                <thead>
                                  <tr className="border-b border-rule">
                                    <th className="py-1 pr-3 text-left pepy-label">Time</th>
                                    <th className="py-1 pr-3 text-left pepy-label">Side</th>
                                    <th className="py-1 pr-3 text-right pepy-label">Price</th>
                                    <th className="py-1 pr-3 text-right pepy-label">Qty</th>
                                    <th className="py-1 text-right pepy-label">P&L</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {bot.recent_trades.slice(-10).map((trade, idx) => (
                                    <tr key={idx} className="border-b border-rule/30">
                                      <td className="py-1 pr-3">{timeAgo(trade.timestamp)}</td>
                                      <td className={cn('py-1 pr-3', trade.side === 'buy' ? 'text-green-500' : 'text-red-500')}>
                                        {trade.side.toUpperCase()}
                                      </td>
                                      <td className="py-1 pr-3 text-right">{trade.price.toFixed(4)}</td>
                                      <td className="py-1 pr-3 text-right">{trade.qty.toFixed(2)}</td>
                                      <td className={cn('py-1 text-right', trade.pnl > 0 ? 'text-green-500' : 'text-red-500')}>
                                        {trade.pnl > 0 ? '+' : ''}{trade.pnl.toFixed(2)}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        )}

                        {/* Actions */}
                        <div className="flex items-center gap-3 pt-2 border-t border-rule/50">
                          {bot.status === 'pending_approval' && (
                            <>
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={(e) => { e.stopPropagation(); botAction(bot.id, 'approve'); }}
                                className="gap-1 text-emerald-600 border-emerald-600/30 hover:bg-emerald-500/10"
                                title="Approve this AI-generated strategy. Required before it can start trading."
                              >
                                <CheckCircle2 className="h-3 w-3" />Approve
                              </Button>
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={(e) => { e.stopPropagation(); botAction(bot.id, 'reject'); }}
                                className="gap-1 text-red-600 border-red-600/30 hover:bg-red-500/10"
                                title="Reject this AI-generated strategy. The bot will be marked blocked and not allowed to run."
                              >
                                <XCircle className="h-3 w-3" />Reject
                              </Button>
                            </>
                          )}
                          {bot.status === 'running' ? (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={(e) => { e.stopPropagation(); botAction(bot.id, 'stop'); }}
                              className="gap-1 text-yellow-600 border-yellow-600/30 hover:bg-yellow-500/10"
                            >
                              <Square className="h-3 w-3" />Stop
                            </Button>
                          ) : bot.status !== 'pending_approval' && bot.status !== 'blocked' ? (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={(e) => { e.stopPropagation(); botAction(bot.id, 'restart'); }}
                              className="gap-1 text-green-600 border-green-600/30 hover:bg-green-500/10"
                            >
                              <Play className="h-3 w-3" />Restart
                            </Button>
                          ) : null}
                          {bot.status !== 'pending_approval' && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={(e) => { e.stopPropagation(); botAction(bot.id, 'delete'); }}
                              className="gap-1 text-red-600 border-red-600/30 hover:bg-red-500/10"
                            >
                              <Trash2 className="h-3 w-3" />Remove
                            </Button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
