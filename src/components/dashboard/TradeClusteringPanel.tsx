'use client';

// ═══════════════════════════════════════════════════════════════════════════
// TradeClusteringPanel — QuantForge / MINE group
// ═══════════════════════════════════════════════════════════════════════════
// K-means trade clustering. Takes a backtestId (defaults to the last run's
// id from the QSB store) and calls POST /api/backtest/clustering with:
//   { backtestId, k?, maxIter?, seed? }
//
// Renders:
//   • K-means cluster cards in a responsive grid (2×2 / 1×4 / 1×N).
//   • Each card: cluster ID, size (N trades), avg R-multiple, win rate,
//     total P&L, dominant features as chips ("Entry Hour: 8–10", "RSI:
//     30–40", "Direction: LONG").
//   • Best cluster highlighted with green border, worst with red border.
//   • Summary: "Cluster N is your best setup — X% win rate, avg +YR.
//     Avoid Cluster M — Z% win rate."
// ═══════════════════════════════════════════════════════════════════════════

import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Layers, Loader2, AlertTriangle, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useAppStore } from '@/lib/store';
import { cn, formatCurrency, formatNumber, formatPercent } from '@/lib/utils';

// ─── Types (mirrors src/lib/backtest/clustering.ts) ────────────────────────

interface TradeClusterCentroid {
  rMultiple: number;
  holdTime: number;
  entryHour: number;
  dayOfWeek: number;
  direction: number;
  instrument: number;
  atrAtEntry: number;
  rsiAtEntry: number;
}

interface TradeCluster {
  id: number;
  size: number;
  centroid: TradeClusterCentroid;
  avgR: number;
  winRate: number;
  pnl: number;
  dominantFeatures: { name: string; value: number }[];
}

interface TradeClusterResult {
  clusters: TradeCluster[];
  summary: string;
  totalTrades: number;
  k: number;
  iterations: number;
}

// ─── Helpers ───────────────────────────────────────────────────────────────

const DOW_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Pretty-format a feature name (k-means uses snake_case keys). */
function prettyFeatureName(raw: string): string {
  switch (raw) {
    case 'rMultiple':
      return 'R-Multiple';
    case 'holdTime':
      return 'Hold Time';
    case 'entryHour':
      return 'Entry Hour';
    case 'dayOfWeek':
      return 'Day of Week';
    case 'direction':
      return 'Direction';
    case 'instrument':
      return 'Instrument';
    case 'atrAtEntry':
      return 'ATR at Entry';
    case 'rsiAtEntry':
      return 'RSI at Entry';
    default:
      return raw
        .replace(/([A-Z])/g, ' $1')
        .replace(/^./, (c) => c.toUpperCase())
        .trim();
  }
}

/** Format the centroid value into a human-readable chip label. */
function formatFeatureValue(
  name: string,
  value: number,
): string {
  switch (name) {
    case 'entryHour': {
      // Round to the nearest 2-hour bucket centered on the value.
      const start = Math.max(0, Math.round(value) - 1);
      const end = start + 2;
      return `${start}–${end}`;
    }
    case 'dayOfWeek': {
      const idx = Math.round(value) % 7;
      return DOW_NAMES[idx] ?? String(value.toFixed(1));
    }
    case 'direction':
      return value >= 0.5 ? 'LONG' : 'SHORT';
    case 'rsiAtEntry': {
      // Bucket RSI into 10-wide ranges.
      const lo = Math.floor(value / 10) * 10;
      const hi = lo + 10;
      return `${lo}–${hi}`;
    }
    case 'rMultiple':
      return value >= 0 ? `+${value.toFixed(2)}R` : `${value.toFixed(2)}R`;
    case 'holdTime':
      return `${Math.round(value)} bars`;
    case 'atrAtEntry':
      return value.toFixed(4);
    case 'instrument':
      return `${(value * 100).toFixed(0)}%`;
    default:
      return value.toFixed(2);
  }
}

// ─── Cluster card ──────────────────────────────────────────────────────────

function ClusterCard({
  cluster,
  isBest,
  isWorst,
}: {
  cluster: TradeCluster;
  isBest: boolean;
  isWorst: boolean;
}) {
  const borderClass = isBest
    ? 'border-[var(--green)] ring-1 ring-[var(--green)]'
    : isWorst
      ? 'border-[var(--red)] ring-1 ring-[var(--red)]'
      : 'border-[var(--rule)]';

  return (
    <div
      className={cn(
        'edgelog-card p-4 flex flex-col gap-3 transition-all',
        borderClass,
      )}
    >
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="pepy-label">Cluster</span>
          <span className="pepy-value text-lg">#{cluster.id}</span>
          {isBest && <span className="pepy-tag-green">★ Best</span>}
          {isWorst && <span className="pepy-tag-red">! Worst</span>}
        </div>
        <span className="pepy-tag">{cluster.size} trades</span>
      </div>

      {/* Stats grid */}
      <div className="grid grid-cols-2 gap-x-3 gap-y-2">
        <div className="flex flex-col gap-0.5">
          <span className="pepy-label">Avg R</span>
          <span
            className={cn(
              'pepy-value',
              cluster.avgR >= 0 ? 'text-profit' : 'text-loss',
            )}
          >
            {cluster.avgR >= 0 ? '+' : ''}
            {formatNumber(cluster.avgR, 2)}R
          </span>
        </div>
        <div className="flex flex-col gap-0.5">
          <span className="pepy-label">Win Rate</span>
          <span
            className={cn(
              'pepy-value',
              cluster.winRate >= 0.5 ? 'text-profit' : 'text-loss',
            )}
          >
            {formatPercent(cluster.winRate, 1)}
          </span>
        </div>
        <div className="flex flex-col gap-0.5">
          <span className="pepy-label">Total P&L</span>
          <span
            className={cn(
              'pepy-value',
              cluster.pnl >= 0 ? 'text-profit' : 'text-loss',
            )}
          >
            {formatCurrency(cluster.pnl, 0)}
          </span>
        </div>
        <div className="flex flex-col gap-0.5">
          <span className="pepy-label">Avg Hold</span>
          <span className="pepy-value">
            {Math.round(cluster.centroid.holdTime)} bars
          </span>
        </div>
      </div>

      {/* Dominant features */}
      <div className="space-y-1.5">
        <span className="pepy-label">Dominant features</span>
        <div className="flex flex-wrap gap-1.5">
          {cluster.dominantFeatures.length === 0 ? (
            <span className="pepy-label">—</span>
          ) : (
            cluster.dominantFeatures.map((f) => (
              <span
                key={f.name}
                className={cn(
                  'pepy-tag',
                  f.value > 0 && 'border-[var(--stem)] text-[var(--stem)]',
                  f.value < 0 && 'border-[var(--loss)] text-[var(--loss)]',
                )}
                title={`Std-dev from mean: ${f.value.toFixed(2)}`}
              >
                {prettyFeatureName(f.name)}: {formatFeatureValue(
                  f.name,
                  cluster.centroid[
                    f.name as keyof TradeClusterCentroid
                  ] ?? 0,
                )}
              </span>
            ))
          )}
        </div>
      </div>

      {/* Centroid detail (compact) */}
      <details className="text-xs">
        <summary className="pepy-label cursor-pointer">
          Centroid (raw values)
        </summary>
        <div className="grid grid-cols-2 gap-x-3 gap-y-1 mt-2">
          {(Object.keys(cluster.centroid) as (keyof TradeClusterCentroid)[]).map(
            (k) => (
              <div
                key={k}
                className="flex items-center justify-between border-b border-[var(--rule)] py-0.5"
              >
                <span className="pepy-label">{prettyFeatureName(k)}</span>
                <span className="pepy-value">
                  {formatNumber(cluster.centroid[k], 3)}
                </span>
              </div>
            ),
          )}
        </div>
      </details>
    </div>
  );
}

// ─── Skeleton + error ──────────────────────────────────────────────────────

function ClustersSkeleton() {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      {Array.from({ length: 4 }).map((_, i) => (
        <Skeleton key={i} className="h-64 w-full rounded-md" />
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

export interface TradeClusteringPanelProps {
  /** Optional — overrides the last-run backtest id. */
  backtestId?: string;
}

export function TradeClusteringPanel({
  backtestId,
}: TradeClusteringPanelProps) {
  const lastBacktest = useAppStore((s) => s.backtestResult);
  const [overrideId, setOverrideId] = useState<string | undefined>(backtestId);
  const [k, setK] = useState<number>(4);

  const effectiveId = overrideId ?? backtestId ?? lastBacktest?.id ?? '';

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['backtest', 'clustering', effectiveId, k],
    enabled: !!effectiveId,
    queryFn: async () => {
      const res = await fetch('/api/backtest/clustering', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ backtestId: effectiveId, k }),
      });
      const json = await res.json();
      if (!res.ok || json.error) {
        throw new Error(json.error || `Clustering failed (HTTP ${res.status})`);
      }
      return json as TradeClusterResult;
    },
  });

  // Best (highest P&L) and worst (lowest P&L) clusters for border highlighting.
  const { bestId, worstId } = useMemo(() => {
    if (!data || data.clusters.length === 0) {
      return { bestId: -1, worstId: -1 };
    }
    const sorted = [...data.clusters].sort((a, b) => b.pnl - a.pnl);
    return {
      bestId: sorted[0].id,
      worstId: sorted[sorted.length - 1].id,
    };
  }, [data]);

  // Build the summary narrative.
  const summaryNarrative = useMemo(() => {
    if (!data || data.clusters.length === 0) return '';
    const best = data.clusters.find((c) => c.id === bestId);
    const worst = data.clusters.find((c) => c.id === worstId);
    const parts: string[] = [];
    if (best) {
      parts.push(
        `Cluster ${best.id} is your best setup — ${(best.winRate * 100).toFixed(0)}% win rate, avg ${best.avgR >= 0 ? '+' : ''}${best.avgR.toFixed(1)}R.`,
      );
    }
    if (worst && worst.id !== best?.id) {
      parts.push(
        `Avoid Cluster ${worst.id} — ${(worst.winRate * 100).toFixed(0)}% win rate.`,
      );
    }
    return parts.join(' ');
  }, [data, bestId, worstId]);

  return (
    <div className="space-y-6">
      {/* ── Header ── */}
      <section className="edgelog-card p-5 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-[var(--stem)]" />
            <h3 className="pepy-heading-md m-0">Trade Clustering</h3>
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
          {data && (
            <>
              <span className="pepy-tag-green">
                k={data.k} · {data.totalTrades} trades · {data.iterations} iters
              </span>
            </>
          )}
        </div>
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
          <div className="flex items-center gap-1.5 text-xs">
            <span className="pepy-label">k</span>
            <select
              value={k}
              onChange={(e) => setK(parseInt(e.target.value, 10))}
              className="h-8 rounded-md border border-[var(--rule)] bg-transparent px-2 text-xs font-mono text-[var(--ink)] focus:outline-none focus:border-[var(--stem)]"
            >
              {[2, 3, 4, 5, 6, 8].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {/* ── Body ── */}
      {!effectiveId ? (
        <ErrorState message="No backtest selected — run a backtest in the Backtest tab first." />
      ) : isLoading ? (
        <section className="edgelog-card p-5">
          <ClustersSkeleton />
        </section>
      ) : isError ? (
        <ErrorState
          message={error instanceof Error ? error.message : 'Unknown error'}
        />
      ) : !data || data.clusters.length === 0 ? (
        <ErrorState message="No trades recorded for this backtest — clustering needs at least a few closed trades." />
      ) : (
        <>
          {/* Summary narrative */}
          {summaryNarrative && (
            <section className="edgelog-card p-4">
              <p className="pepy-body-serif m-0">{summaryNarrative}</p>
            </section>
          )}

          {/* Cluster grid */}
          <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {data.clusters.map((c) => (
              <ClusterCard
                key={c.id}
                cluster={c}
                isBest={c.id === bestId}
                isWorst={c.id === worstId}
              />
            ))}
          </section>

          {/* Engine summary */}
          <section className="edgelog-card p-5">
            <h4 className="pepy-label m-0 mb-2">Engine summary</h4>
            <p className="pepy-body-serif m-0">{data.summary}</p>
          </section>
        </>
      )}
    </div>
  );
}

export default TradeClusteringPanel;
