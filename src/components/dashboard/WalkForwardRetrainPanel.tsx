'use client';

// ═══════════════════════════════════════════════════════════════════════════
// WalkForwardRetrainPanel — QuantForge / MINE group
// ═══════════════════════════════════════════════════════════════════════════
// Walk-forward analysis WITH per-window parameter re-optimization. For each of
// N rolling windows the strategy is re-trained (optimized) on the in-sample
// segment then tested on the immediately following out-of-sample segment.
//
// Calls POST /api/backtest/walk-forward-retrain with:
//   { strategyId, symbol, timeframe, from, to, numWindows, paramRanges,
//     trainFraction, ... }
//
// Visuals:
//   • Config inputs: symbol, timeframe, date range, num windows (default 10).
//   • Rolling-window table: Train Start/End, Test Start/End, IS Sharpe,
//     OOS Sharpe, Degradation (colored green <20%, yellow 20-40%, red >40%).
//   • Summary card: avg degradation + consistency ratio (% of OOS windows
//     with positive Sharpe).
//   • IS vs OOS Sharpe side-by-side bar chart per window (CSS-only).
// ═══════════════════════════════════════════════════════════════════════════

import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  RefreshCw,
  Loader2,
  AlertTriangle,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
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
import { useAppStore } from '@/lib/store';
import { cn, formatNumber, formatPercent } from '@/lib/utils';

// ─── Types (mirrors src/lib/backtest/walk-forward-retrain.ts) ──────────────

interface WalkForwardRetrainWindow {
  trainStart: string;
  trainEnd: string;
  testStart: string;
  testEnd: string;
  inSampleSharpe: number;
  outOfSampleSharpe: number;
  optimalParams: Record<string, number>;
  degradation: number;
}

interface WalkForwardResult {
  windows: WalkForwardRetrainWindow[];
  summary: {
    avgDegradation: number;
    consistencyRatio: number;
    avgInSampleSharpe: number;
    avgOutOfSampleSharpe: number;
  };
}

// ─── Helpers ───────────────────────────────────────────────────────────────

function fmtDate(s: string): string {
  if (!s) return '—';
  // Take just the YYYY-MM-DD portion for readability.
  return s.split('T')[0].split(' ')[0];
}

/** Degradation tone: green <20%, yellow 20-40%, red >40%. */
function degradationTone(d: number): {
  tagClass: string;
  label: string;
} {
  const pct = d * 100;
  if (pct < 20) return { tagClass: 'pepy-tag-green', label: 'STABLE' };
  if (pct < 40) return { tagClass: 'pepy-tag-orange', label: 'WARN' };
  return { tagClass: 'pepy-tag-red', label: 'HIGH' };
}

// ─── Sub-components ────────────────────────────────────────────────────────

function SummaryCard({
  summary,
  windowCount,
}: {
  summary: WalkForwardResult['summary'];
  windowCount: number;
}) {
  const positiveOOS = Math.round(summary.consistencyRatio * windowCount);
  const tone = degradationTone(summary.avgDegradation);
  return (
    <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
      <div className="edgelog-card p-4 flex flex-col gap-1">
        <span className="pepy-label">Avg Degradation</span>
        <span
          className={cn(
            'pepy-value text-lg',
            summary.avgDegradation < 0.2
              ? 'text-profit'
              : summary.avgDegradation < 0.4
                ? ''
                : 'text-loss',
          )}
        >
          {formatPercent(summary.avgDegradation, 1)}
        </span>
        <span className={tone.tagClass}>{tone.label}</span>
      </div>
      <div className="edgelog-card p-4 flex flex-col gap-1">
        <span className="pepy-label">Consistency Ratio</span>
        <span className="pepy-value text-lg">
          {formatPercent(summary.consistencyRatio, 0)}
        </span>
        <span className="pepy-tag">
          {positiveOOS}/{windowCount} OOS windows positive
        </span>
      </div>
      <div className="edgelog-card p-4 flex flex-col gap-1">
        <span className="pepy-label">Avg IS Sharpe</span>
        <span className="pepy-value text-lg text-profit">
          {formatNumber(summary.avgInSampleSharpe, 2)}
        </span>
        <span className="pepy-tag-green">
          <TrendingUp className="h-3 w-3" />
          In-Sample
        </span>
      </div>
      <div className="edgelog-card p-4 flex flex-col gap-1">
        <span className="pepy-label">Avg OOS Sharpe</span>
        <span
          className={cn(
            'pepy-value text-lg',
            summary.avgOutOfSampleSharpe > 0 ? 'text-profit' : 'text-loss',
          )}
        >
          {formatNumber(summary.avgOutOfSampleSharpe, 2)}
        </span>
        <span className={summary.avgOutOfSampleSharpe > 0 ? 'pepy-tag-green' : 'pepy-tag-red'}>
          <TrendingDown className="h-3 w-3" />
          Out-of-Sample
        </span>
      </div>
    </div>
  );
}

function WindowsTable({
  windows,
}: {
  windows: WalkForwardRetrainWindow[];
}) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="pepy-label">#</TableHead>
          <TableHead className="pepy-label">Train Period</TableHead>
          <TableHead className="pepy-label">Test Period</TableHead>
          <TableHead className="pepy-label text-right">IS Sharpe</TableHead>
          <TableHead className="pepy-label text-right">OOS Sharpe</TableHead>
          <TableHead className="pepy-label text-right">Degradation</TableHead>
          <TableHead className="pepy-label">Status</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {windows.map((w, i) => {
          const tone = degradationTone(w.degradation);
          return (
            <TableRow key={`wf-${i}`}>
              <TableCell className="pepy-value">{i + 1}</TableCell>
              <TableCell className="pepy-label">
                {fmtDate(w.trainStart)} → {fmtDate(w.trainEnd)}
              </TableCell>
              <TableCell className="pepy-label">
                {fmtDate(w.testStart)} → {fmtDate(w.testEnd)}
              </TableCell>
              <TableCell className="pepy-value text-right text-profit">
                {formatNumber(w.inSampleSharpe, 2)}
              </TableCell>
              <TableCell
                className={cn(
                  'pepy-value text-right',
                  w.outOfSampleSharpe > 0 ? 'text-profit' : 'text-loss',
                )}
              >
                {formatNumber(w.outOfSampleSharpe, 2)}
              </TableCell>
              <TableCell
                className={cn(
                  'pepy-value text-right',
                  w.degradation < 0.2
                    ? 'text-profit'
                    : w.degradation < 0.4
                      ? ''
                      : 'text-loss',
                )}
              >
                {formatPercent(w.degradation, 1)}
              </TableCell>
              <TableCell>
                <span className={tone.tagClass}>{tone.label}</span>
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

/** CSS-only side-by-side IS vs OOS Sharpe bars. */
function IsVsOosChart({
  windows,
}: {
  windows: WalkForwardRetrainWindow[];
}) {
  const maxAbs = windows.reduce((m, w) => {
    return Math.max(m, Math.abs(w.inSampleSharpe), Math.abs(w.outOfSampleSharpe));
  }, 0) || 1;
  return (
    <div className="space-y-2.5">
      {windows.map((w, i) => {
        const isPct = (Math.abs(w.inSampleSharpe) / maxAbs) * 50;
        const oosPct = (Math.abs(w.outOfSampleSharpe) / maxAbs) * 50;
        return (
          <div key={`bar-${i}`} className="grid grid-cols-[32px_1fr_1fr_60px] items-center gap-2">
            <span className="pepy-label">#{i + 1}</span>
            <div className="relative h-4 bg-[var(--paper-2)] border border-[var(--rule)] rounded-sm overflow-hidden">
              <div
                className="absolute inset-y-0 left-0"
                style={{
                  width: `${isPct}%`,
                  background: w.inSampleSharpe >= 0 ? 'var(--green)' : 'var(--red)',
                }}
                title={`IS Sharpe ${formatNumber(w.inSampleSharpe, 2)}`}
              />
            </div>
            <div className="relative h-4 bg-[var(--paper-2)] border border-[var(--rule)] rounded-sm overflow-hidden">
              <div
                className="absolute inset-y-0 left-0"
                style={{
                  width: `${oosPct}%`,
                  background:
                    w.outOfSampleSharpe >= 0 ? 'var(--stem)' : 'var(--red)',
                }}
                title={`OOS Sharpe ${formatNumber(w.outOfSampleSharpe, 2)}`}
              />
            </div>
            <span
              className={cn(
                'pepy-value text-right text-xs',
                w.outOfSampleSharpe >= 0 ? 'text-profit' : 'text-loss',
              )}
            >
              {formatNumber(w.outOfSampleSharpe, 2)}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function ChartSkeleton() {
  return (
    <div className="space-y-2.5">
      {Array.from({ length: 10 }).map((_, i) => (
        <div key={i} className="grid grid-cols-[32px_1fr_1fr_60px] gap-2">
          <Skeleton className="h-3 w-6" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-3 w-8 ml-auto" />
        </div>
      ))}
    </div>
  );
}

function ErrorState({ message }: { message: string }) {
  return (
    <div className="edgelog-card p-8 flex flex-col items-center text-center gap-3">
      <AlertTriangle className="h-6 w-6 text-[var(--red)]" />
      <p className="pepy-subtitle">Failed to load — try running a backtest first</p>
      <p className="pepy-label">{message}</p>
    </div>
  );
}

// ─── Main panel ────────────────────────────────────────────────────────────

const TIMEFRAMES = [
  { value: '1d', label: '1 Day' },
  { value: '4h', label: '4 Hours' },
  { value: '1h', label: '1 Hour' },
  { value: '15m', label: '15 Min' },
  { value: '5m', label: '5 Min' },
  { value: '1w', label: 'Weekly' },
];

export interface WalkForwardRetrainPanelProps {
  /** Optional overrides — defaults pulled from the QSB store. */
  symbol?: string;
  timeframe?: string;
  from?: string;
  to?: string;
  numWindows?: number;
}

export function WalkForwardRetrainPanel({
  symbol: propSymbol,
  timeframe: propTimeframe,
  from: propFrom,
  to: propTo,
  numWindows: propNumWindows,
}: WalkForwardRetrainPanelProps) {
  const store = useAppStore();

  // Form state — pre-filled from props > store > sensible defaults.
  const [symbol, setSymbol] = useState<string>(
    propSymbol ?? store.selectedSymbol ?? 'EURUSD',
  );
  const [timeframe, setTimeframe] = useState<string>(
    propTimeframe ?? store.selectedTimeframe ?? '1d',
  );
  const [from, setFrom] = useState<string>(
    propFrom ?? store.startDate ?? '2023-01-01',
  );
  const [to, setTo] = useState<string>(
    propTo ?? store.endDate ?? '2025-01-01',
  );
  const [numWindows, setNumWindows] = useState<number>(
    propNumWindows ?? 10,
  );

  const mutation = useMutation({
    mutationFn: async (): Promise<WalkForwardResult> => {
      const body = {
        strategyId: store.selectedStrategyId ?? 'ma_crossover',
        symbol,
        timeframe,
        from,
        to,
        numWindows,
        // Pass the store's strategyParams + capital/sizing config so the
        // walk-forward engine uses the same configuration as the last run.
        strategyParams: store.strategyParams,
        initialCapital: store.initialCapital,
        commissionPerTrade: store.commissionPerTrade,
        slippagePct: store.slippagePct,
        positionSizePct: store.positionSizePct,
        riskPerTradePct: store.riskPerTradePct,
        stopLossPct: store.stopLossPct,
        trainFraction: 0.7,
      };
      const res = await fetch('/api/backtest/walk-forward-retrain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok || json.error) {
        throw new Error(json.error || `Walk-forward failed (HTTP ${res.status})`);
      }
      return json as WalkForwardResult;
    },
  });

  const data = mutation.data;
  const isRunning = mutation.isPending;

  return (
    <div className="space-y-6">
      {/* ── Header + config ── */}
      <section className="edgelog-card p-5 space-y-4">
        <div className="flex items-center gap-2">
          <RefreshCw className="h-4 w-4 text-[var(--stem)]" />
          <h3 className="pepy-heading-md m-0">Walk-Forward Retrain</h3>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <div className="flex flex-col gap-1.5">
            <Label className="text-xs font-medium pepy-label">Symbol</Label>
            <Input
              value={symbol}
              onChange={(e) => setSymbol(e.target.value)}
              className="h-8 font-mono text-xs"
              placeholder="EURUSD"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label className="text-xs font-medium pepy-label">Timeframe</Label>
            <Select value={timeframe} onValueChange={setTimeframe}>
              <SelectTrigger className="h-8 text-xs">
                <SelectValue placeholder="1d" />
              </SelectTrigger>
              <SelectContent>
                {TIMEFRAMES.map((t) => (
                  <SelectItem key={t.value} value={t.value}>
                    {t.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label className="text-xs font-medium pepy-label">From</Label>
            <Input
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="h-8 font-mono text-xs"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label className="text-xs font-medium pepy-label">To</Label>
            <Input
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="h-8 font-mono text-xs"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label className="text-xs font-medium pepy-label">Windows</Label>
            <Input
              type="number"
              min={2}
              max={30}
              value={numWindows}
              onChange={(e) => {
                const n = parseInt(e.target.value, 10);
                if (!isNaN(n)) setNumWindows(Math.max(2, Math.min(30, n)));
              }}
              className="h-8 font-mono text-xs"
            />
          </div>
        </div>

        <Button
          onClick={() => mutation.mutate()}
          disabled={isRunning}
          className="w-full pepy-btn-primary"
          size="sm"
        >
          {isRunning ? (
            <>
              <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              Running {numWindows} windows…
            </>
          ) : (
            <>
              <RefreshCw className="h-4 w-4 mr-2" />
              Run Walk-Forward Retrain
            </>
          )}
        </Button>
        {store.selectedStrategyId && (
          <p className="pepy-label text-center">
            Strategy: {store.selectedStrategyId}
          </p>
        )}
      </section>

      {/* ── Error ── */}
      {mutation.isError && (
        <ErrorState
          message={
            mutation.error instanceof Error
              ? mutation.error.message
              : 'Unknown error'
          }
        />
      )}

      {/* ── Loading ── */}
      {isRunning && !data && (
        <section className="edgelog-card p-5">
          <Skeleton className="h-4 w-72 mb-4" />
          <ChartSkeleton />
        </section>
      )}

      {/* ── Results ── */}
      {data && data.windows.length > 0 && (
        <>
          <SummaryCard
            summary={data.summary}
            windowCount={data.windows.length}
          />
          <section className="edgelog-card p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="pepy-label m-0">Rolling windows</h4>
              <span className="pepy-label">
                {data.windows.length} windows · 70% train / 30% test
              </span>
            </div>
            <WindowsTable windows={data.windows} />
          </section>
          <section className="edgelog-card p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="pepy-label m-0">IS vs OOS Sharpe per window</h4>
              <div className="flex items-center gap-3 text-xs">
                <span className="flex items-center gap-1.5">
                  <span
                    className="inline-block h-2 w-2 rounded-sm"
                    style={{ background: 'var(--green)' }}
                  />
                  <span className="pepy-label">In-Sample</span>
                </span>
                <span className="flex items-center gap-1.5">
                  <span
                    className="inline-block h-2 w-2 rounded-sm"
                    style={{ background: 'var(--stem)' }}
                  />
                  <span className="pepy-label">Out-of-Sample</span>
                </span>
              </div>
            </div>
            <IsVsOosChart windows={data.windows} />
          </section>
        </>
      )}

      {/* ── Empty state ── */}
      {!isRunning && !data && !mutation.isError && (
        <div className="edgelog-card p-8 flex flex-col items-center text-center gap-3">
          <RefreshCw className="h-6 w-6 text-[var(--stem)]" />
          <p className="pepy-subtitle">No walk-forward results yet</p>
          <p className="pepy-label">
            Configure the parameters above and click “Run Walk-Forward
            Retrain” to evaluate {numWindows} rolling windows.
          </p>
        </div>
      )}
    </div>
  );
}
