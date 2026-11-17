'use client';

import { useAppStore } from '@/lib/store';
import { Button } from '@/components/ui/button';
import {
  Loader2,
  AlertTriangle,
  Flame,
  TrendingDown,
  Play,
  CheckCircle2,
  XCircle,
} from 'lucide-react';
import { formatNumber, formatPercent, cn } from '@/lib/utils';
import { useToast } from '@/hooks/use-toast';

interface CrisisWindow {
  id: string;
  name: string;
  dateRange: string;
  description: string;
  icon: React.ElementType;
}

const CRISIS_WINDOWS: CrisisWindow[] = [
  {
    id: 'gfc',
    name: '2008 GFC',
    dateRange: '2008-09-01 → 2009-03-31',
    description: 'Global Financial Crisis — Lehman collapse, credit freeze, massive equity drawdown.',
    icon: AlertTriangle,
  },
  {
    id: 'covid',
    name: '2020 COVID Crash',
    dateRange: '2020-02-19 → 2020-04-30',
    description: 'COVID-19 pandemic crash — fastest 30% decline in S&P 500 history.',
    icon: Flame,
  },
  {
    id: 'bear2022',
    name: '2022 Bear Market',
    dateRange: '2022-01-03 → 2022-10-12',
    description: 'Fed rate hike cycle — inflation-driven bear market across equities and bonds.',
    icon: TrendingDown,
  },
  {
    id: 'luna',
    name: 'LUNA/UST Collapse',
    dateRange: '2022-05-01 → 2022-05-31',
    description: 'Algorithmic stablecoin death spiral — $40B wiped in days, crypto contagion.',
    icon: AlertTriangle,
  },
  {
    id: 'banking',
    name: 'Banking Crisis',
    dateRange: '2023-03-01 → 2023-05-31',
    description: 'SVB, Signature Bank failures — regional banking stress, deposit flight.',
    icon: Flame,
  },
  {
    id: 'yen',
    name: 'Yen Carry Unwind',
    dateRange: '2024-07-01 → 2024-08-31',
    description: 'BoJ rate hike triggers carry trade unwind — global risk-off, JPY surge.',
    icon: TrendingDown,
  },
];

export function StressTestPanel() {
  const { stressTestResults, isStressTesting, backtestResult } = useAppStore();
  const { toast } = useToast();

  const handleRunStressTest = async () => {
    if (!backtestResult) return;
    const { setIsStressTesting, setStressTestResults } = useAppStore.getState();
    setIsStressTesting(true);

    try {
      const config = useAppStore.getState();
      const res = await fetch('/api/backtest/stress', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          strategyId: config.selectedStrategyId,
          symbol: config.selectedSymbol,
          strategyParams: config.strategyParams,
          initialCapital: config.initialCapital,
          commissionPerTrade: config.commissionPerTrade,
          slippagePct: config.slippagePct,
          positionSizePct: config.positionSizePct,
          timeframe: config.selectedTimeframe,
          startDate: config.startDate,
          endDate: config.endDate,
        }),
      });
      const data = await res.json();
      if (data.error) throw new Error(data.error);
      const results: any[] = Array.isArray(data) ? data : (Array.isArray(data.results) ? data.results : []);
      setStressTestResults(results);
      const passCount = results.filter((r: any) => r.passed ?? r.status === 'pass').length;
      const worstDd = results.length > 0 ? Math.max(...results.map((r: any) => r.maxDrawdown ?? 0)) : 0;
      toast({
        title: 'Stress test complete',
        description: `${passCount}/${results.length} windows passed — worst drawdown ${formatPercent(worstDd)}.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Stress test failed';
      toast({
        title: 'Stress test failed',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      setIsStressTesting(false);
    }
  };

  // Build results map
  const resultsMap = new Map(stressTestResults.map((r) => [r.name, r]));

  // Worst case summary
  const worstReturn = stressTestResults.length > 0
    ? Math.min(...stressTestResults.map((r) => r.totalReturn))
    : 0;
  const worstDD = stressTestResults.length > 0
    ? Math.max(...stressTestResults.map((r) => r.maxDrawdown))
    : 0;
  const passCount = stressTestResults.filter((r) => r.passed).length;

  return (
    <div className="space-y-0">
      {/* Run Button */}
      <section className="pt-6 pb-4 border-b border-rule space-y-3">
        <Button
          onClick={handleRunStressTest}
          disabled={isStressTesting || !backtestResult}
          className="w-full pepy-btn-primary"
          size="sm"
        >
          {isStressTesting ? (
            <>
              <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              Stress Testing...
            </>
          ) : (
            <>
              <Play className="w-4 h-4 mr-2" />
              Run Stress Test
            </>
          )}
        </Button>
        {!backtestResult && (
          <p className="pepy-label text-center">
            Run a backtest first
          </p>
        )}
      </section>

      {/* Worst-Case Summary */}
      {stressTestResults.length > 0 && (
        <section className="pt-6 pb-4 border-b border-rule">
          <header className="pb-4">
            <h3 className="pepy-heading-md">
              Worst-Case Summary
            </h3>
          </header>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-10 gap-y-5">
            <div className="flex flex-col gap-1.5">
              <span className="pepy-label">Worst Return</span>
              <span
                className={cn(
                  'pepy-value text-lg',
                  worstReturn >= 0 ? 'profit-text' : 'loss-text',
                )}
              >
                {formatPercent(worstReturn)}
              </span>
            </div>
            <div className="flex flex-col gap-1.5">
              <span className="pepy-label">Worst Drawdown</span>
              <span className="pepy-value text-lg loss-text">
                {formatPercent(worstDD)}
              </span>
            </div>
            <div className="flex flex-col gap-1.5">
              <span className="pepy-label">Pass Rate</span>
              <span
                className={cn(
                  'pepy-value text-lg',
                  passCount === stressTestResults.length
                    ? 'profit-text'
                    : passCount > 0
                    ? 'text-[#f97316]'
                    : 'loss-text',
                )}
              >
                {passCount}/{stressTestResults.length}
              </span>
            </div>
          </div>
        </section>
      )}

      {/* Crisis Window Cards */}
      <div className="space-y-0">
        {CRISIS_WINDOWS.map((window) => {
          const result = resultsMap.get(window.name);
          const Icon = window.icon;

          return (
            <section
              key={window.id}
              className={cn(
                'pt-4 pb-3 border-b border-rule transition-colors',
                result && result.passed && 'border-l-2 border-l-profit',
                result && !result.passed && 'border-l-2 border-l-loss',
              )}
            >
              <div className="flex items-start gap-3">
                <div>
                  <Icon
                    className={cn(
                      'w-5 h-5',
                      result
                        ? result.passed
                          ? 'profit-text'
                          : 'loss-text'
                        : 'muted-text',
                    )}
                  />
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <h4 className="pepy-heading-md">
                      {window.name}
                    </h4>
                    {result ? (
                      result.passed ? (
                        <span className="pepy-tag-green">
                          <CheckCircle2 className="w-3 h-3 mr-1 inline" />
                          PASS
                        </span>
                      ) : (
                        <span className="pepy-tag-red">
                          <XCircle className="w-3 h-3 mr-1 inline" />
                          FAIL
                        </span>
                      )
                    ) : (
                      <span className="pepy-tag">
                        NOT TESTED
                      </span>
                    )}
                  </div>

                  <p className="pepy-label mb-1">
                    {window.dateRange}
                  </p>
                  <p className="pepy-body-serif muted-text leading-relaxed mb-2">
                    {window.description}
                  </p>

                  {result && (
                    <div className="grid grid-cols-3 gap-3">
                      <div className="flex flex-col gap-1.5">
                        <span className="pepy-label">Return</span>
                        <span
                          className={cn(
                            'pepy-value text-sm',
                            result.totalReturn >= 0 ? 'profit-text' : 'loss-text',
                          )}
                        >
                          {formatPercent(result.totalReturn)}
                        </span>
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <span className="pepy-label">Max Drawdown</span>
                        <span className="pepy-value text-sm loss-text">
                          {formatPercent(result.maxDrawdown)}
                        </span>
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <span className="pepy-label">Sharpe</span>
                        <span
                          className={cn(
                            'pepy-value text-sm',
                            result.sharpeRatio >= 0 ? 'stem-text' : 'loss-text',
                          )}
                        >
                          {formatNumber(result.sharpeRatio)}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
