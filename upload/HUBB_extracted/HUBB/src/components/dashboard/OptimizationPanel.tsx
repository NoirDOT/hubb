'use client';

import { useAppStore } from '@/lib/store';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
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
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  Loader2,
  Cpu,
  FlaskConical,
  Shuffle,
  Grid3x3,
} from 'lucide-react';
import {
  ScatterChart,
  Scatter,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RTooltip,
  ResponsiveContainer,
  Cell,
} from 'recharts';
import { formatNumber, formatPercent, cn } from '@/lib/utils';
import { useState } from 'react';

const METHODS = [
  { id: 'grid', label: 'Grid Search', icon: Grid3x3 },
  { id: 'random', label: 'Random Search', icon: Shuffle },
  { id: 'bayesian', label: 'Bayesian', icon: FlaskConical },
];

export function OptimizationPanel() {
  const {
    strategies,
    selectedStrategyId,
    strategyParams,
    optimizationResults,
    isOptimizing,
    optimizationGridResult,
    isOptimizationGridRunning,
  } = useAppStore();

  const [method, setMethod] = useState('grid');
  const [paramRanges, setParamRanges] = useState<Record<string, { min: number; max: number; step: number }>>({});
  const [selectedParams, setSelectedParams] = useState<Record<string, boolean>>({});

  const selectedStrategy = strategies.find((s) => s.id === selectedStrategyId);

  const toggleParam = (name: string) => {
    setSelectedParams((prev) => {
      const next = { ...prev, [name]: !prev[name] };
      if (!next[name]) {
        const { [name]: _, ...rest } = paramRanges;
        setParamRanges(rest);
      } else {
        const paramDef = selectedStrategy?.paramDefs.find((p) => p.name === name);
        if (paramDef) {
          setParamRanges((prev) => ({
            ...prev,
            [name]: {
              min: Math.max(paramDef.min, Math.floor(paramDef.defaultValue * 0.5)),
              max: Math.min(paramDef.max, Math.ceil(paramDef.defaultValue * 1.5)),
              step: paramDef.step,
            },
          }));
        }
      }
      return next;
    });
  };

  const updateRange = (name: string, field: 'min' | 'max' | 'step', value: number) => {
    setParamRanges((prev) => ({
      ...prev,
      [name]: { ...prev[name], [field]: value },
    }));
  };

  const handleRunOptimization = async () => {
    if (!selectedStrategyId || Object.keys(paramRanges).length === 0) return;
    const { setIsOptimizing, setOptimizationResults, setError } = useAppStore.getState();
    setIsOptimizing(true);
    setError(null);

    try {
      const config = useAppStore.getState();
      const res = await fetch('/api/backtest/optimize', {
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
          strategyParams,
          paramRanges,
          method,
        }),
      });

      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error(data.error || `Optimization failed (HTTP ${res.status})`);
      }
      // OptimizationGridResult.results has sharpe/finalEquity aliases for the panel.
      setOptimizationResults((data.results || []) as any);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Optimization failed';
      setError(`Optimization: ${msg}`);
    } finally {
      setIsOptimizing(false);
    }
  };

  // Compute overfit score (simple: ratio of top Sharpe to median Sharpe)
  const overfitScore = optimizationResults.length >= 3
    ? (() => {
        const sharpes = optimizationResults.map((r) => r.sharpeRatio).sort((a, b) => b - a);
        const top = sharpes[0];
        const median = sharpes[Math.floor(sharpes.length / 2)];
        if (median <= 0) return 1;
        const ratio = top / median;
        return Math.min(1, Math.max(0, (ratio - 1) / 3));
      })()
    : 0;

  const overfitBadge = overfitScore < 0.3
    ? { label: 'Low Risk', cls: 'pepy-tag-green' as const }
    : overfitScore < 0.6
    ? { label: 'Moderate', cls: 'pepy-tag-orange' as const }
    : { label: 'High Risk', cls: 'pepy-tag-red' as const };

  // Grid heatmap data
  const heatmapData = optimizationGridResult?.points?.map((p) => ({
    x: p.x,
    y: p.y,
    sharpe: p.sharpe,
    returnPct: p.returnPct,
  })) || [];

  return (
    <div className="space-y-0">
      {/* Param Range Selector */}
      <section className="pt-6 pb-4 border-b border-rule">
        <header className="pb-4 flex items-baseline justify-between gap-4 flex-wrap">
          <h3 className="pepy-heading-md flex items-center gap-2">
            <Cpu className="w-4 h-4" />
            Parameter Optimization
          </h3>
        </header>
        <div className="space-y-4">
          {!selectedStrategy ? (
            <p className="pepy-label">
              Select a strategy first to configure optimization parameters.
            </p>
          ) : (
            <>
              {/* Param checkboxes with ranges */}
              {selectedStrategy.paramDefs.map((param) => (
                <div key={param.name} className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                      <input
                        type="checkbox"
                        checked={!!selectedParams[param.name]}
                        onChange={() => toggleParam(param.name)}
                        className="rounded border-rule"
                      />
                      {param.label}
                    </label>
                    {selectedParams[param.name] && (
                      <span className="pepy-label">
                        current: {strategyParams[param.name] ?? param.defaultValue}
                      </span>
                    )}
                  </div>
                  {selectedParams[param.name] && paramRanges[param.name] && (
                    <div className="grid grid-cols-3 gap-2 pl-5">
                      <div className="space-y-1">
                        <Label className="pepy-label">Min</Label>
                        <Input
                          type="number"
                          value={paramRanges[param.name].min}
                          onChange={(e) => updateRange(param.name, 'min', Number(e.target.value))}
                          className="h-7 text-xs font-serif"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="pepy-label">Max</Label>
                        <Input
                          type="number"
                          value={paramRanges[param.name].max}
                          onChange={(e) => updateRange(param.name, 'max', Number(e.target.value))}
                          className="h-7 text-xs font-serif"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="pepy-label">Step</Label>
                        <Input
                          type="number"
                          value={paramRanges[param.name].step}
                          onChange={(e) => updateRange(param.name, 'step', Number(e.target.value))}
                          className="h-7 text-xs font-serif"
                        />
                      </div>
                    </div>
                  )}
                </div>
              ))}

              <div className="pepy-section-divider" />

              {/* Method selector */}
              <div className="space-y-1.5">
                <Label className="text-xs font-medium">Method</Label>
                <div className="flex gap-2">
                  {METHODS.map((m) => (
                    <Button
                      key={m.id}
                      variant={method === m.id ? 'default' : 'outline'}
                      size="sm"
                      className={cn(
                        'h-8 text-xs pepy-btn-outline',
                        method === m.id && 'pepy-btn-primary',
                      )}
                      onClick={() => setMethod(m.id)}
                    >
                      <m.icon className="w-3 h-3 mr-1.5" />
                      {m.label}
                    </Button>
                  ))}
                </div>
              </div>

              {/* Run button */}
              <Button
                onClick={handleRunOptimization}
                disabled={isOptimizing || Object.keys(paramRanges).length === 0}
                className="w-full pepy-btn-primary"
                size="sm"
              >
                {isOptimizing ? (
                  <>
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                    Optimizing...
                  </>
                ) : (
                  <>
                    <Cpu className="w-4 h-4 mr-2" />
                    Run Optimization
                  </>
                )}
              </Button>
            </>
          )}
        </div>
      </section>

      {/* Overfit Score */}
      {optimizationResults.length > 0 && (
        <section className="pt-6 pb-4 border-b border-rule">
          <div className="flex items-center justify-between">
            <div className="flex flex-col gap-1.5">
              <span className="pepy-label">Overfit Score</span>
              <span className="pepy-value text-2xl">{overfitScore.toFixed(2)}</span>
            </div>
            <span className={overfitBadge.cls}>
              {overfitBadge.label}
            </span>
          </div>
        </section>
      )}

      {/* Results Table */}
      {optimizationResults.length > 0 && (
        <section className="pt-6 pb-4 border-b border-rule">
          <header className="pb-4 flex items-baseline justify-between gap-4 flex-wrap">
            <h3 className="pepy-heading-md">
              Top Parameter Sets
            </h3>
            <span className="pepy-tag">
              {optimizationResults.length} combinations
            </span>
          </header>
          <ScrollArea className="max-h-96">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pepy-label">#</TableHead>
                  <TableHead className="pepy-label">Params</TableHead>
                  <TableHead className="pepy-label text-right">Sharpe</TableHead>
                  <TableHead className="pepy-label text-right">Return</TableHead>
                  <TableHead className="pepy-label text-right">Max Drawdown</TableHead>
                  <TableHead className="pepy-label text-right">Final Equity</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {optimizationResults.slice(0, 50).map((result, idx) => (
                  <TableRow key={idx}>
                    <TableCell className="pepy-label">
                      {idx + 1}
                    </TableCell>
                    <TableCell className="pepy-value max-w-[200px] truncate">
                      {Object.entries(result.params)
                        .map(([k, v]) => `${k}=${v}`)
                        .join(', ')}
                    </TableCell>
                    <TableCell
                      className={cn(
                        'pepy-value text-right font-medium',
                        result.sharpeRatio >= 1 ? 'profit-text' : result.sharpeRatio >= 0.5 ? 'pepy-tag-orange' : 'loss-text',
                      )}
                    >
                      {formatNumber(result.sharpeRatio)}
                    </TableCell>
                    <TableCell
                      className={cn(
                        'pepy-value text-right font-medium',
                        result.totalReturn >= 0 ? 'profit-text' : 'loss-text',
                      )}
                    >
                      {formatPercent(result.totalReturn)}
                    </TableCell>
                    <TableCell className="pepy-value text-right loss-text">
                      {formatPercent(result.maxDrawdown)}
                    </TableCell>
                    <TableCell className="pepy-value text-right">
                      {formatNumber(result.finalEquity, 0)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ScrollArea>
        </section>
      )}

      {/* Heatmap Visualization */}
      {heatmapData.length > 0 && (
        <section className="pt-6 pb-4 border-b border-rule">
          <header className="pb-4">
            <h3 className="pepy-heading-md">
              2D Heatmap
            </h3>
          </header>
          <ResponsiveContainer width="100%" height={300}>
            <ScatterChart>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--rule)" opacity={0.3} />
              <XAxis
                dataKey="x"
                name={optimizationGridResult?.paramNameX || 'Param X'}
                tick={{ fontSize: 10, fill: 'var(--muted)' }}
              />
              <YAxis
                dataKey="y"
                name={optimizationGridResult?.paramNameY || 'Param Y'}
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
                formatter={(value: number, name: string) => [
                  name === 'sharpe' ? formatNumber(value) : formatPercent(value),
                  name === 'sharpe' ? 'Sharpe' : 'Return',
                ]}
              />
              <Scatter data={heatmapData}>
                {heatmapData.map((entry, index) => (
                  <Cell
                    key={index}
                    fill={
                      entry.sharpe >= 1
                        ? 'var(--profit)'
                        : entry.sharpe >= 0.5
                        ? '#f97316'
                        : entry.sharpe >= 0
                        ? 'var(--stem)'
                        : 'var(--loss)'
                    }
                    opacity={0.7}
                  />
                ))}
              </Scatter>
            </ScatterChart>
          </ResponsiveContainer>
        </section>
      )}
    </div>
  );
}
