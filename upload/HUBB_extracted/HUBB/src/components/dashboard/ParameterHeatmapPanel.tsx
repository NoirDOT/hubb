'use client';

// ═══════════════════════════════════════════════════════════════════════════
// ParameterHeatmapPanel — QuantForge / MINE group
// ═══════════════════════════════════════════════════════════════════════════
// Renders a 2D parameter heatmap from optimization results. The backend route
// POST /api/backtest/heatmap accepts either:
//   • { optimizationId: string } — loads QmIdeaBacktest rows by ideaId
//   • { results: OptimizationResult[] } — uses inline results directly
//
// This panel takes `optimizationId` as a prop. When absent, it falls back to
// the in-memory optimizationResults from the QSB store and submits them inline.
//
// Visuals:
//   • 2D CSS-grid heatmap — x = param1 values, y = param2 values. Cell color
//     interpolates red→yellow→green by Sharpe. Hover any cell for a tooltip
//     with Sharpe / return / drawdown / trade count.
//   • "Best parameters" badge highlighting the optimal cell (green ring).
//   • Sensitivity bars below — one per parameter, scaled by sharpeDelta.
// ═══════════════════════════════════════════════════════════════════════════

import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Loader2, Grid3x3, AlertTriangle, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useAppStore } from '@/lib/store';
import { cn, formatNumber, formatPercent } from '@/lib/utils';

// ─── Types (mirrors src/lib/backtest/heatmap.ts) ───────────────────────────

interface HeatmapCell {
  x: number;
  y: number;
  sharpe: number;
  returnPct: number;
  drawdown: number;
  trades: number;
}

interface HeatmapSensitivity {
  paramName: string;
  sharpeDelta: number;
  lowSharpe: number;
  highSharpe: number;
  numSteps: number;
}

interface HeatmapGrid {
  paramNameX: string;
  paramNameY: string;
  xLabels: number[];
  yLabels: number[];
  cells: HeatmapCell[];
  bestCell: { x: number; y: number; sharpe: number };
  sensitivities: HeatmapSensitivity[];
  sharpeRange: { min: number; max: number };
}

// ─── Color helpers ──────────────────────────────────────────────────────────

/** Linear-interpolate between three CSS-color stops (red → yellow → green). */
function sharpeColor(
  sharpe: number,
  min: number,
  max: number,
): string {
  if (!isFinite(sharpe)) return 'var(--paper-2)';
  const span = max - min;
  let t = span > 1e-9 ? (sharpe - min) / span : 0.5;
  t = Math.max(0, Math.min(1, t));
  // Red (220°) → Yellow (60°) → Green (140°).
  // Use HSL so the transition is smooth and perceptually balanced.
  // Below mid → red→yellow hue (0→60); above mid → yellow→green (60→140).
  const hue = t < 0.5 ? t * 2 * 60 : 60 + (t - 0.5) * 2 * 80;
  const sat = 65;
  const light = 38 + t * 12; // brighter when higher
  return `hsl(${hue.toFixed(1)}, ${sat}%, ${light.toFixed(1)}%)`;
}

function paramLabel(raw: string): string {
  if (!raw || raw.startsWith('__')) return '—';
  return raw
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

// ─── Sub-components ────────────────────────────────────────────────────────

interface HoverState {
  xIdx: number;
  yIdx: number;
  cell: HeatmapCell;
}

function HeatmapGrid_({
  grid,
  hover,
  setHover,
}: {
  grid: HeatmapGrid;
  hover: HoverState | null;
  setHover: (h: HoverState | null) => void;
}) {
  const { xLabels, yLabels, cells, bestCell, sharpeRange } = grid;
  if (xLabels.length === 0 || yLabels.length === 0) {
    return (
      <div className="p-8 text-center text-[var(--ink-2)]">
        No grid cells available.
      </div>
    );
  }

  // Cells are stored row-major: for yi in yLabels, for xi in xLabels.
  // Render top-to-bottom by y descending so larger y values are on top.
  const yRows = [...yLabels].reverse();

  return (
    <div className="overflow-x-auto">
      <div
        className="grid gap-[2px] min-w-[640px]"
        style={{
          gridTemplateColumns: `120px repeat(${xLabels.length}, minmax(44px, 1fr))`,
        }}
      >
        {/* Header row: empty corner + x labels */}
        <div className="pepy-label flex items-end justify-end pr-2 pb-1 text-right">
          {paramLabel(grid.paramNameY)} ↓ / {paramLabel(grid.paramNameX)} →
        </div>
        {xLabels.map((x) => (
          <div
            key={`xh-${x}`}
            className="pepy-label text-center pb-1 truncate"
            title={String(x)}
          >
            {formatNumber(x, 2)}
          </div>
        ))}

        {/* Body rows */}
        {yRows.map((y) => {
          const yIdx = yLabels.indexOf(y);
          const rowCells = xLabels.map((x) => {
            const xIdx = xLabels.indexOf(x);
            const cell = cells[yIdx * xLabels.length + xIdx];
            return { xIdx, yIdx, cell };
          });
          return (
            <RowFragment
              key={`row-${y}`}
              y={y}
              rowCells={rowCells}
              bestCell={bestCell}
              sharpeRange={sharpeRange}
              hover={hover}
              setHover={setHover}
            />
          );
        })}
      </div>
    </div>
  );
}

function RowFragment({
  y,
  rowCells,
  bestCell,
  sharpeRange,
  hover,
  setHover,
}: {
  y: number;
  rowCells: { xIdx: number; yIdx: number; cell: HeatmapCell }[];
  bestCell: { x: number; y: number; sharpe: number };
  sharpeRange: { min: number; max: number };
  hover: HoverState | null;
  setHover: (h: HoverState | null) => void;
}) {
  return (
    <>
      <div
        className="pepy-label flex items-center justify-end pr-2 truncate"
        title={String(y)}
      >
        {formatNumber(y, 2)}
      </div>
      {rowCells.map(({ xIdx, yIdx, cell }) => {
        const isBest =
          cell && cell.x === bestCell.x && cell.y === bestCell.y;
        const isHover =
          hover && hover.xIdx === xIdx && hover.yIdx === yIdx;
        return (
          <div
            key={`c-${xIdx}-${yIdx}`}
            className={cn(
              'relative h-9 flex items-center justify-center text-[10px] font-mono cursor-pointer transition-all',
              isBest && 'ring-2 ring-[var(--green)] ring-offset-1',
              isHover && 'scale-110 z-10',
            )}
            style={{
              background: cell
                ? sharpeColor(cell.sharpe, sharpeRange.min, sharpeRange.max)
                : 'var(--paper-2)',
              color: 'var(--paper)',
            }}
            onMouseEnter={() =>
              cell && setHover({ xIdx, yIdx, cell })
            }
            onMouseLeave={() => setHover(null)}
          >
            {cell && cell.sharpe !== 0 ? cell.sharpe.toFixed(1) : ''}
            {isBest && (
              <span className="absolute -top-1 -right-1 text-[8px] font-bold bg-[var(--green)] text-[var(--paper)] rounded-full px-1">
                ★
              </span>
            )}
          </div>
        );
      })}
    </>
  );
}

function HoverTooltip({ hover }: { hover: HoverState | null }) {
  if (!hover) {
    return (
      <div className="edgelog-card p-4 min-h-[88px] flex items-center justify-center text-center">
        <p className="pepy-label m-0">Hover any cell to inspect</p>
      </div>
    );
  }
  const { cell } = hover;
  return (
    <div className="edgelog-card p-4 grid grid-cols-2 gap-x-4 gap-y-2">
      <div className="flex flex-col gap-1">
        <span className="pepy-label">Sharpe</span>
        <span
          className={cn(
            'pepy-value',
            cell.sharpe >= 1
              ? 'text-profit'
              : cell.sharpe < 0
                ? 'text-loss'
                : '',
          )}
        >
          {formatNumber(cell.sharpe, 2)}
        </span>
      </div>
      <div className="flex flex-col gap-1">
        <span className="pepy-label">Return</span>
        <span className="pepy-value">{formatPercent(cell.returnPct, 1)}</span>
      </div>
      <div className="flex flex-col gap-1">
        <span className="pepy-label">Max DD</span>
        <span className="pepy-value text-loss">
          {formatPercent(cell.drawdown, 1)}
        </span>
      </div>
      <div className="flex flex-col gap-1">
        <span className="pepy-label">Trades</span>
        <span className="pepy-value">{cell.trades}</span>
      </div>
    </div>
  );
}

function BestParamsBadge({ grid }: { grid: HeatmapGrid }) {
  const { bestCell, paramNameX, paramNameY } = grid;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="pepy-tag-green">
        ★ Best {paramLabel(paramNameX)} = {formatNumber(bestCell.x, 2)}
      </span>
      <span className="pepy-tag-green">
        ★ Best {paramLabel(paramNameY)} = {formatNumber(bestCell.y, 2)}
      </span>
      <span className="pepy-tag">
        Sharpe {formatNumber(bestCell.sharpe, 2)}
      </span>
      <span className="pepy-label">
        Range: {formatNumber(grid.sharpeRange.min, 2)} → {formatNumber(grid.sharpeRange.max, 2)}
      </span>
    </div>
  );
}

function SensitivityBars({
  sensitivities,
}: {
  sensitivities: HeatmapSensitivity[];
}) {
  if (!sensitivities || sensitivities.length === 0) {
    return (
      <p className="pepy-label">
        No sensitivity data — need at least 2 distinct values per parameter.
      </p>
    );
  }
  const maxDelta = sensitivities.reduce(
    (m, s) => Math.max(m, s.sharpeDelta),
    0,
  ) || 1;
  return (
    <div className="space-y-3">
      {sensitivities.map((s) => {
        if (!s.paramName || s.paramName.startsWith('__')) return null;
        const pct = (s.sharpeDelta / maxDelta) * 100;
        return (
          <div
            key={s.paramName}
            className="grid grid-cols-[160px_1fr_80px] items-center gap-3"
          >
            <span
              className="pepy-label truncate"
              title={paramLabel(s.paramName)}
            >
              {paramLabel(s.paramName)}
            </span>
            <div className="relative h-3 bg-[var(--paper-2)] border border-[var(--rule)] rounded-sm overflow-hidden">
              <div
                className="absolute inset-y-0 left-0"
                style={{
                  width: `${pct}%`,
                  background: 'var(--stem)',
                }}
              />
            </div>
            <span className="pepy-value text-right">
              Δ{formatNumber(s.sharpeDelta, 2)} ({s.numSteps} steps)
            </span>
          </div>
        );
      })}
    </div>
  );
}

// ─── Skeleton + error ──────────────────────────────────────────────────────

function HeatmapSkeleton() {
  return (
    <div className="space-y-3">
      <Skeleton className="h-4 w-72" />
      <div
        className="grid gap-[2px]"
        style={{ gridTemplateColumns: '120px repeat(8, 1fr)' }}
      >
        {Array.from({ length: 9 * 8 }).map((_, i) => (
          <Skeleton key={i} className="h-9" />
        ))}
      </div>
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

export interface ParameterHeatmapPanelProps {
  /** Optional — ideaId to load heatmap from stored QmIdeaBacktest rows. */
  optimizationId?: string;
}

export function ParameterHeatmapPanel({
  optimizationId,
}: ParameterHeatmapPanelProps) {
  const storeResults = useAppStore((s) => s.optimizationResults);
  const selectedStrategyId = useAppStore((s) => s.selectedStrategyId);
  const [overrideId, setOverrideId] = useState<string | undefined>(
    optimizationId,
  );

  // Effective id: explicit prop > local override > selected strategy id.
  const effectiveId = overrideId ?? optimizationId ?? selectedStrategyId ?? '';

  // Inline results fallback when no optimizationId is available but the
  // QSB store has optimization results in memory.
  const inlineResults = effectiveId ? undefined : storeResults;

  const enabled = !!effectiveId || (inlineResults?.length ?? 0) > 0;

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: [
      'backtest',
      'heatmap',
      effectiveId,
      inlineResults ? 'inline' : 'byId',
      inlineResults?.length ?? 0,
    ],
    enabled,
    queryFn: async () => {
      const body: Record<string, unknown> = {};
      if (effectiveId) body.optimizationId = effectiveId;
      if (inlineResults && inlineResults.length > 0) body.results = inlineResults;
      const res = await fetch('/api/backtest/heatmap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok || json.error) {
        throw new Error(json.error || `Heatmap failed (HTTP ${res.status})`);
      }
      return json as HeatmapGrid;
    },
  });

  const [hover, setHover] = useState<HoverState | null>(null);

  const cellCount = data?.cells?.length ?? 0;
  const isEmpty = useMemo(
    () => !!data && cellCount > 0 && data.cells.every((c) => c.sharpe === 0),
    [data, cellCount],
  );

  return (
    <div className="space-y-6">
      {/* ── Header ── */}
      <section className="edgelog-card p-5 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Grid3x3 className="h-4 w-4 text-[var(--stem)]" />
            <h3 className="pepy-heading-md m-0">Parameter Heatmap</h3>
          </div>
          <Button
            size="sm"
            variant="outline"
            className="pepy-btn-outline"
            onClick={() => refetch()}
            disabled={!enabled || isFetching}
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
          <span className="pepy-label">Optimization ID</span>
          {effectiveId ? (
            <span className="pepy-tag">{effectiveId.slice(0, 16)}…</span>
          ) : inlineResults && inlineResults.length > 0 ? (
            <span className="pepy-tag-blue">
              In-memory: {inlineResults.length} results
            </span>
          ) : (
            <span className="pepy-tag-red">No optimization yet</span>
          )}
          {data && data.cells.length > 0 && (
            <span className="pepy-tag-green">
              {data.xLabels.length} × {data.yLabels.length} grid
            </span>
          )}
        </div>
        {/* Allow the user to manually enter an optimizationId (ideaId) */}
        <div className="flex items-center gap-2">
          <input
            type="text"
            placeholder="Paste optimizationId (ideaId)…"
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
      {!enabled ? (
        <ErrorState message="No optimization results available — run an optimization in the Optimize tab first." />
      ) : isLoading ? (
        <section className="edgelog-card p-5">
          <HeatmapSkeleton />
        </section>
      ) : isError ? (
        <ErrorState
          message={error instanceof Error ? error.message : 'Unknown error'}
        />
      ) : !data || data.cells.length === 0 ? (
        <ErrorState message="Heatmap returned 0 cells — the optimization results had no recognized parameter axes." />
      ) : (
        <>
          {/* Best params badge */}
          <section className="edgelog-card p-4">
            <BestParamsBadge grid={data} />
          </section>

          {/* Heatmap grid + tooltip */}
          <section className="edgelog-card p-5 space-y-4">
            <div className="grid grid-cols-1 lg:grid-cols-[1fr_240px] gap-4">
              <HeatmapGrid_
                grid={data}
                hover={hover}
                setHover={setHover}
              />
              <HoverTooltip hover={hover} />
            </div>
            {isEmpty && (
              <p className="pepy-label text-center">
                All cells returned Sharpe 0 — optimization results may be
                empty or in-progress.
              </p>
            )}
          </section>

          {/* Sensitivity bars */}
          <section className="edgelog-card p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="pepy-label m-0">
                Per-parameter Sharpe sensitivity
              </h4>
              <span className="pepy-label">
                Higher Δ = more sensitive (potential overfit)
              </span>
            </div>
            <SensitivityBars sensitivities={data.sensitivities} />
          </section>
        </>
      )}
    </div>
  );
}

export default ParameterHeatmapPanel;
