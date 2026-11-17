'use client';

/**
 * PropFirmPanel — Prop Firm Challenge Simulator
 *
 * Tests whether a strategy would pass a prop-firm evaluation:
 *   - FTMO, MyForexFunds, The5ers, FundingPips, or Custom rules.
 *   - Phase tracking (Phase 1 / Phase 2 / Funded).
 *   - Profit target, max daily loss, max overall loss, min trading days.
 *
 * Reuses the existing /api/backtest endpoint, then evaluates the returned
 * equity curve + trade log client-side against the selected firm's rules.
 */

import { useState } from 'react';
import { useAppStore } from '@/lib/store';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';
import {
  ShieldCheck,
  Play,
  Loader2,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Trophy,
  TrendingDown,
  Calendar,
  Target,
  Building2,
} from 'lucide-react';

// ── Firm brand colors for text-based logo badges ─────────────────

const FIRM_BRAND: Record<string, { bg: string; text: string; abbr: string }> = {
  ftmo: { bg: 'bg-blue-600', text: 'text-white', abbr: 'FTMO' },
  myforexfunds: { bg: 'bg-emerald-600', text: 'text-white', abbr: 'MFF' },
  the5ers: { bg: 'bg-amber-500', text: 'text-black', abbr: '5ERS' },
  fundingpips: { bg: 'bg-violet-600', text: 'text-white', abbr: 'FP' },
  custom: { bg: 'bg-muted', text: 'text-muted-foreground', abbr: 'CUSTOM' },
};

// ── Firm rule presets ─────────────────────────────────────────────

interface PropFirmPhase {
  name: string;
  profitTargetPct: number; // e.g. 0.10 = 10%
  minTradingDays: number;
  maxTradingDays: number | null;
}

interface PropFirmRule {
  id: string;
  name: string;
  phases: PropFirmPhase[];
  maxDailyLossPct: number;    // e.g. 0.05 = 5%
  maxOverallLossPct: number;  // e.g. 0.10 = 10%
  notes: string;
}

const PROP_FIRM_PRESETS: PropFirmRule[] = [
  {
    id: 'ftmo',
    name: 'FTMO Challenge',
    phases: [
      { name: 'Phase 1 — Challenge', profitTargetPct: 0.10, minTradingDays: 4, maxTradingDays: null },
      { name: 'Phase 2 — Verification', profitTargetPct: 0.05, minTradingDays: 4, maxTradingDays: null },
    ],
    maxDailyLossPct: 0.05,
    maxOverallLossPct: 0.10,
    notes: 'Standard FTMO 2-phase. 5% daily loss, 10% overall loss, no time limit.',
  },
  {
    id: 'myforexfunds',
    name: 'MyForexFunds (MFF)',
    phases: [
      { name: 'Phase 1', profitTargetPct: 0.08, minTradingDays: 0, maxTradingDays: null },
      { name: 'Phase 2', profitTargetPct: 0.05, minTradingDays: 0, maxTradingDays: null },
    ],
    maxDailyLossPct: 0.05,
    maxOverallLossPct: 0.10,
    notes: 'MFF 2-phase. 5% daily / 10% overall. No minimum days.',
  },
  {
    id: 'the5ers',
    name: 'The5ers',
    phases: [
      { name: 'Phase 1', profitTargetPct: 0.06, minTradingDays: 0, maxTradingDays: null },
      { name: 'Phase 2', profitTargetPct: 0.06, minTradingDays: 0, maxTradingDays: null },
    ],
    maxDailyLossPct: 0.04,
    maxOverallLossPct: 0.05,
    notes: 'The5ers low-drawdown model. 4% daily / 5% overall.',
  },
  {
    id: 'fundingpips',
    name: 'FundingPips',
    phases: [
      { name: 'Phase 1', profitTargetPct: 0.08, minTradingDays: 3, maxTradingDays: null },
      { name: 'Phase 2', profitTargetPct: 0.05, minTradingDays: 3, maxTradingDays: null },
    ],
    maxDailyLossPct: 0.05,
    maxOverallLossPct: 0.10,
    notes: 'FundingPips 2-phase. 5% daily / 10% overall, 3 min days.',
  },
  {
    id: 'custom',
    name: 'Custom',
    phases: [{ name: 'Single Phase', profitTargetPct: 0.10, minTradingDays: 0, maxTradingDays: null }],
    maxDailyLossPct: 0.05,
    maxOverallLossPct: 0.10,
    notes: 'User-defined rules. Edit the fields below.',
  },
];

const ACCOUNT_SIZES = [5000, 10000, 25000, 50000, 100000, 200000];

// ── Evaluation logic ──────────────────────────────────────────────

interface DailyPnl {
  date: string;
  pnl: number;
  pnlPct: number;
  breached: boolean;
}

interface PhaseEvaluation {
  phase: PropFirmPhase;
  passed: boolean;
  profitPct: number;
  profitTargetPct: number;
  worstDailyLossPct: number;
  maxDrawdownPct: number;
  tradingDays: number;
  violations: string[];
}

interface SimulationResult {
  firm: PropFirmRule;
  accountSize: number;
  phases: PhaseEvaluation[];
  dailyPnl: DailyPnl[];
  overallPassed: boolean;
  finalEquity: number;
  totalReturnPct: number;
  worstDailyLossPct: number;
  maxDrawdownPct: number;
  tradingDays: number;
}

/**
 * Evaluate a backtest result against the selected firm's rules.
 * Groups trades by exit date to compute daily P&L, then checks each phase.
 */
function evaluateSimulation(
  result: any,
  firm: PropFirmRule,
  accountSize: number,
): SimulationResult | null {
  if (!result?.equityCurve || !result?.trades) return null;

  const initialCapital = result.initialCapital ?? accountSize;

  // ── Daily P&L from trades (group by exit date) ──
  const dailyMap = new Map<string, number>();
  for (const trade of result.trades) {
    const day = (trade.exitDate || '').slice(0, 10);
    if (!day) continue;
    dailyMap.set(day, (dailyMap.get(day) || 0) + (trade.netPnl || 0));
  }

  const dailyPnl: DailyPnl[] = Array.from(dailyMap.entries())
    .map(([date, pnl]) => {
      const pnlPct = pnl / initialCapital;
      return {
        date,
        pnl,
        pnlPct,
        breached: pnlPct < -firm.maxDailyLossPct,
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date));

  const worstDailyLossPct = dailyPnl.length > 0
    ? Math.min(0, ...dailyPnl.map((d) => d.pnlPct))
    : 0;

  // ── Max drawdown from the equity curve ──
  let peak = initialCapital;
  let maxDD = 0;
  for (const pt of result.equityCurve) {
    peak = Math.max(peak, pt.equity);
    const dd = (peak - pt.equity) / peak;
    if (dd > maxDD) maxDD = dd;
  }

  // ── Total return ──
  const finalEquity = result.equityCurve[result.equityCurve.length - 1]?.equity ?? initialCapital;
  const totalReturnPct = (finalEquity - initialCapital) / initialCapital;

  // ── Trading days ──
  const tradingDays = dailyPnl.length;

  // ── Evaluate each phase ──
  // For simplicity, we evaluate the SAME backtest against each phase's
  // thresholds (a real prop firm would split the period). This gives a
  // reasonable "would this strategy have passed phase N" signal.
  const phases: PhaseEvaluation[] = firm.phases.map((phase) => {
    const violations: string[] = [];
    const profitPct = totalReturnPct;
    const profitTargetPct = phase.profitTargetPct;
    const maxDrawdownPct = maxDD;
    const worstDaily = Math.abs(worstDailyLossPct);

    if (profitPct < profitTargetPct) {
      violations.push(
        `Profit ${profitPct >= 0 ? '+' : ''}${(profitPct * 100).toFixed(2)}% below target ${(profitTargetPct * 100).toFixed(1)}%`,
      );
    }
    if (worstDaily > firm.maxDailyLossPct) {
      violations.push(
        `Worst daily loss ${(worstDaily * 100).toFixed(2)}% exceeds ${(firm.maxDailyLossPct * 100).toFixed(1)}% limit`,
      );
    }
    if (maxDrawdownPct > firm.maxOverallLossPct) {
      violations.push(
        `Max drawdown ${(maxDrawdownPct * 100).toFixed(2)}% exceeds ${(firm.maxOverallLossPct * 100).toFixed(1)}% limit`,
      );
    }
    if (tradingDays < phase.minTradingDays) {
      violations.push(
        `${tradingDays} trading days below ${phase.minTradingDays} minimum`,
      );
    }

    return {
      phase,
      passed: violations.length === 0,
      profitPct,
      profitTargetPct,
      worstDailyLossPct: worstDaily,
      maxDrawdownPct,
      tradingDays,
      violations,
    };
  });

  const overallPassed = phases.every((p) => p.passed);

  return {
    firm,
    accountSize,
    phases,
    dailyPnl,
    overallPassed,
    finalEquity,
    totalReturnPct,
    worstDailyLossPct: Math.abs(worstDailyLossPct),
    maxDrawdownPct: maxDD,
    tradingDays,
  };
}

// ── UI ────────────────────────────────────────────────────────────

export function PropFirmPanel() {
  const {
    selectedStrategyId,
    selectedSymbol,
    selectedTimeframe,
    startDate,
    endDate,
    strategyParams,
    isRunning,
    commissionPerTrade,
    slippagePct,
    positionSizePct,
    dataSourceMode,
  } = useAppStore();

  const [firmId, setFirmId] = useState('ftmo');
  const [accountSize, setAccountSize] = useState(100000);
  const [customTarget, setCustomTarget] = useState(10);
  const [customDailyLoss, setCustomDailyLoss] = useState(5);
  const [customOverallLoss, setCustomOverallLoss] = useState(10);
  const [result, setResult] = useState<any>(null);
  const [simResult, setSimResult] = useState<SimulationResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const firm = PROP_FIRM_PRESETS.find((f) => f.id === firmId) ?? PROP_FIRM_PRESETS[0];
  const activeFirm: PropFirmRule = firmId === 'custom'
    ? {
        ...firm,
        phases: firm.phases.map((p) => ({ ...p, profitTargetPct: customTarget / 100 })),
        maxDailyLossPct: customDailyLoss / 100,
        maxOverallLossPct: customOverallLoss / 100,
      }
    : firm;

  const handleRun = async () => {
    if (!selectedStrategyId) {
      setError('Select a strategy in the Backtest tab first.');
      return;
    }
    useAppStore.getState().setIsRunning(true);
    setError(null);
    try {
      const res = await fetch('/api/backtest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          strategyId: selectedStrategyId,
          symbol: selectedSymbol,
          startDate,
          endDate,
          initialCapital: accountSize,
          commissionPerTrade,
          slippagePct,
          // Conservative sizing — prop firms want low risk per trade.
          positionSizePct: Math.min(positionSizePct, 10),
          strategyParams,
          timeframe: selectedTimeframe,
          dataSource: dataSourceMode || 'synthetic',
        }),
      });
      const data = await res.json();
      if (data.error) throw new Error(data.error);
      setResult(data);
      setSimResult(evaluateSimulation(data, activeFirm, accountSize));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Simulation failed');
    } finally {
      useAppStore.getState().setIsRunning(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[380px_1fr] gap-6 mt-6">
      {error && (
        <div className="lg:col-span-2 p-3 border border-loss/20 bg-loss/5 text-sm loss-text mb-2">{error}</div>
      )}
      {/* ── Left: Config ── */}
      <div className="flex flex-col gap-4">
        <Card className="p-4 space-y-4">
          <div className="flex items-center gap-2">
            <Building2 className="w-5 h-5 text-emerald-600" />
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            <h3 className="text-sm font-semibold m-0">Prop Firm Simulator</h3>
          </div>
          <p className="text-xs text-muted-foreground m-0">
            Tests whether your strategy would pass a prop-firm evaluation. Reuses the current
            strategy, symbol, timeframe and dates from the Backtest tab.
          </p>

          {/* Firm selector */}
          <div className="flex flex-col gap-2">
            <span className="text-xs font-medium">Firm</span>
            <div className="grid grid-cols-1 gap-1.5">
              {PROP_FIRM_PRESETS.map((f) => {
                const brand = FIRM_BRAND[f.id] || FIRM_BRAND.custom;
                return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFirmId(f.id)}
                  className={cn(
                    'flex items-center justify-between rounded-md border px-3 py-2 text-left text-xs transition-colors',
                    firmId === f.id
                      ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/50'
                      : 'border-border hover:border-emerald-500/40',
                  )}
                >
                  <div className="flex items-center gap-2">
                    <span className={`inline-flex items-center justify-center rounded px-1.5 py-0.5 text-[10px] font-bold font-serif ${brand.bg} ${brand.text}`}>
                      {brand.abbr}
                    </span>
                    <span className="font-medium">{f.name}</span>
                  </div>
                  <span className="text-[10px] text-muted-foreground">
                    {(f.maxDailyLossPct * 100).toFixed(0)}% / {(f.maxOverallLossPct * 100).toFixed(0)}%
                  </span>
                </button>
                );
              })}
            </div>
            <p className="text-[11px] text-muted-foreground m-0">{activeFirm.notes}</p>
          </div>

          {/* Account size */}
          <div className="flex flex-col gap-2">
            <span className="text-xs font-medium">Account Size</span>
            <div className="grid grid-cols-3 gap-1.5">
              {ACCOUNT_SIZES.map((size) => (
                <button
                  key={size}
                  type="button"
                  onClick={() => setAccountSize(size)}
                  className={cn(
                    'rounded-md border px-2 py-1.5 text-xs font-serif transition-colors',
                    accountSize === size
                      ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/50'
                      : 'border-border hover:border-emerald-500/40',
                  )}
                >
                  ${size >= 1000 ? `${size / 1000}k` : size}
                </button>
              ))}
            </div>
          </div>

          {/* Custom rules editor */}
          {firmId === 'custom' && (
            <div className="flex flex-col gap-2 rounded-md border border-border p-3 bg-muted/30">
              <span className="text-xs font-medium">Custom Rules</span>
              {[
                { label: 'Profit Target %', val: customTarget, set: setCustomTarget, min: 1, max: 50, step: 1 },
                { label: 'Max Daily Loss %', val: customDailyLoss, set: setCustomDailyLoss, min: 1, max: 20, step: 1 },
                { label: 'Max Overall Loss %', val: customOverallLoss, set: setCustomOverallLoss, min: 1, max: 30, step: 1 },
              ].map((field) => (
                <div key={field.label} className="flex items-center gap-2">
                  <label className="text-xs w-32 shrink-0">{field.label}</label>
                  <input
                    type="number"
                    min={field.min}
                    max={field.max}
                    step={field.step}
                    value={field.val}
                    onChange={(e) => field.set(Number(e.target.value))}
                    className="flex-1 h-8 rounded-md border border-border bg-transparent px-2 text-xs font-serif"
                  />
                </div>
              ))}
            </div>
          )}

          <Button onClick={handleRun} disabled={isRunning} className="w-full bg-emerald-600 hover:bg-emerald-700 text-white">
            {isRunning ? (
              <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Running…</>
            ) : (
              <><Play className="w-4 h-4 mr-2" /> Run Prop Firm Simulation</>
            )}
          </Button>
        </Card>

        {/* Current config summary */}
        <Card className="p-4 text-xs space-y-1.5">
          <div className="font-medium text-sm mb-2">Current Setup</div>
          <div className="flex justify-between"><span className="text-muted-foreground">Strategy</span><span className="font-serif">{selectedStrategyId ?? '—'}</span></div>
          <div className="flex justify-between"><span className="text-muted-foreground">Symbol</span><span className="font-serif">{selectedSymbol}</span></div>
          <div className="flex justify-between"><span className="text-muted-foreground">Timeframe</span><span className="font-serif">{selectedTimeframe}</span></div>
          <div className="flex justify-between"><span className="text-muted-foreground">Period</span><span className="font-serif">{startDate} → {endDate}</span></div>
          <div className="flex justify-between"><span className="text-muted-foreground">Position size</span><span className="font-serif">10% (conservative)</span></div>
        </Card>
      </div>

      {/* ── Right: Results ── */}
      <div className="flex flex-col gap-4">
        {!simResult ? (
          <Card className="p-12 flex flex-col items-center justify-center text-center min-h-[400px]">
            <Trophy className="w-12 h-12 text-muted-foreground/40 mb-4" />
            <h3 className="text-base font-semibold m-0">No simulation yet</h3>
            <p className="text-sm text-muted-foreground mt-2 max-w-sm">
              Pick a firm, choose an account size, and click <span className="font-medium">Run Prop Firm Simulation</span>.
              The strategy from the Backtest tab will be evaluated against the firm&apos;s challenge rules.
            </p>
          </Card>
        ) : (
          <>
            {/* Status banner */}
            <Card
              className={cn(
                'p-4 flex items-center gap-3 border-l-4',
                simResult.overallPassed
                  ? 'border-l-emerald-500 bg-emerald-50 dark:bg-emerald-950/30'
                  : 'border-l-rose-500 bg-rose-50 dark:bg-rose-950/30',
              )}
            >
              {simResult.overallPassed ? (
                <CheckCircle2 className="w-8 h-8 text-emerald-600 shrink-0" />
              ) : (
                <XCircle className="w-8 h-8 text-rose-600 shrink-0" />
              )}
              <div className="flex-1 min-w-0">
                <div className="text-sm font-semibold">
                  {simResult.overallPassed ? 'CHALLENGE PASSED' : 'CHALLENGE FAILED'}
                </div>
                <div className="text-xs text-muted-foreground">
                  {simResult.firm.name} · ${simResult.accountSize.toLocaleString()} account ·{' '}
                  {simResult.tradingDays} trading days
                </div>
              </div>
              <Badge variant={simResult.overallPassed ? 'default' : 'destructive'}>
                {simResult.overallPassed ? 'FUNDED' : 'NOT FUNDED'}
              </Badge>
            </Card>

            {/* Phase tracker */}
            <div className="flex items-center gap-2">
              {simResult.phases.map((ph, i) => (
                <div key={i} className="flex items-center gap-2 flex-1">
                  <div
                    className={cn(
                      'flex items-center gap-2 rounded-md border px-3 py-2 flex-1',
                      ph.passed
                        ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/30'
                        : 'border-rose-500 bg-rose-50 dark:bg-rose-950/30',
                    )}
                  >
                    {ph.passed ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    ) : (
                      <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-medium truncate">{ph.phase.name}</div>
                      <div className="text-[10px] text-muted-foreground">
                        Target {(ph.profitTargetPct * 100).toFixed(1)}% · Got {(ph.profitPct * 100).toFixed(2)}%
                      </div>
                    </div>
                  </div>
                  {i < simResult.phases.length - 1 && <Trophy className="w-3 h-3 text-muted-foreground/40" />}
                </div>
              ))}
            </div>

            {/* Metrics grid */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <MetricCard
                icon={<Target className="w-4 h-4" />}
                label="Profit Target"
                value={`${(simResult.totalReturnPct * 100).toFixed(2)}%`}
                sub={`target ${(simResult.phases[0].profitTargetPct * 100).toFixed(1)}%`}
                progress={Math.min(100, Math.max(0, (simResult.totalReturnPct / simResult.phases[0].profitTargetPct) * 100))}
                ok={simResult.totalReturnPct >= simResult.phases[0].profitTargetPct}
              />
              <MetricCard
                icon={<TrendingDown className="w-4 h-4" />}
                label="Max Daily Loss"
                value={`-${(simResult.worstDailyLossPct * 100).toFixed(2)}%`}
                sub={`limit ${(simResult.firm.maxDailyLossPct * 100).toFixed(1)}%`}
                progress={Math.min(100, (simResult.worstDailyLossPct / simResult.firm.maxDailyLossPct) * 100)}
                ok={simResult.worstDailyLossPct <= simResult.firm.maxDailyLossPct}
              />
              <MetricCard
                icon={<AlertTriangle className="w-4 h-4" />}
                label="Max Overall Loss"
                value={`-${(simResult.maxDrawdownPct * 100).toFixed(2)}%`}
                sub={`limit ${(simResult.firm.maxOverallLossPct * 100).toFixed(1)}%`}
                progress={Math.min(100, (simResult.maxDrawdownPct / simResult.firm.maxOverallLossPct) * 100)}
                ok={simResult.maxDrawdownPct <= simResult.firm.maxOverallLossPct}
              />
              <MetricCard
                icon={<Calendar className="w-4 h-4" />}
                label="Trading Days"
                value={`${simResult.tradingDays}`}
                sub={`min ${simResult.phases[0].phase.minTradingDays}`}
                progress={Math.min(100, (simResult.tradingDays / Math.max(1, simResult.phases[0].phase.minTradingDays)) * 100)}
                ok={simResult.tradingDays >= simResult.phases[0].phase.minTradingDays}
              />
            </div>

            {/* Daily P&L bar chart */}
            <Card className="p-4">
              <div className="text-xs font-medium mb-3">Daily P&L (each bar = one trading day)</div>
              {simResult.dailyPnl.length === 0 ? (
                <div className="text-xs text-muted-foreground py-8 text-center">No trades in the period.</div>
              ) : (
                <div className="flex items-end gap-px h-32 overflow-x-auto max-h-32">
                  {simResult.dailyPnl.map((d, i) => {
                    const heightPct = Math.min(100, Math.abs(d.pnlPct) * 1000); // scale for visibility
                    return (
                      <div
                        key={i}
                        className="flex-shrink-0 w-1.5 relative group"
                        style={{ height: '100%' }}
                        title={`${d.date}: ${(d.pnlPct * 100).toFixed(2)}%`}
                      >
                        <div
                          className={cn(
                            'absolute left-0 right-0 transition-all',
                            d.pnlPct >= 0
                              ? d.breached ? 'bg-amber-500' : 'bg-emerald-500'
                              : d.breached ? 'bg-rose-600' : 'bg-rose-400',
                          )}
                          style={{
                            bottom: d.pnlPct >= 0 ? '50%' : `${50 - heightPct / 2}%`,
                            height: `${heightPct / 2}%`,
                          }}
                        />
                        <div className="absolute left-0 right-0 top-1/2 h-px bg-border" />
                      </div>
                    );
                  })}
                </div>
              )}
              <div className="flex items-center gap-3 mt-2 text-[10px] text-muted-foreground">
                <span className="flex items-center gap-1"><span className="w-2 h-2 bg-emerald-500 inline-block" /> Profit day</span>
                <span className="flex items-center gap-1"><span className="w-2 h-2 bg-rose-400 inline-block" /> Loss day</span>
                <span className="flex items-center gap-1"><span className="w-2 h-2 bg-rose-600 inline-block" /> Daily loss breached</span>
              </div>
            </Card>

            {/* Rule violations */}
            {simResult.phases.some((p) => p.violations.length > 0) && (
              <Card className="p-4">
                <div className="text-xs font-medium mb-2 flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-500" /> Rule Violations
                </div>
                <ul className="space-y-1.5 text-xs">
                  {simResult.phases.flatMap((p, pi) =>
                    p.violations.map((v, vi) => (
                      <li key={`${pi}-${vi}`} className="flex items-start gap-2">
                        <XCircle className="w-3 h-3 text-rose-500 shrink-0 mt-0.5" />
                        <span><span className="font-medium">{p.phase.name}:</span> {v}</span>
                      </li>
                    )),
                  )}
                </ul>
              </Card>
            )}

            {/* Trade log (from the backtest result) */}
            {result?.trades?.length > 0 && (
              <Card className="p-4">
                <div className="text-xs font-medium mb-2">{result.trades.length} trades</div>
                <div className="max-h-72 overflow-y-auto rounded-md border border-border">
                  <table className="w-full text-xs">
                    <thead className="sticky top-0 bg-muted/50 backdrop-blur">
                      <tr>
                        <th className="text-left px-2 py-1.5 font-medium">Entry</th>
                        <th className="text-left px-2 py-1.5 font-medium">Exit</th>
                        <th className="text-left px-2 py-1.5 font-medium">Dir</th>
                        <th className="text-right px-2 py-1.5 font-medium">Entry</th>
                        <th className="text-right px-2 py-1.5 font-medium">Exit</th>
                        <th className="text-right px-2 py-1.5 font-medium">P&L</th>
                        <th className="text-right px-2 py-1.5 font-medium">Return</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.trades.map((t: any, i: number) => (
                        <tr key={i} className="border-t border-border/50 hover:bg-muted/30">
                          <td className="px-2 py-1.5 font-serif">{t.entryDate?.slice(0, 10)}</td>
                          <td className="px-2 py-1.5 font-serif">{t.exitDate?.slice(0, 10)}</td>
                          <td className="px-2 py-1.5">
                            <Badge variant="outline" className={t.direction === 'long' ? 'text-emerald-600' : 'text-rose-600'}>
                              {t.direction?.toUpperCase()}
                            </Badge>
                          </td>
                          <td className="px-2 py-1.5 text-right font-serif">${t.entryPrice?.toFixed(2)}</td>
                          <td className="px-2 py-1.5 text-right font-serif">${t.exitPrice?.toFixed(2)}</td>
                          <td className={cn('px-2 py-1.5 text-right font-serif', t.netPnl >= 0 ? 'text-emerald-600' : 'text-rose-600')}>
                            ${t.netPnl?.toFixed(2)}
                          </td>
                          <td className={cn('px-2 py-1.5 text-right font-serif', t.returnPct >= 0 ? 'text-emerald-600' : 'text-rose-600')}>
                            {(t.returnPct * 100).toFixed(2)}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// ── Small metric card helper ──

function MetricCard({
  icon,
  label,
  value,
  sub,
  progress,
  ok,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  sub: string;
  progress: number;
  ok: boolean;
}) {
  return (
    <Card className="p-3 flex flex-col gap-1">
      <div className="flex items-center justify-between">
        <span className="text-[10px] text-muted-foreground uppercase tracking-wide">{label}</span>
        {ok ? (
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
        ) : (
          <XCircle className="w-3.5 h-3.5 text-rose-600" />
        )}
      </div>
      <div className={cn('text-lg font-semibold font-serif', ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400')}>
        {value}
      </div>
      <div className="text-[10px] text-muted-foreground">{sub}</div>
      <Progress value={progress} className={cn('h-1.5', ok ? '[&>div]:bg-emerald-500' : '[&>div]:bg-rose-500')} />
    </Card>
  );
}
