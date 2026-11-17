'use client';

import { useState } from 'react';
import { useAppStore } from '@/lib/store';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Dna, Play, RotateCcw, TrendingUp, ArrowUpRight, ArrowRight, Download, Sparkles, Brain, MessageSquare } from 'lucide-react';

export function GeneticBreederPanel() {
  const {
    selectedStrategyId, strategies, selectedSymbol,
    startDate, endDate, initialCapital, commissionPerTrade, slippagePct,
    positionSizePct, riskPerTradePct, stopLossPct, selectedTimeframe,
  } = useAppStore();
  const [error, setError] = useState<string | null>(null);
  const [strategyId, setStrategyId] = useState(selectedStrategyId || 'rsi-mean-reversion');
  const [popSize, setPopSize] = useState(20);
  const [generations, setGenerations] = useState(10);
  const [mutationRate, setMutationRate] = useState(0.3);
  const [aiGuided, setAiGuided] = useState(false);
  const [result, setResult] = useState<any>(null);
  const [isRunning, setIsRunning] = useState(false);

  const breed = async () => {
    setIsRunning(true);
    setError(null);
    const config = useAppStore.getState();
    const backtestConfig = {
      startDate: config.startDate,
      endDate: config.endDate,
      initialCapital: config.initialCapital,
      commissionPerTrade: config.commissionPerTrade,
      slippagePct: config.slippagePct,
      positionSizePct: config.positionSizePct,
    };
    try {
      const res = await fetch('/api/genetic/breed', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          strategy_id: strategyId,
          symbol: selectedSymbol,
          population_size: popSize,
          generations,
          mutation_rate: mutationRate,
          ai_guided: aiGuided,
          ...backtestConfig,
        }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || 'Breeding failed');
      setResult(await res.json());
    } catch (err: unknown) {
      // BATCH-QFORGE: narrow unknown → Error before reading .message.
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsRunning(false);
    }
  };

  return (
    <div className="space-y-6">
      {error && <div className="p-3 border border-loss/20 bg-loss/5 text-sm loss-text mb-4">{error}</div>}
      <Card>
        <CardHeader>
          <CardTitle className="pepy-heading flex items-center gap-2">
            <Dna className="h-5 w-5 text-stem" />
            Genetic Algorithm Strategy Breeder
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="pepy-body text-sm">
            Evolve optimal strategy parameters using genetic algorithms. Tournament selection, uniform crossover, and Gaussian mutation breed better parameters across generations. Fitness = Sharpe x (1 - MaxDD) x min(trades/20, 1).
          </p>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <span className="pepy-label">Strategy</span>
              <select value={strategyId} onChange={e => setStrategyId(e.target.value)} className="w-full border border-rule bg-transparent h-8 text-sm font-serif">
                {strategies.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            <div>
              <span className="pepy-label">Symbol</span>
              <span className="pepy-value text-sm">{selectedSymbol}</span>
            </div>
            <div>
              <span className="pepy-label">Population Size</span>
              <Input type="number" value={popSize} onChange={e => setPopSize(parseInt(e.target.value) || 20)} min={10} max={100} className="font-serif" />
            </div>
            <div>
              <span className="pepy-label">Generations</span>
              <Input type="number" value={generations} onChange={e => setGenerations(parseInt(e.target.value) || 10)} min={3} max={50} className="font-serif" />
            </div>
            <div>
              <span className="pepy-label">Mutation Rate</span>
              <Input type="number" value={mutationRate} onChange={e => setMutationRate(parseFloat(e.target.value) || 0.3)} min={0.1} max={0.8} step={0.05} className="font-serif" />
            </div>
          </div>

          {/* AI-Guided Toggle */}
          <div className="flex items-center justify-between p-3 border border-stem/20 bg-stem/5 rounded">
            <div className="flex items-center gap-2">
              <Brain className="h-4 w-4 text-stem" />
              <div>
                <span className="pepy-heading text-sm">AI-Guided Evolution</span>
                <p className="text-[10px] text-muted-fg mt-0.5">
                  Uses Gemini to analyze fitness patterns &amp; suggest intelligent mutations.
                  Falls back to random on failure. Uses extraction pool — never exhausts AI Coach budget.
                </p>
              </div>
            </div>
            <Switch
              checked={aiGuided}
              onCheckedChange={setAiGuided}
              aria-label="Toggle AI-guided evolution"
            />
          </div>

          <Button onClick={breed} disabled={isRunning} className="w-full bg-stem hover:bg-stem/90">
            {isRunning ? (
              <><RotateCcw className="h-4 w-4 animate-spin mr-2" />Evolving{aiGuided ? ' with AI...' : '...'} </>
            ) : (
              <>{aiGuided ? <><Sparkles className="h-4 w-4 mr-2" />AI-Guided Breeding</> : <><Dna className="h-4 w-4 mr-2" />Start Breeding</>}</>
            )}
          </Button>

          {result && (
            <div className="flex gap-2">
              <Button
                variant="outline"
                className="flex-1"
                onClick={() => {
                  const config = {
                    strategyId,
                    strategyParams: result.evolved_params ?? {},
                    selectedSymbol,
                    startDate,
                    endDate,
                    initialCapital,
                    commissionPerTrade,
                    slippagePct,
                    positionSizePct,
                    riskPerTradePct,
                    stopLossPct,
                    takeProfitR: useAppStore.getState().takeProfitR,
                    timeframe: selectedTimeframe,
                    dataSource: useAppStore.getState().dataSourceMode,
                    engine: useAppStore.getState().engineMode ?? 'custom',
                    source: 'genetic-breeder',
                    evolvedAt: new Date().toISOString(),
                    improvementPct: result.improvement_pct,
                    aiGuided: result.ai_guided,
                  };
                  const blob = new Blob([JSON.stringify(config, null, 2)], { type: 'application/json' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `quantforge-config-${strategyId}.json`;
                  a.click();
                  URL.revokeObjectURL(url);
                }}
              >
                <Download className="h-4 w-4 mr-2" />Export JSON
              </Button>
              <Button
                variant="outline"
                className="flex-1"
                onClick={() => {
                  const store = useAppStore.getState();
                  store.selectStrategy(strategyId);

                  const evolved = result.evolved_params ?? {};
                  for (const [key, value] of Object.entries(evolved)) {
                    if (typeof value === 'number') store.updateParam(key, value);
                  }

                  store.setConfig({
                    selectedSymbol,
                    startDate,
                    endDate,
                    initialCapital,
                    commissionPerTrade,
                    slippagePct,
                    positionSizePct,
                    riskPerTradePct,
                    stopLossPct,
                    selectedTimeframe: selectedTimeframe as any,
                  });

                  store.setActiveTab('backtest');
                  window.dispatchEvent(new CustomEvent('quant-hub:navigate', {
                    detail: { project: 'quantforge', section: 'backtest' },
                  }));
                }}
              >
                <ArrowRight className="h-4 w-4 mr-2" />Send to Backtester
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {result && (
        <Card>
          <CardHeader>
            <CardTitle className="pepy-heading flex items-center gap-2">
              <TrendingUp className="h-5 w-5 text-stem" />
              Evolution Results — {result.verdict}
              {result.ai_guided && (
                <span className="ml-auto flex items-center gap-1 text-xs text-stem font-serif">
                  <Sparkles className="h-3 w-3" />
                  AI: {result.ai_mutations_total ?? 0} mutations, {result.ai_crossovers_total ?? 0} crossovers
                  {result.ai_models_used?.length > 0 && ` (${result.ai_models_used.join(', ')})`}
                </span>
              )}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* Improvement banner */}
            <div className={`p-3 border ${result.improvement > 0 ? 'border-stem bg-stem/5' : 'border-rule'}`}>
              <div className="flex items-center gap-2">
                {result.improvement > 0 && <ArrowUpRight className="h-4 w-4 text-stem" />}
                <span className="font-serif font-semibold">
                  {result.improvement > 0
                    ? `Evolved improvement: +${result.improvement_pct}% fitness`
                    : 'Default parameters are sufficient'}
                </span>
              </div>
            </div>

            {/* Params comparison */}
            <div>
              <h4 className="pepy-label mb-2">Evolved vs Default Parameters</h4>
              <div className="overflow-x-auto">
                <table className="w-full text-sm font-serif">
                  <thead>
                    <tr className="border-b border-rule">
                      <th className="py-1 pr-4 pepy-label text-left">Parameter</th>
                      <th className="py-1 pr-4 pepy-label text-right">Default</th>
                      <th className="py-1 pr-4 pepy-label text-right text-stem">Evolved</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.keys(result.default_params || {}).map(key => (
                      <tr key={key} className="border-b border-rule/50">
                        <td className="py-1 pr-4">{key}</td>
                        <td className="py-1 pr-4 text-right">{result.default_params[key]}</td>
                        <td className="py-1 pr-4 text-right text-stem font-semibold">
                          {result.evolved_params?.[key] ?? '-'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Fitness progression */}
            {result.generation_log && (
              <div>
                <h4 className="pepy-label mb-2">Fitness Progression</h4>
                <div className="space-y-1">
                  {result.generation_log.map((gen: any) => (
                    <div key={gen.generation} className="flex items-center gap-3 text-xs font-serif">
                      <span className="text-muted-fg w-20">Gen {gen.generation}</span>
                      <div className="flex-1 h-2 bg-rule/30 rounded overflow-hidden">
                        <div
                          className="h-full bg-stem rounded"
                          style={{ width: `${Math.min(100, Math.max(0, gen.best_fitness * 50))}%` }}
                        />
                      </div>
                      <span className="w-16 text-right">{gen.best_fitness}</span>
                      <span className="w-16 text-right text-muted-fg">avg {gen.avg_fitness}</span>
                      {gen.ai_mutations_applied > 0 && (
                        <span className="text-stem" title="AI mutation applied">✦</span>
                      )}
                      {gen.ai_crossovers_applied > 0 && (
                        <span className="text-stem" title="AI crossover applied">⟐</span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* AI Insights — show last generation's AI reasoning */}
            {result.ai_guided && result.generation_log?.some((g: any) => g.ai_insight) && (
              <div className="p-3 border border-stem/20 bg-stem/5 rounded space-y-2">
                <h4 className="pepy-label flex items-center gap-1">
                  <MessageSquare className="h-3 w-3 text-stem" />
                  AI Evolution Insights
                </h4>
                {result.generation_log
                  .filter((g: any) => g.ai_insight)
                  .slice(-3) // Show last 3 generations with insights
                  .map((gen: any) => (
                    <div key={gen.generation} className="text-xs space-y-1">
                      <span className="text-muted-fg">Gen {gen.generation}:</span>
                      <p className="pepy-body text-xs leading-relaxed">{gen.ai_insight.reasoning}</p>
                      {Object.keys(gen.ai_insight.suggested_changes).length > 0 && (
                        <div className="flex flex-wrap gap-1 mt-1">
                          {Object.entries(gen.ai_insight.suggested_changes).map(([k, v]: [string, any]) => (
                            <span key={k} className="px-1.5 py-0.5 bg-stem/10 text-stem rounded font-serif text-[10px]">
                              {k}→{typeof v === 'number' ? v.toFixed(2) : v}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
              </div>
            )}

            {/* Evolved metrics */}
            {result.evolved_metrics && (
              <div>
                <h4 className="pepy-label mb-2">Evolved Strategy Metrics</h4>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {[
                    ['Return', `${result.evolved_metrics.total_return_pct}%`],
                    ['Sharpe', result.evolved_metrics.sharpe_ratio],
                    ['Max Drawdown', `${result.evolved_metrics.max_drawdown_pct}%`],
                    ['Trades', result.evolved_metrics.total_trades],
                  ].map(([label, value]) => (
                    <div key={String(label)}>
                      <span className="pepy-label text-[10px]">{String(label)}</span>
                      <span className="pepy-value text-sm">{String(value)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
