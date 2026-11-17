'use client';

// ═══════════════════════════════════════════════════════════════════════════
// FeatureImportancePanel — QuantForge / MINE group
// ═══════════════════════════════════════════════════════════════════════════
// Surfaces the entry-time features that actually drove a backtest's R-multiple
// distribution. Calls POST /api/backtest/feature-importance with a backtestId
// (defaults to the last run's id from the QSB store) and renders:
//   • A summary line: "N of M features show statistical significance"
//   • A horizontal bar chart: each feature name on the left, importance bar
//     (0–100%) on the right. Bar color = direction (green = positive corr,
//     red = negative corr).
//   • A table: Feature, Correlation, p-value, Importance, Direction.
//     p-values < 0.05 are highlighted with a green pepy-tag.
//
// Loading: skeleton bar placeholders. Error: friendly "Failed to load — try
// running a backtest first" message.
// ═══════════════════════════════════════════════════════════════════════════

import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Loader2, BarChart3, AlertTriangle, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useAppStore } from '@/lib/store';
import { cn, formatNumber } from '@/lib/utils';

// ─── Types (mirrors src/lib/backtest/feature-importance.ts) ────────────────

interface FeatureImportanceEntry {
  name: string;
  correlation: number;
  direction: 'positive' | 'negative';
  pValue: number;
  importance: number;
  lowQuartileR: number;
  highQuartileR: number;
  shapLite: number;
}

interface FeatureImportanceResult {
  features: FeatureImportanceEntry[];
  summary: string;
  totalTrades: number;
}

// ─── Helpers ───────────────────────────────────────────────────────────────

/** Turn "entry_rsi_14" → "Entry RSI(14)" so the UI is human-readable. */
function prettyFeatureName(raw: string): string {
  return raw
    .replace(/^entry_/, 'Entry ')
    .replace(/_/g, ' ')
    .replace(/\b14\b/, '(14)')
    .replace(/\bof\b/g, 'of')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function pValueTag(p: number) {
  if (p < 0.05) {
    return <span className="pepy-tag-green">p={p.toFixed(3)} ✓</span>;
  }
  if (p < 0.1) {
    return <span className="pepy-tag-orange">p={p.toFixed(3)}</span>;
  }
  return <span className="pepy-tag">p={p.toFixed(3)}</span>;
}

// ─── Sub-components ────────────────────────────────────────────────────────

function SummaryLine({ result }: { result: FeatureImportanceResult }) {
  const total = result.features.length;
  const significant = result.features.filter(
    (f) => f.pValue < 0.05,
  ).length;
  const positive = result.features.filter(
    (f) => f.direction === 'positive' && f.pValue < 0.05,
  ).length;
  const negative = result.features.filter(
    (f) => f.direction === 'negative' && f.pValue < 0.05,
  ).length;

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="pepy-label">Summary</span>
      <span className="pepy-value">
        {significant} of {total} features show statistical significance
      </span>
      {positive > 0 && (
        <span className="pepy-tag-green">{positive} positive</span>
      )}
      {negative > 0 && <span className="pepy-tag-red">{negative} negative</span>}
      <span className="pepy-tag">{result.totalTrades} trades analyzed</span>
    </div>
  );
}

function ImportanceBarChart({
  features,
}: {
  features: FeatureImportanceEntry[];
}) {
  const max = features.reduce((m, f) => Math.max(m, f.importance), 0) || 1;
  return (
    <div className="space-y-2.5">
      {features.map((f) => {
        const pct = (f.importance / max) * 100;
        const isPos = f.direction === 'positive';
        return (
          <div key={f.name} className="grid grid-cols-[160px_1fr_64px] items-center gap-3">
            <span
              className="pepy-label truncate"
              title={prettyFeatureName(f.name)}
            >
              {prettyFeatureName(f.name)}
            </span>
            <div className="relative h-4 bg-[var(--paper-2)] border border-[var(--rule)] rounded-sm overflow-hidden">
              <div
                className="absolute inset-y-0 left-0 transition-all"
                style={{
                  width: `${pct}%`,
                  background: isPos ? 'var(--green)' : 'var(--red)',
                }}
              />
            </div>
            <span
              className={cn(
                'pepy-value text-right',
                isPos ? 'text-profit' : 'text-loss',
              )}
            >
              {f.importance.toFixed(0)}%
            </span>
          </div>
        );
      })}
    </div>
  );
}

function FeaturesTable({
  features,
}: {
  features: FeatureImportanceEntry[];
}) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="pepy-label">Feature</TableHead>
          <TableHead className="pepy-label text-right">Correlation</TableHead>
          <TableHead className="pepy-label text-right">p-value</TableHead>
          <TableHead className="pepy-label text-right">Importance</TableHead>
          <TableHead className="pepy-label">Direction</TableHead>
          <TableHead className="pepy-label text-right">SHAP-lite</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {features.map((f) => {
          const isPos = f.direction === 'positive';
          return (
            <TableRow key={f.name}>
              <TableCell className="pepy-value">
                {prettyFeatureName(f.name)}
              </TableCell>
              <TableCell
                className={cn(
                  'pepy-value text-right',
                  isPos ? 'text-profit' : 'text-loss',
                )}
              >
                {f.correlation >= 0 ? '+' : ''}
                {f.correlation.toFixed(3)}
              </TableCell>
              <TableCell className="text-right">{pValueTag(f.pValue)}</TableCell>
              <TableCell className="pepy-value text-right">
                {f.importance.toFixed(1)}%
              </TableCell>
              <TableCell>
                <span className={isPos ? 'pepy-tag-green' : 'pepy-tag-red'}>
                  {isPos ? '↑ Positive' : '↓ Negative'}
                </span>
              </TableCell>
              <TableCell
                className={cn(
                  'pepy-value text-right',
                  f.shapLite >= 0 ? 'text-profit' : 'text-loss',
                )}
              >
                {f.shapLite >= 0 ? '+' : ''}
                {f.shapLite.toFixed(2)}R
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

// ─── Skeleton + error states ───────────────────────────────────────────────

function ChartSkeleton() {
  return (
    <div className="space-y-2.5">
      {Array.from({ length: 8 }).map((_, i) => (
        <div
          key={i}
          className="grid grid-cols-[160px_1fr_64px] items-center gap-3"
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

export interface FeatureImportancePanelProps {
  /** Optional — overrides the last-run backtest id from the QSB store. */
  backtestId?: string;
}

export function FeatureImportancePanel({ backtestId }: FeatureImportancePanelProps) {
  const lastBacktest = useAppStore((s) => s.backtestResult);
  const [overrideId, setOverrideId] = useState<string | undefined>(backtestId);

  // Effective id: explicit prop > local override > last-run backtest id.
  const effectiveId =
    overrideId ?? backtestId ?? lastBacktest?.id ?? '';

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['backtest', 'feature-importance', effectiveId],
    enabled: !!effectiveId,
    queryFn: async () => {
      const res = await fetch('/api/backtest/feature-importance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ backtestId: effectiveId }),
      });
      const json = await res.json();
      if (!res.ok || json.error) {
        throw new Error(json.error || `Feature importance failed (HTTP ${res.status})`);
      }
      return json as FeatureImportanceResult;
    },
  });

  const topFeature = useMemo(
    () => data?.features?.[0] ?? null,
    [data],
  );

  return (
    <div className="space-y-6">
      {/* ── Header ── */}
      <section className="edgelog-card p-5 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <BarChart3 className="h-4 w-4 text-[var(--stem)]" />
            <h3 className="pepy-heading-md m-0">Feature Importance</h3>
          </div>
          <Button
            size="sm"
            variant="outline"
            className="pepy-btn-outline"
            onClick={() => refetch()}
            disabled={!effectiveId || isFetching}
          >
            {isFetching ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4" />
            )}
            Refresh
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="pepy-label">Backtest ID</span>
          {effectiveId ? (
            <span className="pepy-tag">{effectiveId.slice(0, 12)}…</span>
          ) : (
            <span className="pepy-tag-red">No backtest yet</span>
          )}
          {topFeature && (
            <span className="pepy-tag-green">
              Top: {prettyFeatureName(topFeature.name)} ({topFeature.importance.toFixed(0)}%)
            </span>
          )}
        </div>
        {/* Allow the user to manually enter a backtestId */}
        <div className="flex items-center gap-2">
          <input
            type="text"
            placeholder="Paste backtestId…"
            defaultValue={overrideId ?? ''}
            onBlur={(e) => {
              const v = e.target.value.trim();
              setOverrideId(v || undefined);
            }}
            className="flex h-8 w-full rounded-md border border-[var(--rule)] bg-transparent px-2 py-1 text-xs font-mono text-[var(--ink)] focus:outline-none focus:border-[var(--stem)]"
          />
        </div>
      </section>

      {/* ── Body ── */}
      {!effectiveId ? (
        <ErrorState message="No backtest selected — run a backtest in the Backtest tab first." />
      ) : isLoading ? (
        <section className="edgelog-card p-5 space-y-4">
          <Skeleton className="h-4 w-72" />
          <ChartSkeleton />
        </section>
      ) : isError ? (
        <ErrorState
          message={
            error instanceof Error ? error.message : 'Unknown error'
          }
        />
      ) : !data || data.features.length === 0 ? (
        <ErrorState message="No trades recorded for this backtest — feature importance needs at least a few closed trades." />
      ) : (
        <>
          {/* Summary line */}
          <section className="edgelog-card p-4">
            <SummaryLine result={data} />
          </section>

          {/* Bar chart */}
          <section className="edgelog-card p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="pepy-label m-0">Importance (|correlation| normalized)</h4>
              <div className="flex items-center gap-3 text-xs">
                <span className="flex items-center gap-1.5">
                  <span
                    className="inline-block h-2 w-2 rounded-sm"
                    style={{ background: 'var(--green)' }}
                  />
                  <span className="pepy-label">Positive</span>
                </span>
                <span className="flex items-center gap-1.5">
                  <span
                    className="inline-block h-2 w-2 rounded-sm"
                    style={{ background: 'var(--red)' }}
                  />
                  <span className="pepy-label">Negative</span>
                </span>
              </div>
            </div>
            <ImportanceBarChart features={data.features} />
          </section>

          {/* Table */}
          <section className="edgelog-card p-5 space-y-3">
            <h4 className="pepy-label m-0">Detail table</h4>
            <FeaturesTable features={data.features} />
          </section>

          {/* Summary narrative */}
          <section className="edgelog-card p-5">
            <h4 className="pepy-label m-0 mb-2">Engine summary</h4>
            <p className="pepy-body-serif m-0">{data.summary}</p>
          </section>
        </>
      )}
    </div>
  );
}

export default FeatureImportancePanel;
