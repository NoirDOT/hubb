'use client';

import { useAppStore } from '@/lib/store';
import { Button } from '@/components/ui/button';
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
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RTooltip,
  ResponsiveContainer,
  ReferenceArea,
} from 'recharts';
import {
  Loader2,
  Activity,
  Sun,
  Cloud,
  CloudRain,
  Play,
  Brain,
} from 'lucide-react';
import { formatNumber, formatPercent, cn } from '@/lib/utils';
import { useToast } from '@/hooks/use-toast';
import { useMemo, useState } from 'react';

const REGIME_COLORS = {
  bull: { tag: 'pepy-tag-green', text: 'profit-text', fill: 'rgba(16, 185, 129, 0.15)', stroke: 'var(--profit)' },
  sideways: { tag: 'pepy-tag-orange', text: 'text-[#f97316]', fill: 'rgba(249, 115, 22, 0.15)', stroke: '#f97316' },
  bear: { tag: 'pepy-tag-red', text: 'loss-text', fill: 'rgba(248, 81, 73, 0.15)', stroke: 'var(--loss)' },
};

const REGIME_ICONS = {
  bull: Sun,
  sideways: Cloud,
  bear: CloudRain,
};

export function RegimePanel() {
  const { regimePeriods, isDetectingRegime, backtestResult } = useAppStore();
  const { toast } = useToast();
  const [detectionMethod, setDetectionMethod] = useState<'heuristic' | 'hmm'>('heuristic');

  const handleDetectRegimes = async () => {
    if (!backtestResult) return;
    const { setIsDetectingRegime, setRegimePeriods } = useAppStore.getState();
    setIsDetectingRegime(true);

    try {
      const config = useAppStore.getState();
      const res = await fetch('/api/backtest/regime', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          strategyId: config.selectedStrategyId,
          symbol: config.selectedSymbol,
          startDate: config.startDate,
          endDate: config.endDate,
          strategyParams: config.strategyParams,
          timeframe: config.selectedTimeframe,
          method: detectionMethod,
        }),
      });
      const data = await res.json();
      if (data.error) throw new Error(data.error);
      const periods: any[] = Array.isArray(data) ? data : (Array.isArray(data.periods) ? data.periods : []);
      setRegimePeriods(periods);
      const bullCount = periods.filter((p) => p.regime === 'bull').length;
      const bearCount = periods.filter((p) => p.regime === 'bear').length;
      const sidewaysCount = periods.filter((p) => p.regime === 'sideways').length;
      toast({
        title: 'Regimes detected',
        description: `${periods.length} periods — ${bullCount} bull, ${sidewaysCount} sideways, ${bearCount} bear.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Regime detection failed';
      toast({
        title: 'Regime detection failed',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      setIsDetectingRegime(false);
    }
  };

  // Build timeline chart data from equity curve + regimes
  const timelineData = useMemo(() => {
    if (!backtestResult || regimePeriods.length === 0) return [];

    return backtestResult.equityCurve
      .filter((_, i) => i % Math.max(1, Math.floor(backtestResult.equityCurve.length / 300)) === 0)
      .map((point) => {
        // Find which regime this date falls in
        const regime = regimePeriods.find(
          (r) => point.date >= r.startDate && point.date <= r.endDate
        );
        return {
          date: point.date,
          equity: point.equity,
          regime: regime?.regime || 'sideways',
        };
      });
  }, [backtestResult, regimePeriods]);

  // Unique regime reference areas for the chart
  const regimeAreas = useMemo(() => {
    if (timelineData.length === 0) return [];
    const areas: { regime: string; startIndex: number; endIndex: number }[] = [];
    let currentRegime = timelineData[0].regime;
    let startIndex = 0;

    for (let i = 1; i < timelineData.length; i++) {
      if (timelineData[i].regime !== currentRegime) {
        areas.push({ regime: currentRegime, startIndex, endIndex: i - 1 });
        currentRegime = timelineData[i].regime;
        startIndex = i;
      }
    }
    areas.push({ regime: currentRegime, startIndex, endIndex: timelineData.length - 1 });
    return areas;
  }, [timelineData]);

  // Per-regime stats
  const regimeStats = useMemo(() => {
    const stats: Record<string, { count: number; totalReturn: number; totalSharpe: number }> = {};
    for (const period of regimePeriods) {
      if (!stats[period.regime]) {
        stats[period.regime] = { count: 0, totalReturn: 0, totalSharpe: 0 };
      }
      stats[period.regime].count++;
      stats[period.regime].totalReturn += period.returnPct ?? 0;
      stats[period.regime].totalSharpe += period.sharpe ?? 0;
    }
    return stats;
  }, [regimePeriods]);

  return (
    <div className="space-y-0">
      {/* Detect Regimes Button */}
      <section className="pt-6 pb-4 border-b border-rule space-y-3">
        {/* Method selector */}
        <div className="flex items-center gap-2">
          <button
            onClick={() => setDetectionMethod('heuristic')}
            className={`flex-1 px-3 py-1.5 text-xs font-medium border transition-colors ${
              detectionMethod === 'heuristic'
                ? 'border-stem bg-stem/10 text-stem'
                : 'border-rule bg-transparent text-muted-fg hover:border-stem/50'
            }`}
          >
            <Activity className="w-3 h-3 inline mr-1" />
            Heuristic
          </button>
          <button
            onClick={() => setDetectionMethod('hmm')}
            className={`flex-1 px-3 py-1.5 text-xs font-medium border transition-colors ${
              detectionMethod === 'hmm'
                ? 'border-stem bg-stem/10 text-stem'
                : 'border-rule bg-transparent text-muted-fg hover:border-stem/50'
            }`}
          >
            <Brain className="w-3 h-3 inline mr-1" />
            HMM
          </button>
        </div>
        {detectionMethod === 'hmm' && (
          <p className="text-[10px] text-muted-fg text-center">
            2-state Gaussian Hidden Markov Model (Baum-Welch EM + Viterbi). Detects structural breaks that heuristics miss.
          </p>
        )}
        <Button
          onClick={handleDetectRegimes}
          disabled={isDetectingRegime || !backtestResult}
          className="w-full pepy-btn-primary"
          size="sm"
        >
          {isDetectingRegime ? (
            <>
              <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              Detecting Regimes ({detectionMethod === 'hmm' ? 'HMM' : 'Heuristic'})...
            </>
          ) : (
            <>
              {detectionMethod === 'hmm' ? <Brain className="w-4 h-4 mr-2" /> : <Activity className="w-4 h-4 mr-2" />}
              Detect Regimes ({detectionMethod === 'hmm' ? 'HMM' : 'Heuristic'})
            </>
          )}
        </Button>
        {!backtestResult && (
          <p className="pepy-label text-center">
            Run a backtest first
          </p>
        )}
      </section>

      {/* Regime Timeline Chart */}
      {timelineData.length > 0 && (
        <section className="pt-6 pb-4 border-b border-rule">
          <header className="pb-4">
            <h3 className="pepy-heading-md">
              Regime Timeline
            </h3>
          </header>
          <ResponsiveContainer width="100%" height={300}>
            <AreaChart data={timelineData}>
              <defs>
                <linearGradient id="regimeEquityGradient" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="var(--profit)" stopOpacity={0.2} />
                  <stop offset="95%" stopColor="var(--profit)" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--rule)" opacity={0.3} />
              <XAxis
                dataKey="date"
                tick={{ fontSize: 10, fill: 'var(--muted)' }}
                tickFormatter={(v) => v.slice(0, 7)}
                interval="preserveStartEnd"
              />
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
              />
              {/* Regime background areas */}
              {regimeAreas.map((area, idx) => (
                <ReferenceArea
                  key={idx}
                  x1={timelineData[area.startIndex]?.date}
                  x2={timelineData[area.endIndex]?.date}
                  fill={REGIME_COLORS[area.regime as keyof typeof REGIME_COLORS]?.fill || 'transparent'}
                />
              ))}
              <Area
                type="monotone"
                dataKey="equity"
                stroke="var(--profit)"
                strokeWidth={2}
                fill="url(#regimeEquityGradient)"
              />
            </AreaChart>
          </ResponsiveContainer>
        </section>
      )}

      {/* Regime Legend */}
      {regimePeriods.length > 0 && (
        <section className="pt-4 pb-4 border-b border-rule">
          <div className="flex items-center justify-center gap-6">
            {(Object.keys(REGIME_COLORS) as Array<keyof typeof REGIME_COLORS>).map((regime) => {
              const Icon = REGIME_ICONS[regime];
              const colors = REGIME_COLORS[regime];
              return (
                <div key={regime} className="flex items-center gap-2">
                  <Icon className={cn('w-3.5 h-3.5', colors.text)} />
                  <span className={cn('pepy-label capitalize', colors.text)}>
                    {regime}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Per-Regime Performance Table */}
      {regimePeriods.length > 0 && (
        <section className="pt-6 pb-4 border-b border-rule">
          <header className="pb-4">
            <h3 className="pepy-heading-md">
              Per-Regime Performance
            </h3>
          </header>
          <ScrollArea className="max-h-96">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pepy-label">Regime</TableHead>
                  <TableHead className="pepy-label">Period</TableHead>
                  <TableHead className="pepy-label text-right">Return</TableHead>
                  <TableHead className="pepy-label text-right">Sharpe</TableHead>
                  <TableHead className="pepy-label text-right">Trades</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {regimePeriods.map((period, idx) => {
                  const colors = REGIME_COLORS[period.regime as keyof typeof REGIME_COLORS];
                  return (
                    <TableRow key={idx}>
                      <TableCell>
                        <span className={colors.tag}>
                          {period.regime.toUpperCase()}
                        </span>
                      </TableCell>
                      <TableCell className="pepy-label">
                        {period.startDate.slice(0, 10)} → {period.endDate.slice(0, 10)}
                      </TableCell>
                      <TableCell
                        className={cn(
                          'pepy-value text-right font-medium',
                          (period.returnPct ?? 0) >= 0 ? 'profit-text' : 'loss-text',
                        )}
                      >
                        {formatPercent(period.returnPct ?? 0)}
                      </TableCell>
                      <TableCell
                        className={cn(
                          'pepy-value text-right font-medium',
                          (period.sharpe ?? 0) >= 0 ? 'stem-text' : 'loss-text',
                        )}
                      >
                        {formatNumber(period.sharpe ?? 0)}
                      </TableCell>
                      <TableCell className="pepy-value text-right muted-text">
                        {period.tradeCount ?? 0}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </ScrollArea>
        </section>
      )}

      {/* Summary Stats */}
      {Object.keys(regimeStats).length > 0 && (
        <section className="pt-6 pb-4 border-b border-rule">
          <header className="pb-4">
            <h3 className="pepy-heading-md">
              Regime Summary
            </h3>
          </header>
          <div className="grid grid-cols-3 gap-4">
            {(Object.entries(regimeStats) as [string, { count: number; totalReturn: number; totalSharpe: number }][]).map(([regime, stats]) => {
              const colors = REGIME_COLORS[regime as keyof typeof REGIME_COLORS];
              const avgReturn = stats.count > 0 ? stats.totalReturn / stats.count : 0;
              const avgSharpe = stats.count > 0 ? stats.totalSharpe / stats.count : 0;

              return (
                <div key={regime} className="p-3 border border-rule">
                  <div className="text-center">
                    <span className={cn('pepy-label capitalize', colors.text)}>
                      {regime}
                    </span>
                    <div className="pepy-value text-lg mt-1">
                      {formatPercent(avgReturn)}
                    </div>
                    <span className="pepy-label">
                      Sharpe: {formatNumber(avgSharpe)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
