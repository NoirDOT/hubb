'use client';

// ═══════════════════════════════════════════════════════════════════════════
// FactorMiningPanel — QuantForge / MINE group
// ═══════════════════════════════════════════════════════════════════════════
// Cross-asset factor mining. For each (symbol × indicator) pair, the backend
// computes the Spearman rank correlation between the indicator's value on day T
// and the forward 1-day return on day T+1, plus a t-statistic.
//
// Calls POST /api/backtest/factor-mining with:
//   { symbols, indicators, lookbackDays }
//
// Config:
//   • Multi-select symbol picker (chip toggles)
//   • Multi-select indicator picker (chip toggles)
//   • Lookback days slider (60–500, default 200)
//
// Results:
//   • Summary line: "N of M factors show statistical significance across K
//     symbols"
//   • Table: Factor, Avg Correlation, t-Stat, Significant?, Direction
//     Significant factors (|t|>2) highlighted with a green checkmark.
//   • Bar chart of avg correlations per factor (CSS-only).
//   • Expandable per-factor: shows correlation breakdown by symbol.
// ═══════════════════════════════════════════════════════════════════════════

import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  Search,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Skeleton } from '@/components/ui/skeleton';
import { cn, formatNumber } from '@/lib/utils';

// ─── Types (mirrors src/lib/backtest/factor-mining.ts) ────────────────────

type FactorName =
  | 'rsi'
  | 'macd'
  | 'atr'
  | 'bb_width'
  | 'momentum'
  | 'volume_ratio';

interface FactorSymbolStat {
  symbol: string;
  correlation: number;
  tStat: number;
  nObs: number;
}

interface FactorResult {
  name: FactorName;
  symbols: FactorSymbolStat[];
  avgCorrelation: number;
  significant: boolean;
  direction: 'positive' | 'negative' | 'neutral';
  avgTStat?: number;
}

interface FactorMiningResult {
  factors: FactorResult[];
  topFactors: FactorName[];
  summary: string;
  totalSymbols: number;
  totalIndicators: number;
}

// ─── Defaults ───────────────────────────────────────────────────────────────

const DEFAULT_SYMBOLS = ['EURUSD', 'GBPUSD', 'USDJPY', 'XAUUSD', 'SP500'];
const ALL_SYMBOLS = [
  'EURUSD',
  'GBPUSD',
  'USDJPY',
  'XAUUSD',
  'SP500',
  'AUDUSD',
  'USDCAD',
  'BTCUSD',
  'ETHUSD',
];

const ALL_INDICATORS: { id: FactorName; label: string }[] = [
  { id: 'rsi', label: 'RSI(14)' },
  { id: 'macd', label: 'MACD Histogram' },
  { id: 'atr', label: 'ATR / Price' },
  { id: 'bb_width', label: 'Bollinger Width' },
  { id: 'momentum', label: '10-bar Momentum' },
  { id: 'volume_ratio', label: 'Volume / SMA(20)' },
];

function indicatorLabel(id: string): string {
  return (
    ALL_INDICATORS.find((i) => i.id === id)?.label ?? id.toUpperCase()
  );
}

// ─── Sub-components ────────────────────────────────────────────────────────

interface ChipToggleProps {
  label: string;
  active: boolean;
  onToggle: () => void;
}

function ChipToggle({ label, active, onToggle }: ChipToggleProps) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className={cn(
        'inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono uppercase tracking-wider rounded-full border transition-all',
        active
          ? 'bg-[var(--green-soft)] border-[var(--stem)] text-[var(--stem)]'
          : 'bg-[var(--paper-2)] border-[var(--rule)] text-[var(--ink-2)] hover:border-[var(--ink-2)]',
      )}
    >
      {label}
    </button>
  );
}

function SummaryLine({ result }: { result: FactorMiningResult }) {
  const sigCount = result.factors.filter((f) => f.significant).length;
  const total = result.factors.length;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="pepy-label">Summary</span>
      <span className="pepy-value">
        {sigCount} of {total} factors show statistical significance
      </span>
      <span className="pepy-tag">
        across {result.totalSymbols} symbols
      </span>
      {result.topFactors.length > 0 && (
        <span className="pepy-tag-green">
          Top: {result.topFactors.map(indicatorLabel).join(', ')}
        </span>
      )}
    </div>
  );
}

function FactorRow({
  factor,
  expanded,
  onToggle,
}: {
  factor: FactorResult;
  expanded: boolean;
  onToggle: () => void;
}) {
  const isPos = factor.direction === 'positive';
  const sig = factor.significant;
  // Use the avgTStat if the backend supplied one, else compute it from the
  // per-symbol list (the lib returns avgTStat on the wire but older builds
  // may omit it).
  const avgTStat =
    factor.avgTStat ??
    (factor.symbols.length > 0
      ? factor.symbols.reduce((s, x) => s + x.tStat, 0) / factor.symbols.length
      : 0);

  return (
    <>
      <TableRow
        className="cursor-pointer"
        onClick={onToggle}
      >
        <TableCell className="pepy-value">
          <span className="inline-flex items-center gap-2">
            {expanded ? (
              <ChevronDown className="h-3 w-3 text-[var(--ink-2)]" />
            ) : (
              <ChevronRight className="h-3 w-3 text-[var(--ink-2)]" />
            )}
            {indicatorLabel(factor.name)}
          </span>
        </TableCell>
        <TableCell
          className={cn(
            'pepy-value text-right',
            isPos ? 'text-profit' : factor.direction === 'negative' ? 'text-loss' : '',
          )}
        >
          {factor.avgCorrelation >= 0 ? '+' : ''}
          {factor.avgCorrelation.toFixed(3)}
        </TableCell>
        <TableCell className="pepy-value text-right">
          {avgTStat >= 0 ? '+' : ''}
          {formatNumber(avgTStat, 2)}
        </TableCell>
        <TableCell>
          {sig ? (
            <span className="pepy-tag-green">
              <CheckCircle2 className="h-3 w-3" />
              Yes (|t|&gt;2)
            </span>
          ) : (
            <span className="pepy-tag">No</span>
          )}
        </TableCell>
        <TableCell>
          <span className={isPos ? 'pepy-tag-green' : factor.direction === 'negative' ? 'pepy-tag-red' : 'pepy-tag'}>
            {isPos ? '↑ Positive' : factor.direction === 'negative' ? '↓ Negative' : '— Neutral'}
          </span>
        </TableCell>
      </TableRow>
      {expanded && (
        <TableRow className="bg-[var(--paper-2)]/50">
          <TableCell colSpan={5} className="p-3">
            <div className="space-y-2">
              <p className="pepy-label m-0">
                Per-symbol breakdown ({factor.symbols.length} symbols)
              </p>
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-2">
                {factor.symbols.map((s) => (
                  <div
                    key={s.symbol}
                    className="edgelog-card p-2 flex flex-col gap-1"
                  >
                    <span className="pepy-label">{s.symbol}</span>
                    <span
                      className={cn(
                        'pepy-value',
                        s.correlation > 0 ? 'text-profit' : s.correlation < 0 ? 'text-loss' : '',
                      )}
                    >
                      {s.correlation >= 0 ? '+' : ''}
                      {s.correlation.toFixed(3)}
                    </span>
                    <span className="pepy-label">t={s.tStat.toFixed(2)}, n={s.nObs}</span>
                  </div>
                ))}
              </div>
            </div>
          </TableCell>
        </TableRow>
      )}
    </>
  );
}

function FactorsTable({
  factors,
  expandedName,
  onToggle,
}: {
  factors: FactorResult[];
  expandedName: string | null;
  onToggle: (name: string) => void;
}) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="pepy-label">Factor</TableHead>
          <TableHead className="pepy-label text-right">Avg Correlation</TableHead>
          <TableHead className="pepy-label text-right">t-Stat</TableHead>
          <TableHead className="pepy-label">Significant?</TableHead>
          <TableHead className="pepy-label">Direction</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {factors.map((f) => (
          <FactorRow
            key={f.name}
            factor={f}
            expanded={expandedName === f.name}
            onToggle={() =>
              onToggle(expandedName === f.name ? '' : f.name)
            }
          />
        ))}
      </TableBody>
    </Table>
  );
}

function CorrelationBars({ factors }: { factors: FactorResult[] }) {
  const maxAbs = factors.reduce(
    (m, f) => Math.max(m, Math.abs(f.avgCorrelation)),
    0,
  ) || 1;
  return (
    <div className="space-y-2.5">
      {factors.map((f) => {
        const isPos = f.avgCorrelation >= 0;
        const pct = (Math.abs(f.avgCorrelation) / maxAbs) * 100;
        return (
          <div
            key={f.name}
            className="grid grid-cols-[160px_1fr_60px] items-center gap-3"
          >
            <span className="pepy-label truncate">
              {indicatorLabel(f.name)}
            </span>
            <div className="relative h-4 bg-[var(--paper-2)] border border-[var(--rule)] rounded-sm overflow-hidden">
              {/* Center line */}
              <div className="absolute inset-y-0 left-1/2 w-px bg-[var(--rule)]" />
              <div
                className="absolute inset-y-0 transition-all"
                style={{
                  background: isPos ? 'var(--green)' : 'var(--red)',
                  [isPos ? 'left' : 'right']: '50%',
                  width: `${pct / 2}%`,
                }}
              />
            </div>
            <span
              className={cn(
                'pepy-value text-right',
                isPos ? 'text-profit' : 'text-loss',
              )}
            >
              {f.avgCorrelation >= 0 ? '+' : ''}
              {f.avgCorrelation.toFixed(3)}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function MiningSkeleton() {
  return (
    <div className="space-y-2.5">
      {Array.from({ length: 6 }).map((_, i) => (
        <div
          key={i}
          className="grid grid-cols-[160px_1fr_60px] items-center gap-3"
        >
          <Skeleton className="h-3 w-32" />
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

export function FactorMiningPanel() {
  const [symbols, setSymbols] = useState<string[]>(DEFAULT_SYMBOLS);
  const [indicators, setIndicators] = useState<FactorName[]>(
    ALL_INDICATORS.map((i) => i.id),
  );
  const [lookbackDays, setLookbackDays] = useState<number>(200);
  const [expandedName, setExpandedName] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: async (): Promise<FactorMiningResult> => {
      const res = await fetch('/api/backtest/factor-mining', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbols,
          indicators,
          lookbackDays,
        }),
      });
      const json = await res.json();
      if (!res.ok || json.error) {
        throw new Error(json.error || `Factor mining failed (HTTP ${res.status})`);
      }
      return json as FactorMiningResult;
    },
  });

  const toggleSymbol = (s: string) => {
    setSymbols((prev) =>
      prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s],
    );
  };

  const toggleIndicator = (id: FactorName) => {
    setIndicators((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const data = mutation.data;
  const isRunning = mutation.isPending;

  return (
    <div className="space-y-6">
      {/* ── Config ── */}
      <section className="edgelog-card p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Search className="h-4 w-4 text-[var(--stem)]" />
          <h3 className="pepy-heading-md m-0">Factor Mining</h3>
        </div>

        {/* Symbols */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="pepy-label">Symbols ({symbols.length} selected)</span>
            <button
              type="button"
              onClick={() =>
                setSymbols(
                  symbols.length === ALL_SYMBOLS.length ? [] : [...ALL_SYMBOLS],
                )
              }
              className="pepy-label underline"
            >
              {symbols.length === ALL_SYMBOLS.length ? 'Clear all' : 'Select all'}
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {ALL_SYMBOLS.map((s) => (
              <ChipToggle
                key={s}
                label={s}
                active={symbols.includes(s)}
                onToggle={() => toggleSymbol(s)}
              />
            ))}
          </div>
        </div>

        {/* Indicators */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="pepy-label">
              Indicators ({indicators.length} selected)
            </span>
            <button
              type="button"
              onClick={() =>
                setIndicators(
                  indicators.length === ALL_INDICATORS.length
                    ? []
                    : ALL_INDICATORS.map((i) => i.id),
                )
              }
              className="pepy-label underline"
            >
              {indicators.length === ALL_INDICATORS.length ? 'Clear all' : 'Select all'}
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {ALL_INDICATORS.map((i) => (
              <ChipToggle
                key={i.id}
                label={i.label}
                active={indicators.includes(i.id)}
                onToggle={() => toggleIndicator(i.id)}
              />
            ))}
          </div>
        </div>

        {/* Lookback slider */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="pepy-label">Lookback Days</span>
            <span className="pepy-value">{lookbackDays}</span>
          </div>
          <Slider
            value={[lookbackDays]}
            min={60}
            max={500}
            step={10}
            onValueChange={(v) => setLookbackDays(v[0] ?? 200)}
            className="w-full"
          />
        </div>

        <Button
          onClick={() => mutation.mutate()}
          disabled={isRunning || symbols.length === 0 || indicators.length === 0}
          className="w-full pepy-btn-primary"
          size="sm"
        >
          {isRunning ? (
            <>
              <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              Mining {indicators.length} factors across {symbols.length} symbols…
            </>
          ) : (
            <>
              <Search className="h-4 w-4 mr-2" />
              Run Mining
            </>
          )}
        </Button>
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
          <MiningSkeleton />
        </section>
      )}

      {/* ── Results ── */}
      {data && data.factors.length > 0 && (
        <>
          <section className="edgelog-card p-4">
            <SummaryLine result={data} />
          </section>
          <section className="edgelog-card p-5 space-y-3">
            <h4 className="pepy-label m-0">Avg correlation per factor</h4>
            <CorrelationBars factors={data.factors} />
          </section>
          <section className="edgelog-card p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="pepy-label m-0">Factor detail (click to expand)</h4>
              <span className="pepy-label">
                Significant if |t|&gt;2 (≈ p&lt;0.05)
              </span>
            </div>
            <FactorsTable
              factors={data.factors}
              expandedName={expandedName}
              onToggle={setExpandedName}
            />
          </section>
          <section className="edgelog-card p-5">
            <h4 className="pepy-label m-0 mb-2">Engine summary</h4>
            <p className="pepy-body-serif m-0">{data.summary}</p>
          </section>
        </>
      )}

      {/* ── Empty state ── */}
      {!isRunning && !data && !mutation.isError && (
        <div className="edgelog-card p-8 flex flex-col items-center text-center gap-3">
          <Search className="h-6 w-6 text-[var(--stem)]" />
          <p className="pepy-subtitle">No factor mining results yet</p>
          <p className="pepy-label">
            Select symbols + indicators above and click “Run Mining” to
            compute Spearman correlations between each factor and forward
            1-day returns.
          </p>
        </div>
      )}
    </div>
  );
}

export default FactorMiningPanel;
