'use client';

import { useAppStore } from '@/lib/store';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  LineChart,
  Line,
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RTooltip,
  ResponsiveContainer,
} from 'recharts';
import {
  Loader2,
  Activity,
  Dices,
  GitBranch,
  FlaskConical,
} from 'lucide-react';
import { formatNumber, formatPercent, formatCurrency, cn } from '@/lib/utils';
import { useState } from 'react';

// ── Sensitivity Tab ──
function SensitivityTab() {
  const { strategies, selectedStrategyId, sensitivityResults, isAnalyzing } = useAppStore();
  const [selectedParam, setSelectedParam] = useState<string>('');

  const selectedStrategy = strategies.find((s) => s.id === selectedStrategyId);
  const currentResult = selectedParam
    ? sensitivityResults.find((r) => r.paramName === selectedParam)
    : sensitivityResults[0];

  const handleRunSensitivity = async () => {
    if (!selectedStrategyId || !selectedParam) return;
    const { setIsAnalyzing, addSensitivityResult, clearSensitivityResults, setError } = useAppStore.getState();
    clearSensitivityResults();
    setIsAnalyzing(true);
    setError(null);

    try {
      const config = useAppStore.getState();
      const paramDef = selectedStrategy?.paramDefs.find((p) => p.name === selectedParam);
      if (!paramDef) {
        throw new Error(`Parameter "${selectedParam}" not found in strategy`);
      }

      const range = {
        min: Math.max(paramDef.min, Math.floor(paramDef.defaultValue * 0.5)),
        max: Math.min(paramDef.max, Math.ceil(paramDef.defaultValue * 1.5)),
        step: paramDef.step,
      };

      const res = await fetch('/api/backtest/sensitivity', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          strategyId: selectedStrategyId,
          symbol: config.selectedSymbol,
          startDate: config.startDate,
          endDate: config.endDate,
          initialCapital: config.initialCapital,
          commissionPerTrade: config.commissionPerTrade,
          slippagePct: config.slippagePct,
          positionSizePct: config.positionSizePct,
          strategyParams: config.strategyParams,
          paramName: selectedParam,
          range,
        }),
      });

      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error(data.error || `Sensitivity failed (HTTP ${res.status})`);
      }
      addSensitivityResult(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sensitivity analysis failed';
      setError(`Sensitivity: ${msg}`);
    } finally {
      setIsAnalyzing(false);
    }
  };

  const chartData = currentResult?.testedValues.map((p) => ({
    value: p.paramValue,
    sharpe: p.sharpeRatio,
    returnPct: p.totalReturn * 100,
    maxDD: p.maxDrawdown * 100,
    winRate: p.winRate * 100,
  })) || [];

  return (
    <div className="space-y-0">
      <section className="pt-6 pb-4 border-b border-rule space-y-3">
        <div className="space-y-1.5">
          <Label className="text-xs font-medium">Parameter</Label>
          <Select value={selectedParam} onValueChange={setSelectedParam}>
            <SelectTrigger className="w-full h-8 text-xs">
              <SelectValue placeholder="Select parameter..." />
            </SelectTrigger>
            <SelectContent>
              {selectedStrategy?.paramDefs.map((p) => (
                <SelectItem key={p.name} value={p.name}>
                  {p.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <Button
          onClick={handleRunSensitivity}
          disabled={isAnalyzing || !selectedParam}
          className="w-full pepy-btn-primary"
          size="sm"
        >
          {isAnalyzing ? (
            <>
              <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              Analyzing...
            </>
          ) : (
            <>
              <Activity className="w-4 h-4 mr-2" />
              Run Sensitivity
            </>
          )}
        </Button>
      </section>

      {chartData.length > 0 && (
        <section className="pt-6 pb-4 border-b border-rule">
          <header className="pb-4">
            <h3 className="pepy-heading-md">
              Sensitivity: {currentResult?.paramName}
            </h3>
          </header>
          <ResponsiveContainer width="100%" height={300}>
            <LineChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--rule)" opacity={0.3} />
              <XAxis
                dataKey="value"
                tick={{ fontSize: 10, fill: 'var(--muted)' }}
              />
              <YAxis
                tick={{ fontSize: 10, fill: 'var(--muted)' }}
              />
              <RTooltip
                contentStyle={{
                  backgroundColor: 'var(--card)',
                  border: '1px solid var(--rule)',
                  borderRadius: '0px',
                  fontSize: '11px',
                  color: 'var(--ink)',
                }}
              />
              <Line type="monotone" dataKey="sharpe" stroke="var(--profit)" strokeWidth={2} dot={false} name="Sharpe" />
              <Line type="monotone" dataKey="returnPct" stroke="var(--stem)" strokeWidth={1.5} dot={false} name="Return %" />
              <Line type="monotone" dataKey="maxDD" stroke="var(--loss)" strokeWidth={1.5} dot={false} name="Max Drawdown %" strokeDasharray="4 2" />
            </LineChart>
          </ResponsiveContainer>
        </section>
      )}
    </div>
  );
}

// ── Monte Carlo Tab ──
function MonteCarloTab() {
  const { backtestResult, monteCarloResult, isAnalyzing } = useAppStore();

  const handleRunMC = async () => {
    if (!backtestResult) return;
    const { setIsAnalyzing, setMonteCarloResult, setError } = useAppStore.getState();
    setIsAnalyzing(true);
    setError(null);

    try {
      const res = await fetch('/api/backtest/monte-carlo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          backtestResult,
          simulations: 500,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error(data.error || `Monte Carlo failed (HTTP ${res.status})`);
      }
      setMonteCarloResult(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Monte Carlo simulation failed';
      setError(`Monte Carlo: ${msg}`);
    } finally {
      setIsAnalyzing(false);
    }
  };

  const percentileData = monteCarloResult
    ? [
        { label: 'P5', value: monteCarloResult.percentile5 },
        { label: 'P25', value: monteCarloResult.percentile25 },
        { label: 'P50', value: monteCarloResult.percentile50 },
        { label: 'P75', value: monteCarloResult.percentile75 },
        { label: 'P95', value: monteCarloResult.percentile95 },
      ]
    : [];

  return (
    <div className="space-y-0">
      <section className="pt-6 pb-4 border-b border-rule space-y-3">
        <Button
          onClick={handleRunMC}
          disabled={isAnalyzing || !backtestResult}
          className="w-full pepy-btn-primary"
          size="sm"
        >
          {isAnalyzing ? (
            <>
              <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              Simulating...
            </>
          ) : (
            <>
              <Dices className="w-4 h-4 mr-2" />
              Run Monte Carlo (500 sims)
            </>
          )}
        </Button>
        {!backtestResult && (
          <p className="pepy-label text-center">
            Run a backtest first
          </p>
        )}
      </section>

      {monteCarloResult && (
        <>
          {/* Percentile results */}
          <section className="pt-6 pb-4 border-b border-rule">
            <header className="pb-4">
              <h3 className="pepy-heading-md">
                Final Equity Distribution
              </h3>
            </header>
            <div className="grid grid-cols-5 gap-2 mb-4">
              {percentileData.map((p) => (
                <div key={p.label} className="flex flex-col gap-1.5">
                  <span className="pepy-label">{p.label}</span>
                  <span className="pepy-value text-sm">
                    {formatCurrency(p.value, 0)}
                  </span>
                </div>
              ))}
            </div>

            <ResponsiveContainer width="100%" height={200}>
              <BarChart data={percentileData}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--rule)" opacity={0.3} />
                <XAxis dataKey="label" tick={{ fontSize: 10, fill: 'var(--muted)' }} />
                <YAxis
                  tick={{ fontSize: 10, fill: 'var(--muted)' }}
                  tickFormatter={(v) => `$${(v / 1000).toFixed(0)}k`}
                />
                <RTooltip
                  contentStyle={{
                    backgroundColor: 'var(--card)',
                    border: '1px solid var(--rule)',
                    borderRadius: '0px',
                    fontSize: '11px',
                    color: 'var(--ink)',
                  }}
                  formatter={(value: number) => [formatCurrency(value, 0), 'Equity']}
                />
                <Bar dataKey="value" fill="var(--stem)" radius={[0, 0, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </section>

          {/* Summary Stats */}
          <section className="pt-6 pb-4 border-b border-rule">
            <div className="grid grid-cols-2 gap-x-6 gap-y-2">
              <div className="flex items-center justify-between py-1 border-b border-rule">
                <span className="pepy-label">Mean Return</span>
                <span className={cn('pepy-value font-medium', monteCarloResult.meanReturn >= 0 ? 'profit-text' : 'loss-text')}>
                  {formatPercent(monteCarloResult.meanReturn)}
                </span>
              </div>
              <div className="flex items-center justify-between py-1 border-b border-rule">
                <span className="pepy-label">Mean Sharpe</span>
                <span className="pepy-value font-medium">
                  {formatNumber(monteCarloResult.meanSharpe)}
                </span>
              </div>
              <div className="flex items-center justify-between py-1 border-b border-rule">
                <span className="pepy-label">Mean Max Drawdown</span>
                <span className="pepy-value font-medium loss-text">
                  {formatPercent(monteCarloResult.meanMaxDrawdown)}
                </span>
              </div>
              <div className="flex items-center justify-between py-1 border-b border-rule">
                <span className="pepy-label">% Profitable</span>
                <span className={cn('pepy-value font-medium', monteCarloResult.percentProfitable >= 0.5 ? 'profit-text' : 'loss-text')}>
                  {formatPercent(monteCarloResult.percentProfitable)}
                </span>
              </div>
              <div className="flex items-center justify-between py-1 border-b border-rule">
                <span className="pepy-label">Simulations</span>
                <span className="pepy-value font-medium">
                  {monteCarloResult.simulations}
                </span>
              </div>
              <div className="flex items-center justify-between py-1 border-b border-rule">
                <span className="pepy-label">Mean Final Equity</span>
                <span className="pepy-value font-medium">
                  {formatCurrency(monteCarloResult.meanFinalEquity, 0)}
                </span>
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

// ── Walk-Forward Tab ──
function WalkForwardTab() {
  const { walkForwardResults, isWalkForwardRunning, backtestResult } = useAppStore();

  const handleRunWFA = async () => {
    if (!backtestResult) return;
    const { setIsWalkForwardRunning, setWalkForwardResults, setError } = useAppStore.getState();
    setIsWalkForwardRunning(true);
    setError(null);

    try {
      const config = useAppStore.getState();
      const res = await fetch('/api/backtest/walk-forward', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          strategyId: config.selectedStrategyId,
          symbol: config.selectedSymbol,
          startDate: config.startDate,
          endDate: config.endDate,
          initialCapital: config.initialCapital,
          commissionPerTrade: config.commissionPerTrade,
          slippagePct: config.slippagePct,
          positionSizePct: config.positionSizePct,
          strategyParams: config.strategyParams,
          numWindows: 5,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error(data.error || `Walk-forward failed (HTTP ${res.status})`);
      }
      setWalkForwardResults(data.windows || []);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Walk-forward analysis failed';
      setError(`Walk-Forward: ${msg}`);
    } finally {
      setIsWalkForwardRunning(false);
    }
  };

  return (
    <div className="space-y-0">
      <section className="pt-6 pb-4 border-b border-rule space-y-3">
        <Button
          onClick={handleRunWFA}
          disabled={isWalkForwardRunning || !backtestResult}
          className="w-full pepy-btn-primary"
          size="sm"
        >
          {isWalkForwardRunning ? (
            <>
              <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              Running WFA...
            </>
          ) : (
            <>
              <GitBranch className="w-4 h-4 mr-2" />
              Run Walk-Forward Analysis
            </>
          )}
        </Button>
        {!backtestResult && (
          <p className="pepy-label text-center">
            Run a backtest first
          </p>
        )}
      </section>

      {walkForwardResults.length > 0 && (
        <section className="pt-6 pb-4 border-b border-rule">
          <header className="pb-4">
            <h3 className="pepy-heading-md">
              Walk-Forward Windows
            </h3>
          </header>
          <ScrollArea className="max-h-96">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pepy-label">#</TableHead>
                  <TableHead className="pepy-label">IS Period</TableHead>
                  <TableHead className="pepy-label">OOS Period</TableHead>
                  <TableHead className="pepy-label text-right">IS Sharpe</TableHead>
                  <TableHead className="pepy-label text-right">OOS Sharpe</TableHead>
                  <TableHead className="pepy-label text-right">Decay Ratio</TableHead>
                  <TableHead className="pepy-label">Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {walkForwardResults.map((w) => (
                  <TableRow key={w.windowIndex}>
                    <TableCell className="pepy-value">{w.windowIndex + 1}</TableCell>
                    <TableCell className="pepy-label">
                      {(w.isStart ?? w.inStart ?? '').slice(0, 10)} → {(w.isEnd ?? w.inEnd ?? '').slice(0, 10)}
                    </TableCell>
                    <TableCell className="pepy-label">
                      {(w.oosStart ?? w.outStart ?? '').slice(0, 10)} → {(w.oosEnd ?? w.outEnd ?? '').slice(0, 10)}
                    </TableCell>
                    <TableCell className="pepy-value text-right">
                      {formatNumber(w.isSharpe ?? w.inSharpe ?? 0)}
                    </TableCell>
                    <TableCell
                      className={cn(
                        'pepy-value text-right font-medium',
                        (w.oosSharpe ?? w.outSharpe ?? 0) >= 0.5 * (w.isSharpe ?? w.inSharpe ?? 0) ? 'profit-text' : 'loss-text',
                      )}
                    >
                      {formatNumber(w.oosSharpe ?? w.outSharpe ?? 0)}
                    </TableCell>
                    <TableCell
                      className={cn(
                        'pepy-value text-right font-medium',
                        (w.decayRatio ?? w.decay ?? 0) >= 0.5 ? 'profit-text' : (w.decayRatio ?? w.decay ?? 0) >= 0.3 ? 'pepy-tag-orange' : 'loss-text',
                      )}
                    >
                      {formatNumber(w.decayRatio ?? w.decay ?? 0)}
                    </TableCell>
                    <TableCell>
                      <span
                        className={cn(
                          (w.decayRatio ?? w.decay ?? 0) >= 0.5
                            ? 'pepy-tag-green'
                            : (w.decayRatio ?? w.decay ?? 0) >= 0.3
                            ? 'pepy-tag-orange'
                            : 'pepy-tag-red',
                        )}
                      >
                        {(w.decayRatio ?? w.decay ?? 0) >= 0.5 ? 'PASS' : (w.decayRatio ?? w.decay ?? 0) >= 0.3 ? 'WARN' : 'FAIL'}
                      </span>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ScrollArea>
        </section>
      )}
    </div>
  );
}

// ── Main Panel ──
export function RobustnessPanel() {
  return (
    <Tabs defaultValue="sensitivity" className="space-y-0">
      <TabsList className="grid w-full grid-cols-3">
        <TabsTrigger value="sensitivity" className="text-xs gap-1.5 pepy-nav-text">
          <Activity className="w-3.5 h-3.5" />
          Sensitivity
        </TabsTrigger>
        <TabsTrigger value="monte-carlo" className="text-xs gap-1.5 pepy-nav-text">
          <Dices className="w-3.5 h-3.5" />
          Monte Carlo
        </TabsTrigger>
        <TabsTrigger value="walk-forward" className="text-xs gap-1.5 pepy-nav-text">
          <GitBranch className="w-3.5 h-3.5" />
          Walk-Forward
        </TabsTrigger>
      </TabsList>

      <TabsContent value="sensitivity">
        <SensitivityTab />
      </TabsContent>
      <TabsContent value="monte-carlo">
        <MonteCarloTab />
      </TabsContent>
      <TabsContent value="walk-forward">
        <WalkForwardTab />
      </TabsContent>
    </Tabs>
  );
}
