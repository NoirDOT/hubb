'use client';

import { useAppStore } from '@/lib/store';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import {
  Loader2,
  Shield,
  ShieldCheck,
  ShieldAlert,
  ShieldX,
  BarChart3,
  Split,
  TrendingUp,
  Dices,
  DollarSign,
  Settings2,
  Activity,
  Building2,
  Play,
} from 'lucide-react';
import { formatNumber, cn } from '@/lib/utils';

const STAGE_ICONS: Record<string, React.ElementType> = {
  in_sample: BarChart3,
  out_of_sample: Split,
  significance: TrendingUp,
  monte_carlo: Dices,
  deflated_sharpe: Shield,
  cost_sensitivity: DollarSign,
  parameter_robustness: Settings2,
  regime: Activity,
  prop_firm: Building2,
};

const STAGE_TITLES: Record<string, string> = {
  in_sample: 'In-Sample Performance',
  out_of_sample: 'Out-of-Sample Decay',
  significance: 'Statistical Significance',
  monte_carlo: 'Monte Carlo Resilience',
  deflated_sharpe: 'Deflated Sharpe Ratio',
  cost_sensitivity: 'Cost Sensitivity',
  parameter_robustness: 'Parameter Perturbation',
  regime: 'Regime Consistency',
  prop_firm: 'Prop Firm Suitability',
};

const STAGE_GATES: Record<string, string> = {
  in_sample: 'Sharpe > 0.5 and total return > 0',
  out_of_sample: 'OOS/IS Sharpe ratio > 0.5',
  significance: 't-statistic > 2.0',
  monte_carlo: 'P5 final equity > starting capital',
  deflated_sharpe: 'Deflated Sharpe probability > 0.90',
  cost_sensitivity: 'Total return > 0 at 3× costs',
  parameter_robustness: 'Median neighbor/peak Sharpe > 0.6',
  regime: 'Positive in ≥ 2 of 3 regimes',
  prop_firm: 'Passes firm-specific constraints',
};

const DEFAULT_STAGE_ORDER = [
  'in_sample', 'out_of_sample', 'significance', 'monte_carlo',
  'deflated_sharpe', 'cost_sensitivity', 'parameter_robustness', 'regime', 'prop_firm',
];

export function ValidationPanel() {
  const { validationResult, isValidating, backtestResult } = useAppStore();

  const handleRunValidation = async () => {
    if (!backtestResult) return;
    const { setIsValidating, setValidationResult, setError } = useAppStore.getState();
    setIsValidating(true);
    setError(null);

    try {
      const config = useAppStore.getState();
      const res = await fetch('/api/backtest/validate', {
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
        }),
      });

      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error(data.error || `Validation failed (HTTP ${res.status})`);
      }
      setValidationResult(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Validation failed';
      setError(`Validation: ${msg}`);
    } finally {
      setIsValidating(false);
    }
  };

  const stages = validationResult?.stages || [];
  const edgeScore = validationResult?.edgeScore ?? 0;

  // Build a map of stage results
  const stageMap = new Map(stages.map((s) => [s.id ?? s.stage, s]));

  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'pass':
        return <ShieldCheck className="w-5 h-5 profit-text" />;
      case 'warn':
        return <ShieldAlert className="w-5 h-5 text-[#f97316]" />;
      case 'fail':
        return <ShieldX className="w-5 h-5 loss-text" />;
      default:
        return <Shield className="w-5 h-5 muted-text" />;
    }
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'pass':
        return <span className="pepy-tag-green">PASS</span>;
      case 'warn':
        return <span className="pepy-tag-orange">WARN</span>;
      case 'fail':
        return <span className="pepy-tag-red">FAIL</span>;
      default:
        return null;
    }
  };

  return (
    <div className="space-y-0">
      {/* Edge Score + Run Button */}
      <section className="pt-6 pb-4 border-b border-rule">
        <div className="flex items-center justify-between mb-4">
          <div className="flex flex-col gap-1.5">
            <span className="pepy-label">
              Overall Edge Score
            </span>
            <span
              className={cn(
                'pepy-value text-3xl',
                edgeScore >= 60
                  ? 'profit-text'
                  : edgeScore >= 30
                  ? 'text-[#f97316]'
                  : 'loss-text'
              )}
            >
              {validationResult ? formatNumber(edgeScore, 1) : '—'}
            </span>
          </div>
          {validationResult && (
            <span
              className={cn(
                validationResult.passed !== false && edgeScore >= 60
                  ? 'pepy-tag-green'
                  : 'pepy-tag-red'
              )}
            >
              {validationResult.passed !== false && edgeScore >= 60 ? 'EDGE VERIFIED' : 'EDGE NOT VERIFIED'}
            </span>
          )}
        </div>

        {validationResult && (
          <Progress
            value={edgeScore}
            className="h-2 mb-4"
          />
        )}

        <Button
          onClick={handleRunValidation}
          disabled={isValidating || !backtestResult}
          className="w-full pepy-btn-primary"
          size="sm"
        >
          {isValidating ? (
            <>
              <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              Running Validation...
            </>
          ) : (
            <>
              <Play className="w-4 h-4 mr-2" />
              Run Validation
            </>
          )}
        </Button>
        {!backtestResult && (
          <p className="pepy-label text-center mt-2">
            Run a backtest first
          </p>
        )}
      </section>

      {/* Stage Cards */}
      <div className="space-y-0">
        {DEFAULT_STAGE_ORDER.map((stageId, idx) => {
          const stageResult = stageMap.get(stageId);
          const Icon = STAGE_ICONS[stageId] || Shield;
          const title = STAGE_TITLES[stageId] || stageId;
          const gate = STAGE_GATES[stageId] || '';
          const status = stageResult?.status || 'pending';
          const score = stageResult?.score ?? 0;
          const detail = stageResult?.detail || stageResult?.summary || '';

          return (
            <section
              key={stageId}
              className={cn(
                'pt-4 pb-3 border-b border-rule transition-colors',
                status === 'pass' && 'border-l-2 border-l-profit',
                status === 'fail' && 'border-l-2 border-l-loss',
                status === 'warn' && 'border-l-2 border-l-[#f97316]',
              )}
            >
              <div className="flex items-start gap-3">
                {/* Stage number + icon */}
                <div className="flex flex-col items-center gap-1 pt-0.5">
                  <span className="pepy-label">
                    {idx + 1}
                  </span>
                  <Icon
                    className={cn(
                      'w-5 h-5',
                      status === 'pass' && 'profit-text',
                      status === 'fail' && 'loss-text',
                      status === 'warn' && 'text-[#f97316]',
                      status === 'pending' && 'muted-text',
                    )}
                  />
                </div>

                {/* Content */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <h4 className="pepy-heading-md truncate">
                      {title}
                    </h4>
                    <div className="flex items-center gap-2 shrink-0">
                      {status !== 'pending' && (
                        <span className="pepy-value text-sm">
                          {formatNumber(score, 1)}
                        </span>
                      )}
                      {getStatusIcon(status)}
                      {getStatusBadge(status)}
                    </div>
                  </div>

                  <p className="pepy-label mb-2">
                    Gate: {gate}
                  </p>

                  {status !== 'pending' && (
                    <Progress
                      value={score}
                      className={cn(
                        'h-1.5 mb-2',
                      )}
                    />
                  )}

                  {detail && (
                    <p className="pepy-body-serif muted-text leading-relaxed">
                      {detail}
                    </p>
                  )}
                </div>
              </div>
            </section>
          );
        })}
      </div>

      {/* Summary */}
      {validationResult?.summary && (
        <section className="pt-6 pb-4 border-b border-rule">
          <p className="pepy-body-serif muted-text leading-relaxed">
            {validationResult.summary}
          </p>
        </section>
      )}
    </div>
  );
}
