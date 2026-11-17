'use client';

import { useState } from 'react';
import { useAppStore } from '@/lib/store';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { GitBranch, Play, ArrowRight, Trophy } from 'lucide-react';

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

export function ABTestPanel() {
  const { selectedSymbol } = useAppStore();
  const [error, setError] = useState<string | null>(null);
  const [variantA, setVariantA] = useState('rsi-mean-reversion');
  const [variantB, setVariantB] = useState('ma-crossover');
  const [labelA, setLabelA] = useState('RSI MR');
  const [labelB, setLabelB] = useState('MA Cross');
  const [result, setResult] = useState<any>(null);
  const [isRunning, setIsRunning] = useState(false);

  const runTest = async () => {
    setIsRunning(true);
    setError(null);
    try {
      const config = useAppStore.getState();
      const backtestConfig = {
        startDate: config.startDate,
        endDate: config.endDate,
        initialCapital: config.initialCapital,
        commissionPerTrade: config.commissionPerTrade,
        slippagePct: config.slippagePct,
        positionSizePct: config.positionSizePct,
      };
      const res = await fetch('/api/ab-test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          config_a: { strategy_id: variantA, symbol: selectedSymbol, ...backtestConfig },
          config_b: { strategy_id: variantB, symbol: selectedSymbol, ...backtestConfig },
          label_a: labelA,
          label_b: labelB,
        }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || 'A/B test failed');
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
            <GitBranch className="h-5 w-5 text-stem" />
            A/B Strategy Testing
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="pepy-body text-sm">
            Run two strategy variants in parallel with statistical significance testing. Uses independent t-test and Mann-Whitney U test to determine if performance differences are meaningful or just noise.
          </p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Variant A */}
            <div className="p-4 border border-stem/30 bg-stem/5">
              <h4 className="pepy-label mb-2">Variant A</h4>
              <select value={variantA} onChange={e => setVariantA(e.target.value)} className="w-full border border-rule bg-transparent h-8 text-sm font-serif mb-2">
                {STRATEGY_OPTIONS.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <Input value={labelA} onChange={e => setLabelA(e.target.value)} placeholder="Label A" className="font-serif text-sm" />
            </div>
            {/* Variant B */}
            <div className="p-4 border border-amber-500/30 bg-amber-500/5">
              <h4 className="pepy-label mb-2">Variant B</h4>
              <select value={variantB} onChange={e => setVariantB(e.target.value)} className="w-full border border-rule bg-transparent h-8 text-sm font-serif mb-2">
                {STRATEGY_OPTIONS.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <Input value={labelB} onChange={e => setLabelB(e.target.value)} placeholder="Label B" className="font-serif text-sm" />
            </div>
          </div>

          <Button onClick={runTest} disabled={isRunning} className="w-full bg-stem hover:bg-stem/90">
            {isRunning ? 'Running...' : <><Play className="h-4 w-4 mr-2" />Run A/B Test</>}
          </Button>
        </CardContent>
      </Card>

      {result && (
        <Card>
          <CardHeader>
            <CardTitle className="pepy-heading flex items-center gap-2">
              <Trophy className="h-5 w-5 text-amber-500" />
              Results
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* Winner */}
            <div className={`p-3 border ${result.significant ? 'border-stem bg-stem/5' : 'border-rule bg-paper'}`}>
              <span className="pepy-label">Verdict</span>
              <p className="font-serif font-semibold">{result.recommendation}</p>
            </div>

            {/* Comparison table */}
            <div className="overflow-x-auto">
              <table className="w-full text-sm font-serif">
                <thead>
                  <tr className="border-b border-rule">
                    <th className="py-1 pr-4 pepy-label text-left">Metric</th>
                    <th className="py-1 pr-4 pepy-label text-right text-stem">{result.variant_a.label}</th>
                    <th className="py-1 pr-4 pepy-label text-right text-amber-500">{result.variant_b.label}</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    ['Return', `${result.variant_a.total_return}%`, `${result.variant_b.total_return}%`],
                    ['Sharpe', result.variant_a.sharpe, result.variant_b.sharpe],
                    ['Max Drawdown', `${result.variant_a.max_dd}%`, `${result.variant_b.max_dd}%`],
                    ['Win Rate', `${result.variant_a.win_rate}%`, `${result.variant_b.win_rate}%`],
                    ['Trades', result.variant_a.trades, result.variant_b.trades],
                    ['Avg P&L', `$${result.variant_a.avg_pnl}`, `$${result.variant_b.avg_pnl}`],
                    ['95% CI', `[${result.variant_a.ci_95?.[0]}, ${result.variant_a.ci_95?.[1]}]`, `[${result.variant_b.ci_95?.[0]}, ${result.variant_b.ci_95?.[1]}]`],
                  ].map(([label, a, b], idx) => (
                    <tr key={idx} className="border-b border-rule/50">
                      <td className="py-1 pr-4">{label}</td>
                      <td className="py-1 pr-4 text-right">{String(a)}</td>
                      <td className="py-1 pr-4 text-right">{String(b)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Stats */}
            <div className="grid grid-cols-2 gap-3">
              <div className="p-3 border border-rule">
                <span className="pepy-label">T-Test p-value</span>
                <span className="pepy-value text-sm">{result.statistical_tests.t_test.p_value}</span>
              </div>
              <div className="p-3 border border-rule">
                <span className="pepy-label">Mann-Whitney p-value</span>
                <span className="pepy-value text-sm">{result.statistical_tests.mann_whitney.p_value}</span>
              </div>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
