'use client';

import { useState } from 'react';
import { useAppStore } from '@/lib/store';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Trophy, Play, RotateCcw, Users, Crown, Skull, ChevronRight } from 'lucide-react';

const STRATEGY_OPTIONS = [
  { id: 'rsi-mean-reversion', name: 'RSI Mean Reversion' },
  { id: 'bollinger-mean-reversion', name: 'Bollinger Bands' },
  { id: 'macd-crossover', name: 'MACD Crossover' },
  { id: 'ma-crossover', name: 'MA Crossover' },
  { id: 'atr-trend', name: 'ATR Trend Filter' },
  { id: 'momentum-breakout', name: 'Momentum Breakout' },
  { id: 'volatility-breakout', name: 'Volatility Breakout' },
  { id: 'pairs-zscore', name: 'Pairs Z-Score' },
];

export function TournamentPanel() {
  const {
    tournamentResult,
    isTournamentRunning,
    setIsTournamentRunning,
    setTournamentResult,
    selectedSymbol,
    setError,
  } = useAppStore();

  const [entries, setEntries] = useState([
    { strategy_id: 'rsi-mean-reversion', strategy_name: 'RSI MR', symbol: selectedSymbol, params: {} },
    { strategy_id: 'ma-crossover', strategy_name: 'MA Cross', symbol: selectedSymbol, params: {} },
    { strategy_id: 'macd-crossover', strategy_name: 'MACD', symbol: selectedSymbol, params: {} },
    { strategy_id: 'bollinger-mean-reversion', strategy_name: 'BB MR', symbol: selectedSymbol, params: {} },
  ]);
  const [rounds, setRounds] = useState(3);
  const [elimPct, setElimPct] = useState(50);

  const addEntry = () => {
    if (entries.length >= 8) return;
    const remaining = STRATEGY_OPTIONS.filter(s => !entries.some(e => e.strategy_id === s.id));
    const next = remaining[0] || STRATEGY_OPTIONS[entries.length % STRATEGY_OPTIONS.length];
    const currentSymbol = useAppStore.getState().selectedSymbol;
    setEntries([...entries, { strategy_id: next.id, strategy_name: next.name.split(' ')[0], symbol: currentSymbol, params: {} }]);
  };

  const removeEntry = (idx: number) => {
    if (entries.length <= 2) return;
    setEntries(entries.filter((_, i) => i !== idx));
  };

  const runTournament = async () => {
    setIsTournamentRunning(true);
    setError(null);
    try {
      const res = await fetch('/api/tournament', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: `Tournament ${new Date().toISOString().slice(0, 10)}`,
          entries,
          rounds,
          elimination_pct: elimPct / 100,
          scoring_weights: { pnl: 0.25, win_rate: 0.20, max_dd: 0.25, trades: 0.10, profit_factor: 0.20 },
          symbol: useAppStore.getState().selectedSymbol,
          start_date: useAppStore.getState().startDate,
          end_date: useAppStore.getState().endDate,
          initial_capital: useAppStore.getState().initialCapital,
          data_source: useAppStore.getState().dataSourceMode || 'yfinance',
        }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || 'Tournament failed');
      }

      const data = await res.json();
      setTournamentResult(data);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Tournament error');
    } finally {
      setIsTournamentRunning(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* ── Setup ── */}
      <Card>
        <CardHeader>
          <CardTitle className="pepy-heading flex items-center gap-2">
            <Trophy className="h-5 w-5 text-stem" />
            Champion / Challenger Tournament
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="pepy-body text-sm">
            Pit strategies against each other in elimination rounds. Bottom performers are eliminated each round until a champion emerges.
          </p>

          {/* Scoring formula display */}
          <div className="p-2 border border-rule bg-paper text-xs font-serif">
            Score = PnL × 0.25 + WinRate × 0.20 + (1−MaxDD) × 0.25 + Trades × 0.10 + ProfitFactor × 0.20
          </div>

          {/* Entries */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="pepy-label">Entries ({entries.length})</span>
              <Button variant="outline" size="sm" onClick={addEntry} disabled={entries.length >= 8}>
                + Add Challenger
              </Button>
            </div>
            {entries.map((entry, idx) => (
              <div key={idx} className="flex items-center gap-2 p-2 border border-rule bg-paper">
                <span className="font-serif text-xs text-muted-fg w-6">#{idx + 1}</span>
                <select
                  value={entry.strategy_id}
                  onChange={e => {
                    const newEntries = [...entries];
                    const opt = STRATEGY_OPTIONS.find(s => s.id === e.target.value);
                    newEntries[idx] = { ...entry, strategy_id: e.target.value, strategy_name: opt?.name.split(' ')[0] || e.target.value };
                    setEntries(newEntries);
                  }}
                  className="flex-1 border border-rule bg-transparent h-8 text-sm font-serif"
                >
                  {STRATEGY_OPTIONS.map(s => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
                <span className="pepy-label text-[10px]">{entry.symbol}</span>
                <Button variant="ghost" size="sm" onClick={() => removeEntry(idx)} disabled={entries.length <= 2}>
                  <Skull className="h-3 w-3" />
                </Button>
              </div>
            ))}
          </div>

          {/* Config */}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <span className="pepy-label">Rounds</span>
              <Input type="number" value={rounds} onChange={e => setRounds(parseInt(e.target.value) || 2)} min={1} max={5} className="font-serif" />
            </div>
            <div>
              <span className="pepy-label">Elimination %</span>
              <Input type="number" value={elimPct} onChange={e => setElimPct(parseInt(e.target.value) || 50)} min={20} max={80} className="font-serif" />
            </div>
          </div>

          <Button onClick={runTournament} disabled={isTournamentRunning || entries.length < 2} className="w-full bg-stem hover:bg-stem/90">
            {isTournamentRunning ? (
              <><RotateCcw className="h-4 w-4 animate-spin mr-2" />Running Tournament...</>
            ) : (
              <><Play className="h-4 w-4 mr-2" />Start Tournament</>
            )}
          </Button>

          {/* Reset button */}
          {tournamentResult && (
            <Button variant="outline" onClick={() => setTournamentResult(null)} className="w-full">
              <RotateCcw className="h-4 w-4 mr-2" />Reset Tournament
            </Button>
          )}
        </CardContent>
      </Card>

      {/* ── Results ── */}
      {tournamentResult && (
        <Card>
          <CardHeader>
            <CardTitle className="pepy-heading flex items-center gap-2">
              <Crown className="h-5 w-5 text-amber-500" />
              Tournament Results
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* Champion */}
            {tournamentResult.champion && (
              <div className="p-4 border-2 border-amber-500/40 bg-amber-500/5">
                <div className="flex items-center gap-2">
                  <Crown className="h-6 w-6 text-amber-500 animate-pulse" />
                  <span className="pepy-heading text-lg">{tournamentResult.champion.strategy_name}</span>
                  <span className="pepy-tag-green ml-2">Champion</span>
                </div>
                <div className="mt-2 grid grid-cols-3 gap-4">
                  <div>
                    <span className="pepy-label">Score</span>
                    <span className="pepy-value text-amber-500">{tournamentResult.champion.final_score}</span>
                  </div>
                  <div>
                    <span className="pepy-label">Rank</span>
                    <span className="pepy-value">#{tournamentResult.champion.rank}</span>
                  </div>
                  <div>
                    <span className="pepy-label">ID</span>
                    <span className="pepy-value font-serif text-xs">{tournamentResult.champion.strategy_id}</span>
                  </div>
                </div>
              </div>
            )}

            {/* Round-by-round */}
            {tournamentResult.rounds?.map((round: any, rIdx: number) => (
              <div key={rIdx} className="space-y-2">
                <h4 className="pepy-label flex items-center gap-2">
                  <ChevronRight className="h-3 w-3" />
                  Round {round.round_number} — {round.eliminated?.length || 0} eliminated
                </h4>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm font-serif">
                    <thead>
                      <tr className="border-b border-rule text-left">
                        <th className="py-1 pr-4 pepy-label">#</th>
                        <th className="py-1 pr-4 pepy-label">Strategy</th>
                        <th className="py-1 pr-4 pepy-label text-right">Score</th>
                        <th className="py-1 pr-4 pepy-label text-right">Return</th>
                        <th className="py-1 pr-4 pepy-label text-right">Sharpe</th>
                        <th className="py-1 pr-4 pepy-label text-right">Max Drawdown</th>
                        <th className="py-1 pepy-label">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {round.results?.map((r: any, rIdx2: number) => {
                        const eliminated = round.eliminated?.includes(r.strategy_id);
                        return (
                          <tr key={rIdx2} className={eliminated ? 'opacity-40 line-through' : ''}>
                            <td className="py-1 pr-4">{rIdx2 + 1}</td>
                            <td className="py-1 pr-4">{r.strategy_name}</td>
                            <td className="py-1 pr-4 text-right font-semibold">{r.score}</td>
                            <td className="py-1 pr-4 text-right">{r.return_pct ?? r.total_return?.toFixed(1)}%</td>
                            <td className="py-1 pr-4 text-right">{r.sharpe?.toFixed(2)}</td>
                            <td className="py-1 pr-4 text-right loss-text">{r.max_dd_pct ?? r.max_dd?.toFixed(1)}%</td>
                            <td className="py-1">
                              {eliminated ? (
                                <Badge variant="destructive" className="text-[10px]">Eliminated ✗</Badge>
                              ) : (
                                <Badge className="text-[10px] bg-stem">Advanced ✓</Badge>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}

            {/* Final Rankings */}
            {tournamentResult.final_rankings && (
              <div>
                <h4 className="pepy-label mb-2">Final Rankings</h4>
                {tournamentResult.final_rankings.map((r: any, idx: number) => (
                  <div key={idx} className="flex items-center gap-3 py-1.5 border-b border-rule">
                    <span className={`font-serif text-sm font-bold ${idx === 0 ? 'text-amber-500' : 'text-muted-fg'}`}>
                      #{r.rank}
                    </span>
                    <span className="font-serif text-sm">{r.strategy_name}</span>
                    <span className="ml-auto font-serif text-xs">{r.final_score} pts</span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
