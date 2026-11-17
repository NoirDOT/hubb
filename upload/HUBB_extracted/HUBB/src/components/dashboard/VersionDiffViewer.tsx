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
  ArrowRight,
  ArrowLeftRight,
  TrendingUp,
  TrendingDown,
  Minus,
  Save,
  GitBranch,
  Clock,
} from 'lucide-react';
import { formatNumber, formatPercent, cn } from '@/lib/utils';
import { useState } from 'react';

export function VersionDiffViewer() {
  const { strategyVersions, addStrategyVersion, selectedStrategyId, strategyParams, backtestResult } = useAppStore();
  const [leftVersionId, setLeftVersionId] = useState<string>('');
  const [rightVersionId, setRightVersionId] = useState<string>('');

  const leftVersion = strategyVersions.find((v) => v.id === leftVersionId);
  const rightVersion = strategyVersions.find((v) => v.id === rightVersionId);

  // Collect all param keys from both versions
  const allParams = new Set<string>();
  if (leftVersion) Object.keys(leftVersion.params ?? {}).forEach(allParams.add, allParams);
  if (rightVersion) Object.keys(rightVersion.params ?? {}).forEach(allParams.add, allParams);

  const paramDiffs = Array.from(allParams).map((key) => {
    const leftVal = leftVersion?.params?.[key];
    const rightVal = rightVersion?.params?.[key];
    const changed = leftVal !== rightVal;
    return { key, leftVal, rightVal, changed };
  });

  const metricDiffs = (() => {
    if (!leftVersion?.metrics || !rightVersion?.metrics) return null;
    return {
      sharpeRatio: {
        left: leftVersion.metrics.sharpeRatio,
        right: rightVersion.metrics.sharpeRatio,
        delta: rightVersion.metrics.sharpeRatio - leftVersion.metrics.sharpeRatio,
      },
      totalReturn: {
        left: leftVersion.metrics.totalReturn,
        right: rightVersion.metrics.totalReturn,
        delta: rightVersion.metrics.totalReturn - leftVersion.metrics.totalReturn,
      },
      maxDrawdown: {
        left: leftVersion.metrics.maxDrawdown,
        right: rightVersion.metrics.maxDrawdown,
        delta: rightVersion.metrics.maxDrawdown - leftVersion.metrics.maxDrawdown,
      },
    };
  })();

  const DeltaIcon = ({ delta }: { delta: number }) => {
    if (delta > 0) return <TrendingUp className="w-3 h-3 profit-text" />;
    if (delta < 0) return <TrendingDown className="w-3 h-3 loss-text" />;
    return <Minus className="w-3 h-3 muted-text" />;
  };

  return (
    <div className="space-y-0">
      {/* Version Selectors */}
      <section className="pt-6 pb-4 border-b border-rule">
        <header className="pb-4 flex items-baseline justify-between gap-4 flex-wrap">
          <h3 className="pepy-heading-md flex items-center gap-2">
            <ArrowLeftRight className="w-4 h-4" />
            Version Comparison
          </h3>
        </header>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label className="pepy-label">Previous</Label>
              <Select value={leftVersionId} onValueChange={setLeftVersionId}>
                <SelectTrigger className="w-full h-8 text-xs">
                  <SelectValue placeholder="Select version..." />
                </SelectTrigger>
                <SelectContent>
                  {strategyVersions.map((v) => (
                    <SelectItem key={v.id} value={v.id}>
                      <span className="font-serif text-xs">{v.label}</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="pepy-label">Current</Label>
              <Select value={rightVersionId} onValueChange={setRightVersionId}>
                <SelectTrigger className="w-full h-8 text-xs">
                  <SelectValue placeholder="Select version..." />
                </SelectTrigger>
                <SelectContent>
                  {strategyVersions.map((v) => (
                    <SelectItem key={v.id} value={v.id}>
                      <span className="font-serif text-xs">{v.label}</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {strategyVersions.length < 2 && (
            <div className="space-y-3">
              <p className="pepy-label text-center">
                {strategyVersions.length === 0
                  ? 'No versions saved yet. Save your current strategy configuration to start tracking changes.'
                  : 'Save at least 2 strategy versions to compare'}
              </p>
              <div className="flex justify-center">
                <Button
                  onClick={() => {
                    if (!selectedStrategyId) return;
                    addStrategyVersion({
                      id: `v-${Date.now()}`,
                      strategyId: selectedStrategyId,
                      version: strategyVersions.length + 1,
                      label: `v${strategyVersions.length + 1}`,
                      paramsJson: JSON.stringify(strategyParams),
                      params: { ...strategyParams },
                      changelog: `Saved from Versions panel`,
                      sharpe: backtestResult?.metrics?.sharpeRatio ?? 0,
                      totalReturn: backtestResult?.metrics?.totalReturn ?? 0,
                      maxDrawdown: backtestResult?.metrics?.maxDrawdown ?? 0,
                      metrics: backtestResult?.metrics,
                      parentId: strategyVersions.length > 0 ? strategyVersions[strategyVersions.length - 1].id : null,
                      createdAt: new Date().toISOString(),
                    } as any);
                  }}
                  disabled={!selectedStrategyId}
                  className="pepy-btn-primary"
                  size="sm"
                >
                  <Save className="w-4 h-4 mr-2" />
                  Save Current Config as Version
                </Button>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Version History List */}
      {strategyVersions.length > 0 && (
        <section className="pt-6 pb-4 border-b border-rule">
          <header className="pb-4 flex items-baseline justify-between gap-4 flex-wrap">
            <h3 className="pepy-heading-md flex items-center gap-2">
              <GitBranch className="w-4 h-4" />
              Version History
            </h3>
            <Button
              onClick={() => {
                if (!selectedStrategyId) return;
                addStrategyVersion({
                  id: `v-${Date.now()}`,
                  strategyId: selectedStrategyId,
                  version: strategyVersions.length + 1,
                  label: `v${strategyVersions.length + 1}`,
                  paramsJson: JSON.stringify(strategyParams),
                  params: { ...strategyParams },
                  changelog: `Saved from Versions panel`,
                  sharpe: backtestResult?.metrics?.sharpeRatio ?? 0,
                  totalReturn: backtestResult?.metrics?.totalReturn ?? 0,
                  maxDrawdown: backtestResult?.metrics?.maxDrawdown ?? 0,
                  metrics: backtestResult?.metrics,
                  parentId: strategyVersions.length > 0 ? strategyVersions[strategyVersions.length - 1].id : null,
                  createdAt: new Date().toISOString(),
                } as any);
              }}
              disabled={!selectedStrategyId}
              className="pepy-btn-outline"
              size="sm"
            >
              <Save className="w-3.5 h-3.5 mr-1.5" />
              Save Current
            </Button>
          </header>
          <div className="space-y-2 max-h-96 overflow-y-auto">
            {strategyVersions.slice().reverse().map((v) => (
              <div key={v.id} className="flex items-center justify-between border border-rule p-3 rounded-md">
                <div className="flex items-center gap-3">
                  <span className="pepy-tag-green font-serif text-xs">{v.label || `v${v.version}`}</span>
                  <div>
                    <p className="text-xs font-serif text-muted-foreground flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      {new Date(v.createdAt).toLocaleString()}
                    </p>
                    <p className="text-[10px] text-muted-foreground">{v.changelog}</p>
                  </div>
                </div>
                <div className="flex items-center gap-3 text-xs font-serif">
                  {v.sharpe !== undefined && (
                    <span className={cn(v.sharpe >= 1 ? 'profit-text' : 'text-muted-foreground')}>
                      Sharpe: {formatNumber(v.sharpe)}
                    </span>
                  )}
                  {v.totalReturn !== undefined && (
                    <span className={v.totalReturn >= 0 ? 'profit-text' : 'loss-text'}>
                      {formatPercent(v.totalReturn)}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Metrics Delta */}
      {metricDiffs && (
        <section className="pt-6 pb-4 border-b border-rule">
          <header className="pb-4">
            <h3 className="pepy-heading-md">
              Backtest Delta
            </h3>
          </header>
          <div className="grid grid-cols-3 gap-4">
            {Object.entries(metricDiffs).map(([key, diff]) => {
              const label = key === 'sharpeRatio'
                ? 'Sharpe'
                : key === 'totalReturn'
                ? 'Return'
                : 'Max Drawdown';
              const isPositiveGood = key !== 'maxDrawdown';
              const isPositiveDelta = diff.delta > 0;
              const isGood = isPositiveGood ? isPositiveDelta : !isPositiveDelta;

              return (
                <div key={key} className="flex flex-col gap-1.5 items-center">
                  <span className="pepy-label">
                    {label}
                  </span>
                  <div className="flex items-center gap-1">
                    <DeltaIcon delta={diff.delta} />
                    <span
                      className={cn(
                        'pepy-value text-sm',
                        isGood ? 'profit-text' : 'loss-text',
                      )}
                    >
                      {key === 'sharpeRatio'
                        ? formatNumber(diff.delta)
                        : formatPercent(diff.delta)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1 pepy-label">
                    <span className="font-serif">
                      {key === 'sharpeRatio' ? formatNumber(diff.left) : formatPercent(diff.left)}
                    </span>
                    <ArrowRight className="w-3 h-3" />
                    <span className="font-serif">
                      {key === 'sharpeRatio' ? formatNumber(diff.right) : formatPercent(diff.right)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Parameter Diff */}
      {leftVersion && rightVersion && (
        <section className="pt-6 pb-4 border-b border-rule">
          <header className="pb-4">
            <h3 className="pepy-heading-md">
              Parameter Changes
            </h3>
          </header>
          <div className="space-y-1">
            {paramDiffs.map((diff) => (
              <div
                key={diff.key}
                className={cn(
                  'grid grid-cols-[1fr_auto_1fr] gap-2 items-center py-2 px-3',
                  diff.changed ? 'bg-[#f97316]/10' : '',
                )}
              >
                {/* Left value */}
                <div className="text-right">
                  <span
                    className={cn(
                      'pepy-value',
                      diff.changed && diff.leftVal !== undefined
                        ? 'loss-text line-through decoration-loss/50'
                        : '',
                    )}
                  >
                    {diff.leftVal !== undefined ? String(diff.leftVal) : '—'}
                  </span>
                </div>

                {/* Param name */}
                <div className="flex items-center gap-1">
                  <ArrowRight className="w-3 h-3 muted-text" />
                  <span className="pepy-label">
                    {diff.key}
                  </span>
                </div>

                {/* Right value */}
                <div className="text-left">
                  <span
                    className={cn(
                      'pepy-value',
                      diff.changed ? 'profit-text font-medium' : '',
                    )}
                  >
                    {diff.rightVal !== undefined ? String(diff.rightVal) : '—'}
                  </span>
                </div>
              </div>
            ))}
          </div>

          {paramDiffs.every((d) => !d.changed) && (
            <p className="pepy-body-serif muted-text text-center py-4">
              No differences between versions
            </p>
          )}

          <div className="flex items-center gap-4 mt-3 pt-3 border-t border-rule">
            <div className="flex items-center gap-1.5">
              <div className="w-3 h-3 bg-[#f97316]/20 border border-[#f97316]/40" />
              <span className="pepy-label">Changed</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="pepy-value loss-text line-through">old</span>
              <span className="pepy-label">→</span>
              <span className="pepy-value profit-text">new</span>
            </div>
          </div>
        </section>
      )}

      {/* Empty state */}
      {(!leftVersion || !rightVersion) && strategyVersions.length >= 2 && (
        <section className="pt-6 pb-4 border-b border-rule">
          <p className="pepy-body-serif muted-text text-center">
            Select two versions above to compare their parameters and metrics.
          </p>
        </section>
      )}
    </div>
  );
}
