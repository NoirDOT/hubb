'use client';

import { useAppStore } from '@/lib/store';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import {
  Shield,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
  Save,
  AlertTriangle,
  Ban,
  CheckCircle2,
  XCircle,
} from 'lucide-react';
import { formatPercent, formatNumber, cn } from '@/lib/utils';
import { useState } from 'react';

export function RiskEnginePanel() {
  const {
    riskRules,
    riskCheckResult,
    killSwitchActive,
    backtestResult,
  } = useAppStore();

  const [localRules, setLocalRules] = useState(riskRules[0] ?? {
    id: 'default',
    name: 'Default Rules',
    maxPositionPct: 25,
    maxLeverage: 1,
    dailyLossLimit: 0.05,
    maxDrawdownPct: 0.10,
    maxOpenPositions: 5,
    maxCorrelation: 0.7,
    isActive: true,
  });
  const [showHaltDialog, setShowHaltDialog] = useState(false);

  const handleSaveRules = () => {
    useAppStore.getState().setRiskRules([localRules]);
  };

  const handleRiskCheck = async () => {
    const state = useAppStore.getState();
    const { setError, setRiskCheckResult } = state;
    setError(null);

    if (!state.backtestResult) {
      setError('Risk: Run a backtest first to enable pre-trade risk checks.');
      return;
    }

    const br = state.backtestResult;
    const portfolio = br.initialCapital ?? state.initialCapital ?? 100000;

    // Use the most recent trade from the backtest as the "would this trade
    // be allowed under the current rules?" scenario. If the backtest has no
    // trades, synthesize a hypothetical 10% long position at the latest close.
    let direction: 'long' | 'short' = 'long';
    let quantity = 0;
    let price = 0;

    if (br.trades.length > 0) {
      const lastTrade = br.trades[br.trades.length - 1];
      direction = lastTrade.direction;
      quantity = lastTrade.quantity;
      price = lastTrade.entryPrice;
    } else if (br.equityCurve.length > 0) {
      const lastEquity = br.equityCurve[br.equityCurve.length - 1]?.equity ?? portfolio;
      price = 100; // placeholder notional price
      quantity = (lastEquity * 0.10) / price;
    }

    if (quantity <= 0 || price <= 0) {
      setError('Risk: Backtest has no usable trade data for a risk check.');
      return;
    }

    try {
      const res = await fetch('/api/backtest/risk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          direction,
          quantity,
          price,
          portfolioValue: portfolio,
          existingPositions: [],
          rules: [localRules],
        }),
      });

      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error(data.error || `Risk check failed (HTTP ${res.status})`);
      }
      setRiskCheckResult({
        ...data,
        checkedAt: new Date().toISOString(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Risk check failed';
      setError(`Risk: ${msg}`);
    }
  };

  const handleHalt = () => {
    useAppStore.getState().setKillSwitchActive(true);
    setShowHaltDialog(false);
  };

  const handleResume = () => {
    useAppStore.getState().setKillSwitchActive(false);
  };

  const ruleFields = [
    { key: 'maxPositionPct', label: 'Max Position Size %', suffix: '%', scale: 1 },
    { key: 'maxLeverage', label: 'Max Leverage', suffix: '×', scale: 1 },
    { key: 'dailyLossLimit', label: 'Daily Loss Limit', suffix: '%', scale: 100 },
    { key: 'maxDrawdownPct', label: 'Max Drawdown', suffix: '%', scale: 100 },
    { key: 'maxOpenPositions', label: 'Max Open Positions', suffix: '', scale: 1 },
    { key: 'maxCorrelation', label: 'Max Correlation', suffix: '', scale: 1 },
  ] as const;

  return (
    <div className="space-y-0">
      {/* Kill Switch Status */}
      <section
        className={cn(
          'pt-6 pb-4 border-b border-rule',
          killSwitchActive ? 'border-l-2 border-l-loss' : 'border-l-2 border-l-profit',
        )}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            {killSwitchActive ? (
              <ShieldX className="w-8 h-8 loss-text" />
            ) : (
              <ShieldCheck className="w-8 h-8 profit-text" />
            )}
            <div>
              <h3 className="pepy-heading-md">
                System Status
              </h3>
              <div className="flex items-center gap-2">
                <span
                  className={cn(
                    killSwitchActive ? 'pepy-tag-red' : 'pepy-tag-green',
                  )}
                >
                  {killSwitchActive ? 'HALTED' : 'OPERATIONAL'}
                </span>
              </div>
            </div>
          </div>

          {killSwitchActive ? (
            <Button
              onClick={handleResume}
              variant="outline"
              size="sm"
              className="pepy-btn-outline profit-text"
            >
              <ShieldCheck className="w-4 h-4 mr-1.5" />
              Resume
            </Button>
          ) : (
            <AlertDialog open={showHaltDialog} onOpenChange={setShowHaltDialog}>
              <AlertDialogTrigger asChild>
                <Button
                  variant="destructive"
                  size="sm"
                  className="pepy-btn-primary loss-text"
                >
                  <Ban className="w-4 h-4 mr-1.5" />
                  HALT ALL DEPLOYMENTS
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle className="flex items-center gap-2">
                    <AlertTriangle className="w-5 h-5 loss-text" />
                    Confirm Kill Switch
                  </AlertDialogTitle>
                  <AlertDialogDescription>
                    This will immediately halt all trading deployments. No new trades will be executed.
                    This action requires manual resumption. Are you absolutely sure?
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction
                    onClick={handleHalt}
                    className="pepy-btn-primary loss-text"
                  >
                    Yes, Halt Everything
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
        </div>
      </section>

      {/* Risk Rules Form */}
      <section className="pt-6 pb-4 border-b border-rule">
        <header className="pb-4 flex items-baseline justify-between gap-4 flex-wrap">
          <h3 className="pepy-heading-md flex items-center gap-2">
            <Shield className="w-4 h-4" />
            Risk Rules
          </h3>
        </header>
        <div className="space-y-3">
          {ruleFields.map((field) => (
            <div key={field.key} className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label className="text-xs font-medium">{field.label}</Label>
                <span className="pepy-value profit-text">
                  {field.key === 'dailyLossLimit' || field.key === 'maxDrawdownPct'
                    ? `${(localRules[field.key] * 100).toFixed(0)}${field.suffix}`
                    : field.key === 'maxPositionPct'
                    ? `${localRules[field.key]}${field.suffix}`
                    : field.key === 'maxCorrelation'
                    ? localRules[field.key].toFixed(2)
                    : `${localRules[field.key]}${field.suffix}`}
                </span>
              </div>
              <Input
                type="number"
                step={field.key === 'maxCorrelation' ? 0.05 : field.key === 'maxLeverage' || field.key === 'maxOpenPositions' ? 1 : 0.01}
                value={
                  field.key === 'dailyLossLimit' || field.key === 'maxDrawdownPct'
                    ? (localRules[field.key] * field.scale)
                    : localRules[field.key]
                }
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setLocalRules((prev) => ({
                    ...prev,
                    [field.key]:
                      field.key === 'dailyLossLimit' || field.key === 'maxDrawdownPct'
                        ? val / field.scale
                        : val,
                  }));
                }}
                className="h-8 text-xs font-serif"
              />
            </div>
          ))}

          <Button
            onClick={handleSaveRules}
            className="w-full pepy-btn-primary"
            size="sm"
          >
            <Save className="w-4 h-4 mr-2" />
            Save Rules
          </Button>
        </div>
      </section>

      {/* Pre-Trade Risk Check */}
      <section className="pt-6 pb-4 border-b border-rule">
        <header className="pb-4 flex items-baseline justify-between gap-4 flex-wrap">
          <h3 className="pepy-heading-md flex items-center gap-2">
            <ShieldAlert className="w-4 h-4" />
            Pre-Trade Risk Check
          </h3>
        </header>
        <div className="space-y-3">
          <Button
            onClick={handleRiskCheck}
            variant="outline"
            size="sm"
            className="w-full pepy-btn-outline"
          >
            Run Risk Check
          </Button>

          {!backtestResult && (
            <p className="pepy-label text-center">
              Run a backtest first — the check uses the most recent trade from the current backtest result.
            </p>
          )}

          {riskCheckResult && (
            <div
              className={cn(
                'p-3 border',
                riskCheckResult.passed
                  ? 'border-profit/20'
                  : 'border-loss/20',
              )}
            >
              <div className="flex items-center gap-2 mb-2">
                {riskCheckResult.passed ? (
                  <CheckCircle2 className="w-5 h-5 profit-text" />
                ) : (
                  <XCircle className="w-5 h-5 loss-text" />
                )}
                <span
                  className={cn(
                    'pepy-heading-md',
                    riskCheckResult.passed ? 'profit-text' : 'loss-text',
                  )}
                >
                  {riskCheckResult.passed ? 'All Checks Passed' : 'Violations Detected'}
                </span>
              </div>

              {riskCheckResult.violations.length > 0 && (
                <ul className="space-y-1">
                  {riskCheckResult.violations.map((v, i) => (
                    <li
                      key={i}
                      className="pepy-value loss-text flex items-start gap-1.5"
                    >
                      <span className="loss-text mt-0.5">•</span>
                      {v}
                    </li>
                  ))}
                </ul>
              )}

              <p className="pepy-label mt-2">
                Checked at: {riskCheckResult.checkedAt ? new Date(riskCheckResult.checkedAt).toLocaleString() : '—'}
              </p>
            </div>
          )}
        </div>
      </section>

      {/* Violation Log */}
      <section className="pt-6 pb-4 border-b border-rule">
        <header className="pb-4">
          <h3 className="pepy-heading-md">
            Recent Violations
          </h3>
        </header>
        <div className="space-y-2">
          {riskCheckResult && !riskCheckResult.passed ? (
            riskCheckResult.violations.map((v, i) => (
              <div
                key={i}
                className="flex items-start gap-2 p-2 border border-loss/20"
              >
                <AlertTriangle className="w-3.5 h-3.5 loss-text shrink-0 mt-0.5" />
                <div>
                  <p className="pepy-value loss-text">{v}</p>
                  <p className="pepy-label">
                    {riskCheckResult.checkedAt ? new Date(riskCheckResult.checkedAt).toLocaleString() : '—'}
                  </p>
                </div>
              </div>
            ))
          ) : (
            <div className="flex items-center gap-2 p-3 border border-profit/20">
              <CheckCircle2 className="w-4 h-4 profit-text" />
              <p className="pepy-value profit-text">No recent violations</p>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
