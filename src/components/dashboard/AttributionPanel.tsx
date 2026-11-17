'use client';

import { useAppStore } from '@/lib/store';
import { Button } from '@/components/ui/button';
import {
  Loader2,
  BarChart3,
  PieChart,
  Play,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RTooltip,
  ResponsiveContainer,
  Cell,
} from 'recharts';
import { formatNumber, formatPercent, cn } from '@/lib/utils';
import { useToast } from '@/hooks/use-toast';

const DEFAULT_FACTORS = [
  { name: 'Market Beta', contribution: 0 },
  { name: 'Momentum', contribution: 0 },
  { name: 'Mean-Reversion', contribution: 0 },
  { name: 'Size', contribution: 0 },
  { name: 'Volatility', contribution: 0 },
];

export function AttributionPanel() {
  const { performanceAttribution, isAttributing, backtestResult } = useAppStore();
  const { toast } = useToast();

  const handleRunAttribution = async () => {
    if (!backtestResult) return;
    const { setIsAttributing, setPerformanceAttribution } = useAppStore.getState();
    setIsAttributing(true);

    try {
      const config = useAppStore.getState();
      const res = await fetch('/api/backtest/attribution', {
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
          timeframe: config.selectedTimeframe,
          backtestResult,
        }),
      });
      const data = await res.json();
      if (data.error) throw new Error(data.error);
      setPerformanceAttribution(data);
      toast({
        title: 'Attribution computed',
        description: `Total return decomposed into ${data.factors?.length ?? 0} factors.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Performance attribution failed';
      toast({
        title: 'Attribution failed',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      setIsAttributing(false);
    }
  };

  const factors = performanceAttribution?.factors || DEFAULT_FACTORS;

  const chartData = factors.map((f) => ({
    name: f.name,
    contribution: f.contribution * 100, // Convert to percentage
  }));

  const totalExplained = performanceAttribution?.totalExplained ?? 0;
  const residual = performanceAttribution?.residual ?? 0;

  return (
    <div className="space-y-0">
      {/* Run Button */}
      <section className="pt-6 pb-4 border-b border-rule space-y-3">
        <Button
          onClick={handleRunAttribution}
          disabled={isAttributing || !backtestResult}
          className="w-full pepy-btn-primary"
          size="sm"
        >
          {isAttributing ? (
            <>
              <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              Computing Attribution...
            </>
          ) : (
            <>
              <BarChart3 className="w-4 h-4 mr-2" />
              Run Performance Attribution
            </>
          )}
        </Button>
        {!backtestResult && (
          <p className="pepy-label text-center">
            Run a backtest first
          </p>
        )}
      </section>

      {/* Factor Contribution Bar Chart */}
      <section className="pt-6 pb-4 border-b border-rule">
        <header className="pb-4 flex items-baseline justify-between gap-4 flex-wrap">
          <h3 className="pepy-heading-md flex items-center gap-2">
            <BarChart3 className="w-4 h-4" />
            Factor Contribution
          </h3>
        </header>
        <ResponsiveContainer width="100%" height={300}>
          <BarChart
            data={chartData}
            layout="vertical"
            margin={{ left: 20, right: 20, top: 5, bottom: 5 }}
          >
            <CartesianGrid strokeDasharray="3 3" stroke="var(--rule)" opacity={0.3} />
            <XAxis
              type="number"
              tick={{ fontSize: 10, fill: 'var(--muted)' }}
              tickFormatter={(v) => `${v.toFixed(1)}%`}
            />
            <YAxis
              dataKey="name"
              type="category"
              tick={{ fontSize: 11, fill: 'var(--ink)' }}
              width={120}
            />
            <RTooltip
              contentStyle={{
                backgroundColor: 'var(--card)',
                border: '1px solid var(--rule)',
                borderRadius: '0px',
                fontSize: '11px',
                color: 'var(--ink)',
              }}
              formatter={(value: number) => [`${value.toFixed(2)}%`, 'Contribution']}
            />
            <Bar dataKey="contribution" radius={[0, 0, 0, 0]}>
              {chartData.map((entry, index) => (
                <Cell
                  key={index}
                  fill={
                    entry.contribution >= 0
                      ? 'var(--profit)'
                      : 'var(--loss)'
                  }
                  opacity={0.8}
                />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </section>

      {/* Summary Stats */}
      <section className="pt-6 pb-4 border-b border-rule">
        <header className="pb-4 flex items-baseline justify-between gap-4 flex-wrap">
          <h3 className="pepy-heading-md flex items-center gap-2">
            <PieChart className="w-4 h-4" />
            Summary
          </h3>
        </header>
        <div className="space-y-2">
          {/* Factor breakdown list */}
          {factors.map((factor) => (
            <div
              key={factor.name}
              className="flex items-center justify-between py-1.5 border-b border-rule"
            >
              <div className="flex items-center gap-2">
                <div
                  className={cn(
                    'w-2 h-2',
                    factor.contribution >= 0 ? 'bg-profit' : 'bg-loss',
                  )}
                />
                <span className="pepy-value">{factor.name}</span>
              </div>
              <span
                className={cn(
                  'pepy-value font-medium',
                  factor.contribution >= 0 ? 'profit-text' : 'loss-text',
                )}
              >
                {factor.contribution >= 0 ? '+' : ''}
                {formatPercent(factor.contribution)}
              </span>
            </div>
          ))}

          <div className="pt-2 space-y-1">
            <div className="flex items-center justify-between">
              <span className="pepy-label">Total Explained</span>
              <span className="pepy-value font-medium stem-text">
                {formatPercent(totalExplained)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="pepy-label">Residual (Unexplained)</span>
              <span className="pepy-value font-medium muted-text">
                {formatPercent(residual)}
              </span>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
