"use client";

// ─────────────────────────────────────────────────────────────────────────────
// BacktestHistoryPanel
// ─────────────────────────────────────────────────────────────────────────────
// Renders the history of backtest runs for a single idea as a sortable
// comparison table. Each row = one run. Columns: Run #, Run at, Verdict,
// Strategy, Data source, Sharpe, Return %, Max DD %, Win %, Trades, Final
// equity, View button.
//
// Three additional capabilities above the table:
//   1. Sort by any column (asc/desc). Default: Run # desc (latest first).
//   2. "Trend chart" — a wide SVG line chart of Sharpe ratio over run #
//      (newest on the right) so users can see at a glance if param tweaks
//      are improving things.
//   3. "Compare 2" toggle — when enabled, each row gets a checkbox. Selecting
//      exactly 2 rows opens a side-by-side comparison dialog showing the
//      diff of every headline metric (Sharpe delta, return delta, etc.) and
//      both equity curves overlaid on one chart (EquityCurveOverlay).
//
// "View" on any row opens a run-detail modal with the full config, all
// metrics, the equity curve, and the translator notes.
//
// Fetches GET /api/quant-mind/ideas/{ideaId}/backtest?history=1 on mount and
// whenever the parent signals a new run happened (via the `refreshKey` prop).
// ─────────────────────────────────────────────────────────────────────────────

import { useState, useEffect, useMemo } from "react";
import {
  Loader2,
  RefreshCw,
  AlertCircle,
  TrendingUp,
  TrendingDown,
  Clock,
  GitCompareArrows,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Eye,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

// ── Types (mirror the GET ?history=1 response shape) ───────────────────────

interface HistoryEquityPoint {
  date: string;
  equity: number;
  drawdownPct?: number;
}

interface HistoryItem {
  id: string;
  ideaId: string;
  ideaTitle: string;
  matchedStrategy: string;
  matchConfidence: number;
  matchNotes: string;
  config: Record<string, unknown>;
  result: Record<string, unknown> | null;
  totalReturn: number;
  sharpeRatio: number;
  maxDrawdown: number; // ratio (0-1)
  winRate: number; // ratio (0-1)
  profitFactor: number;
  totalTrades: number;
  finalEquity: number;
  verdict: "passed" | "failed" | "error";
  verdictReason: string;
  engineMs: number;
  dataSource: string;
  dataProvenance: {
    source: string;
    attemptedSources: string[];
    barsFetched: number;
    fallbackReason?: string;
  } | null;
  errorMessage: string | null;
  createdAt: string;
  // Enriched fields added by the GET ?history=1 handler.
  paramOverrides: Record<string, number>;
  verdictRule: {
    totalTradesMin: number;
    sharpeRatioMin: number;
    totalReturnMin: number;
    maxDrawdownMax: number;
  };
  equityCurve: HistoryEquityPoint[];
}

interface HistoryResponse {
  items: HistoryItem[];
  verdictRule: HistoryItem["verdictRule"];
}

// ── Sorting ────────────────────────────────────────────────────────────────

type SortKey =
  | "runIndex"
  | "createdAt"
  | "verdict"
  | "matchedStrategy"
  | "dataSource"
  | "sharpeRatio"
  | "totalReturn"
  | "maxDrawdown"
  | "winRate"
  | "totalTrades"
  | "finalEquity";

type SortDir = "asc" | "desc";

interface SortState {
  key: SortKey;
  dir: SortDir;
}

const COLUMN_DEFS: { key: SortKey; label: string; className?: string }[] = [
  { key: "runIndex", label: "#", className: "w-8" },
  { key: "createdAt", label: "Run at" },
  { key: "verdict", label: "Verdict" },
  { key: "matchedStrategy", label: "Strategy" },
  { key: "dataSource", label: "Data" },
  { key: "sharpeRatio", label: "Sharpe" },
  { key: "totalReturn", label: "Return" },
  { key: "maxDrawdown", label: "Max Drawdown" },
  { key: "winRate", label: "Win %" },
  { key: "totalTrades", label: "Trades" },
  { key: "finalEquity", label: "Equity" },
];

// ── Helpers ────────────────────────────────────────────────────────────────

function fmtPct(ratio: number, digits = 1): string {
  if (!isFinite(ratio)) return "—";
  return `${(ratio * 100).toFixed(digits)}%`;
}

function fmtSignedPct(ratio: number, digits = 2): string {
  if (!isFinite(ratio)) return "—";
  const sign = ratio > 0 ? "+" : "";
  return `${sign}${ratio.toFixed(digits)}%`;
}

function fmtMoney(n: number): string {
  if (!isFinite(n)) return "—";
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(n);
  return `${sign}$${abs.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtRelativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  if (!isFinite(then)) return "—";
  const now = Date.now();
  const diffMs = now - then;
  const sec = Math.round(diffMs / 1000);
  if (sec < 60) return `${sec}s ago`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.round(hr / 24);
  if (day < 30) return `${day}d ago`;
  return new Date(iso).toLocaleDateString();
}

function fmtAbsoluteTime(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "—";
  return d.toLocaleString();
}

// Verdict badge — passed=green, failed=red, error=amber.
function verdictClasses(v: HistoryItem["verdict"]): string {
  if (v === "passed")
    return "border-emerald-500/40 text-emerald-600 dark:text-emerald-400";
  if (v === "failed")
    return "border-rose-500/40 text-rose-600 dark:text-rose-400";
  return "border-amber-500/40 text-amber-600 dark:text-amber-400";
}

// Sharpe color: green ≥1, amber 0-1, red <0.
function sharpeClasses(s: number): string {
  if (s >= 1) return "text-emerald-600 dark:text-emerald-400";
  if (s >= 0) return "text-amber-600 dark:text-amber-400";
  return "text-rose-600 dark:text-rose-400";
}

// Return % color: green >0, red <0.
function returnClasses(r: number): string {
  if (r > 0) return "text-emerald-600 dark:text-emerald-400";
  if (r < 0) return "text-rose-600 dark:text-rose-400";
  return "text-foreground";
}

// Max DD % color: green ≤10%, amber 10-25%, red >25%.
function maxDdClasses(ddRatio: number): string {
  const pct = ddRatio * 100;
  if (pct <= 10) return "text-emerald-600 dark:text-emerald-400";
  if (pct <= 25) return "text-amber-600 dark:text-amber-400";
  return "text-rose-600 dark:text-rose-400";
}

// Data source badge — mirrors DataSourceBadge in IdeasPage.
function dataSourceBadgeClasses(source: string): { label: string; cls: string } {
  const isUnavailable = source === "unavailable" || source.startsWith("unavailable");
  if (isUnavailable) {
    return {
      label: "Unavailable",
      cls: "border-rose-500/50 text-rose-600 dark:text-rose-400 bg-rose-500/10",
    };
  }
  switch (source) {
    case "mt5":
      return {
        label: "MetaTrader 5",
        cls: "border-sky-500/50 text-sky-600 dark:text-sky-400 bg-sky-500/10",
      };
    case "alpaca":
      return {
        label: "Alpaca",
        cls: "border-emerald-500/50 text-emerald-600 dark:text-emerald-400 bg-emerald-500/10",
      };
    case "yfinance":
      return {
        label: "Yahoo Finance",
        cls: "border-amber-500/50 text-amber-600 dark:text-amber-400 bg-amber-500/10",
      };
    case "synthetic":
    case "unavailable":
      return {
        label: "Unavailable",
        cls: "border-rose-500/50 text-rose-600 dark:text-rose-400 bg-rose-500/10",
      };
    default:
      return {
        label: source,
        cls: "border-border text-muted-foreground bg-muted/30",
      };
  }
}

// ── Trend chart (Sharpe over Run #) ─────────────────────────────────────────
//
// Renders a wider SVG line chart of Sharpe ratio vs run index. Run #1 is the
// latest (rightmost), run #N is the oldest (leftmost) — so the line reads
// left→right as "oldest → newest" and users can see if param tweaks are
// improving things. A horizontal zero baseline is drawn so negative Sharpes
// are obvious.

function SharpeTrendChart({ items }: { items: HistoryItem[] }) {
  // items arrive newest-first from the API; we want oldest→newest left→right
  // for the trend chart, so reverse.
  const ordered = [...items].reverse();
  const width = 480;
  const height = 120;
  const padX = 32;
  const padY = 18;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;

  if (ordered.length < 2) {
    return (
      <div className="border border-border bg-muted/20 p-3 flex items-center justify-center text-[11px] text-muted-foreground">
        Need at least 2 runs to draw a trend chart.
      </div>
    );
  }

  const sharpes = ordered.map((it) => it.sharpeRatio);
  const minS = Math.min(0, ...sharpes);
  const maxS = Math.max(0, ...sharpes);
  const rangeS = maxS - minS || 1;

  // Map (run index, sharpe) → pixel coords. runIdx 0 → leftmost x.
  const points = ordered.map((it, i) => {
    const x = padX + (i / (ordered.length - 1)) * innerW;
    // y=0 is at top, so invert: high sharpe → small y.
    const y = padY + innerH - ((it.sharpeRatio - minS) / rangeS) * innerH;
    return { x, y, sharpe: it.sharpeRatio, runNumber: ordered.length - i };
  });

  const path = points
    .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(" ");

  // Zero baseline (if 0 is within the visible range).
  const zeroY = padY + innerH - ((0 - minS) / rangeS) * innerH;
  const showZeroBaseline = zeroY >= padY && zeroY <= padY + innerH;

  const lastSharpe = sharpes[sharpes.length - 1];
  const stroke = lastSharpe >= 1 ? "#10b981" : lastSharpe >= 0 ? "#f59e0b" : "#f43f5e";

  return (
    <div className="border border-border bg-muted/20 p-3">
      <div className="flex items-center justify-between mb-1.5">
        <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
          Sharpe trend · last {ordered.length} runs
        </p>
        <p className="text-[10px] text-muted-foreground/70 font-tabular">
          oldest → newest
        </p>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        width="100%"
        height={height}
        preserveAspectRatio="none"
        style={{ display: "block" }}
        role="img"
        aria-label="Sharpe ratio trend chart across the last backtest runs"
      >
        {/* Gridlines: 4 horizontal */}
        {[0, 0.25, 0.5, 0.75, 1].map((t) => {
          const y = padY + t * innerH;
          const val = maxS - t * rangeS;
          return (
            <g key={t}>
              <line
                x1={padX}
                y1={y}
                x2={padX + innerW}
                y2={y}
                stroke="currentColor"
                strokeOpacity={0.08}
                strokeWidth={1}
              />
              <text
                x={padX - 4}
                y={y + 3}
                textAnchor="end"
                fontSize={9}
                fill="currentColor"
                fillOpacity={0.45}
                className="font-tabular"
              >
                {val.toFixed(1)}
              </text>
            </g>
          );
        })}
        {/* Zero baseline */}
        {showZeroBaseline && (
          <line
            x1={padX}
            y1={zeroY}
            x2={padX + innerW}
            y2={zeroY}
            stroke="currentColor"
            strokeOpacity={0.35}
            strokeWidth={1}
            strokeDasharray="3,3"
          />
        )}
        {/* Filled area under the line */}
        <path
          d={`${path} L${(padX + innerW).toFixed(1)},${(padY + innerH).toFixed(1)} L${padX.toFixed(1)},${(padY + innerH).toFixed(1)} Z`}
          fill={stroke}
          fillOpacity={0.06}
          stroke="none"
        />
        {/* The line itself */}
        <path
          d={path}
          fill="none"
          stroke={stroke}
          strokeWidth={1.75}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {/* Dots at each point + run-number labels */}
        {points.map((p, i) => (
          <g key={i}>
            <circle cx={p.x} cy={p.y} r={2.5} fill={stroke} />
            {(i === 0 ||
              i === points.length - 1 ||
              i === Math.floor((points.length - 1) / 2)) && (
              <text
                x={p.x}
                y={height - 4}
                textAnchor="middle"
                fontSize={9}
                fill="currentColor"
                fillOpacity={0.55}
                className="font-tabular"
              >
                #{p.runNumber}
              </text>
            )}
          </g>
        ))}
      </svg>
    </div>
  );
}

// ── EquityCurveOverlay ──────────────────────────────────────────────────────
//
// Two equity curves on the same SVG axes. X-axis is normalized to 0-100% of
// the run length so runs of different lengths can be compared. Each line is
// drawn in a different color; a legend at the top shows the two labels and
// the final equity value of each.

export interface EquityCurveOverlayProps {
  curveA: HistoryEquityPoint[];
  curveB: HistoryEquityPoint[];
  labelA: string;
  labelB: string;
  /** Optional final-equity values to show at the end of each line. */
  finalEquityA?: number;
  finalEquityB?: number;
}

const CURVE_A_COLOR = "#10b981"; // emerald-500
const CURVE_B_COLOR = "#8b5cf6"; // violet-500

export function EquityCurveOverlay({
  curveA,
  curveB,
  labelA,
  labelB,
  finalEquityA,
  finalEquityB,
}: EquityCurveOverlayProps) {
  const width = 540;
  const height = 180;
  const padX = 40;
  const padY = 20;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;

  if (curveA.length < 2 && curveB.length < 2) {
    return (
      <div className="border border-border bg-muted/20 p-3 flex items-center justify-center text-[11px] text-muted-foreground">
        Not enough equity-curve data to draw an overlay.
      </div>
    );
  }

  // Combined y-range so both curves fit on the same axis.
  const allEquities = [
    ...curveA.map((p) => p.equity),
    ...curveB.map((p) => p.equity),
  ];
  const minE = Math.min(...allEquities);
  const maxE = Math.max(...allEquities);
  const rangeE = maxE - minE || 1;

  // Normalize each curve's x-axis to 0..1 by run index, then scale to innerW.
  // A curve with N points uses x = i / (N-1) — so different-length runs
  // line up at 0% (start) and 100% (end).
  function buildPath(curve: HistoryEquityPoint[]): string {
    if (curve.length < 2) return "";
    const denom = Math.max(1, curve.length - 1);
    return curve
      .map((p, i) => {
        const x = padX + (i / denom) * innerW;
        const y = padY + innerH - ((p.equity - minE) / rangeE) * innerH;
        return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");
  }

  const pathA = buildPath(curveA);
  const pathB = buildPath(curveB);

  return (
    <div className="border border-border bg-muted/20 p-3">
      {/* Legend */}
      <div className="flex items-center gap-4 mb-2 flex-wrap">
        <div className="flex items-center gap-1.5">
          <span
            className="inline-block w-3 h-0.5"
            style={{ backgroundColor: CURVE_A_COLOR }}
          />
          <span className="text-[11px] text-foreground font-medium">
            {labelA}
          </span>
          {typeof finalEquityA === "number" && (
            <span className="text-[11px] text-muted-foreground font-tabular">
              → {fmtMoney(finalEquityA)}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <span
            className="inline-block w-3 h-0.5"
            style={{ backgroundColor: CURVE_B_COLOR }}
          />
          <span className="text-[11px] text-foreground font-medium">
            {labelB}
          </span>
          {typeof finalEquityB === "number" && (
            <span className="text-[11px] text-muted-foreground font-tabular">
              → {fmtMoney(finalEquityB)}
            </span>
          )}
        </div>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        width="100%"
        height={height}
        preserveAspectRatio="none"
        style={{ display: "block" }}
        role="img"
        aria-label={`Equity curve overlay: ${labelA} versus ${labelB}`}
      >
        {/* Y-axis gridlines + labels */}
        {[0, 0.25, 0.5, 0.75, 1].map((t) => {
          const y = padY + t * innerH;
          const val = maxE - t * rangeE;
          return (
            <g key={t}>
              <line
                x1={padX}
                y1={y}
                x2={padX + innerW}
                y2={y}
                stroke="currentColor"
                strokeOpacity={0.08}
                strokeWidth={1}
              />
              <text
                x={padX - 4}
                y={y + 3}
                textAnchor="end"
                fontSize={9}
                fill="currentColor"
                fillOpacity={0.45}
                className="font-tabular"
              >
                {fmtMoney(val)}
              </text>
            </g>
          );
        })}
        {/* X-axis labels (0% / 50% / 100% of run length) */}
        {[0, 0.5, 1].map((t) => {
          const x = padX + t * innerW;
          return (
            <text
              key={t}
              x={x}
              y={height - 4}
              textAnchor={t === 0 ? "start" : t === 1 ? "end" : "middle"}
              fontSize={9}
              fill="currentColor"
              fillOpacity={0.45}
              className="font-tabular"
            >
              {Math.round(t * 100)}%
            </text>
          );
        })}
        {/* Curve A */}
        {pathA && (
          <>
            <path
              d={`${pathA} L${(padX + innerW).toFixed(1)},${(padY + innerH).toFixed(1)} L${padX.toFixed(1)},${(padY + innerH).toFixed(1)} Z`}
              fill={CURVE_A_COLOR}
              fillOpacity={0.05}
              stroke="none"
            />
            <path
              d={pathA}
              fill="none"
              stroke={CURVE_A_COLOR}
              strokeWidth={1.75}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          </>
        )}
        {/* Curve B */}
        {pathB && (
          <path
            d={pathB}
            fill="none"
            stroke={CURVE_B_COLOR}
            strokeWidth={1.75}
            strokeDasharray="4,3"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        )}
      </svg>
      <p className="text-[10px] text-muted-foreground mt-1.5">
        X-axis normalized to 0-100% of each run&apos;s length so different-length
        runs align at start (0%) and end (100%).
      </p>
    </div>
  );
}

// ── Run detail modal (opened by the "View" button) ──────────────────────────

function RunDetailModal({
  run,
  runNumber,
  open,
  onOpenChange,
}: {
  run: HistoryItem | null;
  runNumber: number | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  if (!run || runNumber === null) return null;

  const cfg = run.config as Record<string, unknown> | null;
  const cfgParams =
    cfg && typeof cfg === "object" && "strategyParams" in cfg
      ? (cfg.strategyParams as Record<string, number> | undefined)
      : undefined;
  const verdictRule = run.verdictRule;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Clock size={16} className="text-muted-foreground" />
            Run #{runNumber} detail
          </DialogTitle>
          <DialogDescription>
            {fmtAbsoluteTime(run.createdAt)} · {run.matchedStrategy} ·{" "}
            {run.engineMs}ms engine
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {/* Verdict banner */}
          <div
            className={cn(
              "flex items-start gap-2 border p-2",
              verdictClasses(run.verdict)
            )}
          >
            {run.verdict === "passed" ? (
              <TrendingUp size={14} className="mt-0.5 shrink-0" />
            ) : run.verdict === "failed" ? (
              <TrendingDown size={14} className="mt-0.5 shrink-0" />
            ) : (
              <AlertCircle size={14} className="mt-0.5 shrink-0" />
            )}
            <div className="flex-1 min-w-0">
              <p className="text-[11px] font-medium uppercase tracking-wider">
                {run.verdict}
              </p>
              <p className="text-[11px] opacity-80 break-words mt-0.5">
                {run.verdictReason}
              </p>
            </div>
          </div>

          {/* Config grid */}
          {cfg && (
            <div className="border border-border p-2">
              <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1.5">
                Config
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-3 gap-y-1 text-[11px] font-tabular">
                <ConfigRow label="Symbol" value={String(cfg.symbol ?? "—")} />
                <ConfigRow
                  label="Timeframe"
                  value={String(cfg.timeframe ?? "—")}
                />
                <ConfigRow
                  label="Start"
                  value={String(cfg.startDate ?? "—")}
                />
                <ConfigRow label="End" value={String(cfg.endDate ?? "—")} />
                <ConfigRow
                  label="Capital"
                  value={fmtMoney(Number(cfg.initialCapital) || 0)}
                />
                <ConfigRow
                  label="Position %"
                  value={`${cfg.positionSizePct ?? "—"}%`}
                />
                <ConfigRow
                  label="Commission"
                  value={fmtMoney(Number(cfg.commissionPerTrade) || 0)}
                />
                <ConfigRow
                  label="Slippage"
                  value={`${cfg.slippagePct ?? "—"}%`}
                />
              </div>

              {/* Strategy params (resolved) */}
              {cfgParams &&
                Object.keys(cfgParams).length > 0 && (
                  <div className="mt-2 pt-2 border-t border-border">
                    <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1">
                      Strategy params (resolved)
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {Object.entries(cfgParams).map(([k, v]) => (
                        <span
                          key={k}
                          className="text-[10px] border border-border px-1.5 py-0.5 text-muted-foreground font-tabular"
                        >
                          {k}: {typeof v === "number" ? v : String(v)}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

              {/* Verdict thresholds */}
              {verdictRule && (
                <div className="mt-2 pt-2 border-t border-border">
                  <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1">
                    Pass thresholds
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    <span className="text-[10px] border border-border px-1.5 py-0.5 text-muted-foreground font-tabular">
                      trades ≥ {verdictRule.totalTradesMin}
                    </span>
                    <span className="text-[10px] border border-border px-1.5 py-0.5 text-muted-foreground font-tabular">
                      sharpe ≥ {verdictRule.sharpeRatioMin}
                    </span>
                    <span className="text-[10px] border border-border px-1.5 py-0.5 text-muted-foreground font-tabular">
                      return &gt; {verdictRule.totalReturnMin}%
                    </span>
                    <span className="text-[10px] border border-border px-1.5 py-0.5 text-muted-foreground font-tabular">
                      max Drawdown ≤ {(verdictRule.maxDrawdownMax * 100).toFixed(0)}%
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Headline metrics */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <Metric
              label="Total return"
              value={fmtSignedPct(run.totalReturn, 2)}
              good={run.totalReturn > 0}
              bad={run.totalReturn < 0}
            />
            <Metric
              label="Sharpe"
              value={run.sharpeRatio.toFixed(2)}
              good={run.sharpeRatio >= 1}
              bad={run.sharpeRatio < 0}
            />
            <Metric
              label="Max drawdown"
              value={fmtPct(run.maxDrawdown, 1)}
              bad={run.maxDrawdown > 0.25}
            />
            <Metric
              label="Win rate"
              value={fmtPct(run.winRate, 0)}
              good={run.winRate >= 0.5}
              bad={run.winRate < 0.4}
            />
            <Metric
              label="Profit factor"
              value={run.profitFactor.toFixed(2)}
              good={run.profitFactor >= 1.3}
              bad={run.profitFactor < 1}
            />
            <Metric label="Trades" value={String(run.totalTrades)} />
            <Metric
              label="Final equity"
              value={fmtMoney(run.finalEquity)}
            />
            <Metric
              label="Match conf"
              value={`${Math.round(run.matchConfidence * 100)}%`}
            />
          </div>

          {/* Equity curve (single-run, downsampled already by the API) */}
          {run.equityCurve && run.equityCurve.length > 1 && (
            <div className="border border-border p-2">
              <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1">
                Equity curve · {run.equityCurve.length} points · {run.dataSource}{" "}
                data
              </p>
              <SingleEquityCurve curve={run.equityCurve} />
            </div>
          )}

          {/* Translator notes */}
          {run.matchNotes && (
            <div className="border border-border p-2">
              <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1">
                Translator notes
              </p>
              <p className="text-[11px] text-foreground leading-relaxed">
                {run.matchNotes}
              </p>
            </div>
          )}

          {/* Error message (for error verdicts) */}
          {run.errorMessage && (
            <div className="border border-rose-500/40 bg-rose-500/5 p-2 text-xs text-rose-600 dark:text-rose-400">
              <p className="flex items-start gap-1.5">
                <AlertCircle size={12} className="mt-0.5 shrink-0" />
                <span className="break-words">{run.errorMessage}</span>
              </p>
            </div>
          )}
        </div>

        <DialogFooter>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs border border-border text-muted-foreground hover:text-foreground hover:border-foreground transition-colors"
          >
            <X size={12} />
            Close
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ConfigRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-2">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-foreground truncate">{value}</span>
    </div>
  );
}

function Metric({
  label,
  value,
  good,
  bad,
}: {
  label: string;
  value: string;
  good?: boolean;
  bad?: boolean;
}) {
  return (
    <div className="border border-border p-2">
      <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
        {label}
      </p>
      <p
        className={cn(
          "text-sm font-tabular mt-0.5",
          good
            ? "text-emerald-600 dark:text-emerald-400"
            : bad
              ? "text-rose-600 dark:text-rose-400"
              : "text-foreground"
        )}
      >
        {value}
      </p>
    </div>
  );
}

// Tiny single-curve SVG for the run-detail modal. Distinct from
// EquityCurveOverlay (which is for two curves) and from the sparkline in
// IdeasPage (which is simpler). We don't reuse the sparkline helper here
// because it returns an HTML string — we want a real JSX svg with proper
// accessibility labels and dark-mode-friendly colors.
function SingleEquityCurve({ curve }: { curve: HistoryEquityPoint[] }) {
  const width = 540;
  const height = 120;
  const padX = 40;
  const padY = 12;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;
  if (curve.length < 2) return null;
  const equities = curve.map((p) => p.equity);
  const minE = Math.min(...equities);
  const maxE = Math.max(...equities);
  const rangeE = maxE - minE || 1;
  const denom = Math.max(1, curve.length - 1);
  const path = curve
    .map((p, i) => {
      const x = padX + (i / denom) * innerW;
      const y = padY + innerH - ((p.equity - minE) / rangeE) * innerH;
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  const last = equities[equities.length - 1];
  const first = equities[0];
  const stroke = last >= first ? "#10b981" : "#f43f5e";
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width="100%"
      height={height}
      preserveAspectRatio="none"
      style={{ display: "block" }}
      role="img"
      aria-label="Equity curve for this run"
    >
      {[0, 0.5, 1].map((t) => {
        const y = padY + t * innerH;
        const val = maxE - t * rangeE;
        return (
          <g key={t}>
            <line
              x1={padX}
              y1={y}
              x2={padX + innerW}
              y2={y}
              stroke="currentColor"
              strokeOpacity={0.08}
              strokeWidth={1}
            />
            <text
              x={padX - 4}
              y={y + 3}
              textAnchor="end"
              fontSize={9}
              fill="currentColor"
              fillOpacity={0.45}
              className="font-tabular"
            >
              {fmtMoney(val)}
            </text>
          </g>
        );
      })}
      <path
        d={`${path} L${(padX + innerW).toFixed(1)},${(padY + innerH).toFixed(1)} L${padX.toFixed(1)},${(padY + innerH).toFixed(1)} Z`}
        fill={stroke}
        fillOpacity={0.08}
        stroke="none"
      />
      <path
        d={path}
        fill="none"
        stroke={stroke}
        strokeWidth={1.5}
        strokeLinejoin="round"
      />
    </svg>
  );
}

// ── Compare-2 modal ─────────────────────────────────────────────────────────

function CompareTwoModal({
  runA,
  runB,
  runNumberA,
  runNumberB,
  open,
  onOpenChange,
}: {
  runA: HistoryItem | null;
  runB: HistoryItem | null;
  runNumberA: number | null;
  runNumberB: number | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  if (!runA || !runB || runNumberA === null || runNumberB === null) return null;

  // Delta helpers (A - B). Positive delta = A better than B for that metric
  // (Sharpe higher, return higher, max DD lower, win rate higher, trades
  // higher — for max DD, a negative delta means A's drawdown is lower, which
  // is better, so we flag that case as "good" in the diff row).
  const sharpeDelta = runA.sharpeRatio - runB.sharpeRatio;
  const returnDelta = runA.totalReturn - runB.totalReturn;
  const maxDdDelta = runA.maxDrawdown - runB.maxDrawdown; // negative = better
  const winDelta = runA.winRate - runB.winRate;
  const tradesDelta = runA.totalTrades - runB.totalTrades;
  const equityDelta = runA.finalEquity - runB.finalEquity;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <GitCompareArrows size={16} className="text-muted-foreground" />
            Run #{runNumberA} vs Run #{runNumberB}
          </DialogTitle>
          <DialogDescription>
            Side-by-side comparison of two backtest runs. Deltas are computed
            as Run #{runNumberA} − Run #{runNumberB} (positive = A is higher).
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {/* Equity curve overlay */}
          <EquityCurveOverlay
            curveA={runA.equityCurve}
            curveB={runB.equityCurve}
            labelA={`Run #${runNumberA} (${runA.matchedStrategy})`}
            labelB={`Run #${runNumberB} (${runB.matchedStrategy})`}
            finalEquityA={runA.finalEquity}
            finalEquityB={runB.finalEquity}
          />

          {/* Diff table */}
          <div className="border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-[10px] uppercase tracking-widest text-muted-foreground">
                    Metric
                  </TableHead>
                  <TableHead className="text-[10px] uppercase tracking-widest text-muted-foreground">
                    Run #{runNumberA}
                  </TableHead>
                  <TableHead className="text-[10px] uppercase tracking-widest text-muted-foreground">
                    Run #{runNumberB}
                  </TableHead>
                  <TableHead className="text-[10px] uppercase tracking-widest text-muted-foreground">
                    Δ
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <CompareRow
                  label="Verdict"
                  valueA={runA.verdict}
                  valueB={runB.verdict}
                  delta=""
                  deltaCls=""
                  verdict
                />
                <CompareRow
                  label="Strategy"
                  valueA={runA.matchedStrategy}
                  valueB={runB.matchedStrategy}
                  delta=""
                  deltaCls=""
                />
                <CompareRow
                  label="Data source"
                  valueA={runA.dataSource}
                  valueB={runB.dataSource}
                  delta=""
                  deltaCls=""
                />
                <CompareRow
                  label="Sharpe"
                  valueA={runA.sharpeRatio.toFixed(2)}
                  valueB={runB.sharpeRatio.toFixed(2)}
                  delta={(sharpeDelta >= 0 ? "+" : "") + sharpeDelta.toFixed(2)}
                  deltaCls={
                    sharpeDelta > 0
                      ? "text-emerald-600 dark:text-emerald-400"
                      : sharpeDelta < 0
                        ? "text-rose-600 dark:text-rose-400"
                        : ""
                  }
                />
                <CompareRow
                  label="Total return"
                  valueA={fmtSignedPct(runA.totalReturn, 2)}
                  valueB={fmtSignedPct(runB.totalReturn, 2)}
                  delta={
                    (returnDelta >= 0 ? "+" : "") + returnDelta.toFixed(2) + "%"
                  }
                  deltaCls={
                    returnDelta > 0
                      ? "text-emerald-600 dark:text-emerald-400"
                      : returnDelta < 0
                        ? "text-rose-600 dark:text-rose-400"
                        : ""
                  }
                />
                <CompareRow
                  label="Max drawdown"
                  valueA={fmtPct(runA.maxDrawdown, 1)}
                  valueB={fmtPct(runB.maxDrawdown, 1)}
                  delta={
                    (maxDdDelta >= 0 ? "+" : "") + (maxDdDelta * 100).toFixed(1) + "%"
                  }
                  deltaCls={
                    maxDdDelta < 0
                      ? "text-emerald-600 dark:text-emerald-400"
                      : maxDdDelta > 0
                        ? "text-rose-600 dark:text-rose-400"
                        : ""
                  }
                />
                <CompareRow
                  label="Win rate"
                  valueA={fmtPct(runA.winRate, 0)}
                  valueB={fmtPct(runB.winRate, 0)}
                  delta={
                    (winDelta >= 0 ? "+" : "") + (winDelta * 100).toFixed(0) + "%"
                  }
                  deltaCls={
                    winDelta > 0
                      ? "text-emerald-600 dark:text-emerald-400"
                      : winDelta < 0
                        ? "text-rose-600 dark:text-rose-400"
                        : ""
                  }
                />
                <CompareRow
                  label="Profit factor"
                  valueA={runA.profitFactor.toFixed(2)}
                  valueB={runB.profitFactor.toFixed(2)}
                  delta={
                    (runA.profitFactor - runB.profitFactor >= 0 ? "+" : "") +
                    (runA.profitFactor - runB.profitFactor).toFixed(2)
                  }
                  deltaCls=""
                />
                <CompareRow
                  label="Total trades"
                  valueA={String(runA.totalTrades)}
                  valueB={String(runB.totalTrades)}
                  delta={(tradesDelta >= 0 ? "+" : "") + tradesDelta}
                  deltaCls=""
                />
                <CompareRow
                  label="Final equity"
                  valueA={fmtMoney(runA.finalEquity)}
                  valueB={fmtMoney(runB.finalEquity)}
                  delta={
                    (equityDelta >= 0 ? "+" : "") + fmtMoney(equityDelta)
                  }
                  deltaCls={
                    equityDelta > 0
                      ? "text-emerald-600 dark:text-emerald-400"
                      : equityDelta < 0
                        ? "text-rose-600 dark:text-rose-400"
                        : ""
                  }
                />
                <CompareRow
                  label="Engine time"
                  valueA={`${runA.engineMs}ms`}
                  valueB={`${runB.engineMs}ms`}
                  delta=""
                  deltaCls=""
                />
              </TableBody>
            </Table>
          </div>

          {/* Param diff */}
          <ParamDiffBlock
            paramsA={runA.paramOverrides}
            paramsB={runB.paramOverrides}
            runNumberA={runNumberA}
            runNumberB={runNumberB}
          />
        </div>

        <DialogFooter>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs border border-border text-muted-foreground hover:text-foreground hover:border-foreground transition-colors"
          >
            <X size={12} />
            Close
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CompareRow({
  label,
  valueA,
  valueB,
  delta,
  deltaCls,
  verdict,
}: {
  label: string;
  valueA: string;
  valueB: string;
  delta: string;
  deltaCls: string;
  verdict?: boolean;
}) {
  return (
    <TableRow>
      <TableCell className="text-[11px] text-muted-foreground">
        {label}
      </TableCell>
      <TableCell
        className={cn(
          "text-[11px] font-tabular text-foreground",
          verdict && verdictClasses(valueA as HistoryItem["verdict"])
        )}
      >
        {valueA}
      </TableCell>
      <TableCell
        className={cn(
          "text-[11px] font-tabular text-foreground",
          verdict && verdictClasses(valueB as HistoryItem["verdict"])
        )}
      >
        {valueB}
      </TableCell>
      <TableCell
        className={cn("text-[11px] font-tabular", deltaCls || "text-muted-foreground")}
      >
        {delta || "—"}
      </TableCell>
    </TableRow>
  );
}

function ParamDiffBlock({
  paramsA,
  paramsB,
  runNumberA,
  runNumberB,
}: {
  paramsA: Record<string, number>;
  paramsB: Record<string, number>;
  runNumberA: number;
  runNumberB: number;
}) {
  const allKeys = Array.from(
    new Set([...Object.keys(paramsA), ...Object.keys(paramsB)])
  ).sort();
  if (allKeys.length === 0) return null;
  return (
    <div className="border border-border p-2">
      <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1.5">
        Strategy param diff
      </p>
      <div className="flex flex-wrap gap-2">
        {allKeys.map((k) => {
          const va = paramsA[k];
          const vb = paramsB[k];
          const hasA = k in paramsA;
          const hasB = k in paramsB;
          const delta =
            hasA && hasB && typeof va === "number" && typeof vb === "number"
              ? va - vb
              : null;
          const changed = delta !== null && delta !== 0;
          return (
            <div
              key={k}
              className={cn(
                "border px-2 py-1 text-[11px] font-tabular",
                changed
                  ? "border-amber-500/40 bg-amber-500/5 text-amber-700 dark:text-amber-300"
                  : "border-border text-muted-foreground"
              )}
            >
              <span className="font-medium">{k}</span>:{" "}
              <span className="text-foreground">
                {hasA ? String(va) : "—"}
              </span>{" "}
              →{" "}
              <span className="text-foreground">
                {hasB ? String(vb) : "—"}
              </span>
              {delta !== null && (
                <span className="ml-1 opacity-70">
                  ({(delta >= 0 ? "+" : "") + delta})
                </span>
              )}
            </div>
          );
        })}
      </div>
      <p className="text-[10px] text-muted-foreground mt-1.5">
        Run #{runNumberA} → Run #{runNumberB}. Highlighted params changed
        between the two runs.
      </p>
    </div>
  );
}

// ── Main panel ──────────────────────────────────────────────────────────────

export interface BacktestHistoryPanelProps {
  ideaId: string;
  /**
   * Bumped by the parent whenever a new backtest finishes. Triggers a
   * refetch so the just-completed run appears at the top of the table.
   */
  refreshKey?: number;
}

export function BacktestHistoryPanel({
  ideaId,
  refreshKey = 0,
}: BacktestHistoryPanelProps) {
  const [items, setItems] = useState<HistoryItem[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Local refresh counter — bumped by the manual "Refresh" button so the
  // user can pull the latest runs without waiting for the parent's
  // refreshKey to change (e.g. a different tab may have run a backtest).
  const [localRefresh, setLocalRefresh] = useState(0);

  // Sort state — default: Run # desc (latest first).
  const [sort, setSort] = useState<SortState>({
    key: "runIndex",
    dir: "desc",
  });

  // Compare-2 toggle state.
  const [compareMode, setCompareMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  // View modal state.
  const [viewRunId, setViewRunId] = useState<string | null>(null);

  // Compare modal state — opens when exactly 2 are selected AND the user
  // clicks "Compare selected" (or auto-opens when 2 are selected).
  const [compareOpen, setCompareOpen] = useState(false);

  // Initial fetch + refetch on refreshKey bump or manual refresh.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(
          `/api/quant-mind/ideas/${encodeURIComponent(ideaId)}/backtest?history=1`,
          { cache: "no-store" }
        );
        if (!res.ok) {
          const errBody = await res.json().catch(() => ({}));
          throw new Error(errBody?.error || `API ${res.status}`);
        }
        const data = (await res.json()) as HistoryResponse;
        if (!cancelled) {
          setItems(data.items ?? []);
          // Clear stale selection (selected ids may no longer exist).
          setSelected((prev) => {
            if (prev.size === 0) return prev;
            const next = new Set<string>();
            for (const id of prev) {
              if ((data.items ?? []).some((it) => it.id === id)) next.add(id);
            }
            return next;
          });
        }
      } catch (e: unknown) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : "Failed to load history");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [ideaId, refreshKey, localRefresh]);

  // ── Sorting ────────────────────────────────────────────────────────────
  //
  // We attach a derived "runIndex" to each item where #1 = latest. The API
  // returns items newest-first, so the i-th item (0-based) gets runIndex
  // i+1. When the user sorts by another column, we use that column's value.
  const withRunIndex = useMemo(() => {
    if (!items) return [];
    return items.map((it, i) => ({ ...it, runIndex: i + 1 }));
  }, [items]);

  const sorted = useMemo(() => {
    const arr = [...withRunIndex];
    arr.sort((a, b) => {
      let av: unknown;
      let bv: unknown;
      if (sort.key === "runIndex") {
        av = a.runIndex;
        bv = b.runIndex;
      } else {
        av = a[sort.key as keyof HistoryItem];
        bv = b[sort.key as keyof HistoryItem];
      }
      // Numeric compare for numbers, string compare otherwise.
      let cmp: number;
      if (typeof av === "number" && typeof bv === "number") {
        cmp = av - bv;
      } else {
        cmp = String(av ?? "").localeCompare(String(bv ?? ""));
      }
      return sort.dir === "asc" ? cmp : -cmp;
    });
    return arr;
  }, [withRunIndex, sort]);

  function toggleSort(key: SortKey) {
    setSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === "asc" ? "desc" : "asc" }
        : { key, dir: key === "runIndex" ? "desc" : "asc" }
    );
  }

  function toggleSelected(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        if (next.size >= 2) {
          // Already 2 selected — replace the oldest selection with the new one.
          // (Keep the first selection, drop the second.)
          const arr = Array.from(next);
          next.clear();
          next.add(arr[0]);
        }
        next.add(id);
      }
      return next;
    });
  }

  // Auto-open compare dialog when exactly 2 are selected AND compare mode is on.
  useEffect(() => {
    if (compareMode && selected.size === 2) {
      setCompareOpen(true);
    }
  }, [compareMode, selected]);

  // Find the two selected runs for the compare modal.
  const comparePair = useMemo(() => {
    if (selected.size !== 2) return null;
    const arr = Array.from(selected);
    const a = withRunIndex.find((it) => it.id === arr[0]);
    const b = withRunIndex.find((it) => it.id === arr[1]);
    if (!a || !b) return null;
    return { a, b };
  }, [selected, withRunIndex]);

  const viewRun = useMemo(() => {
    if (!viewRunId) return null;
    return withRunIndex.find((it) => it.id === viewRunId) ?? null;
  }, [viewRunId, withRunIndex]);

  return (
    <div className="mt-3 border border-border bg-muted/30 p-3">
      {/* Header */}
      <div className="flex items-center justify-between mb-2 gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <Clock size={12} className="text-muted-foreground" />
          <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
            Backtest history
          </p>
          {items && items.length > 0 && (
            <span className="text-[10px] text-muted-foreground font-tabular">
              · {items.length} run{items.length === 1 ? "" : "s"}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setCompareMode((v) => !v);
              setSelected(new Set());
              setCompareOpen(false);
            }}
            className={cn(
              "inline-flex items-center gap-1.5 px-2 py-1 text-[11px] border transition-colors",
              compareMode
                ? "border-foreground bg-foreground text-background"
                : "border-border text-muted-foreground hover:border-foreground hover:text-foreground"
            )}
            title="Select two runs to compare side-by-side"
          >
            <GitCompareArrows size={12} />
            {compareMode ? "Cancel compare" : "Compare 2"}
          </button>
          <button
            type="button"
            onClick={() => setLocalRefresh((n) => n + 1)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-2 py-1 text-[11px] border border-border text-muted-foreground hover:border-foreground hover:text-foreground transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            title="Refresh history"
          >
            <RefreshCw size={12} className={loading ? "animate-spin" : ""} />
          </button>
        </div>
      </div>

      {/* Loading */}
      {loading && (
        <div className="flex items-center gap-2 text-[11px] text-muted-foreground py-4 justify-center">
          <Loader2 size={12} className="animate-spin" />
          Loading history…
        </div>
      )}

      {/* Error */}
      {error && !loading && (
        <div className="flex items-start gap-2 text-xs text-rose-600 dark:text-rose-400 py-2">
          <AlertCircle size={14} className="mt-0.5 shrink-0" />
          <span className="break-words">{error}</span>
        </div>
      )}

      {/* Empty state */}
      {!loading && !error && items && items.length === 0 && (
        <p className="text-[11px] text-muted-foreground py-4 text-center">
          No backtest history yet. Run a backtest to see history here.
        </p>
      )}

      {/* Body: trend chart + table */}
      {!loading && !error && items && items.length > 0 && (
        <div className="space-y-3">
          <SharpeTrendChart items={items} />

          {/* Compare-mode selection hint */}
          {compareMode && (
            <div className="border border-border bg-background/60 p-2 text-[11px] text-muted-foreground flex items-center gap-2 flex-wrap">
              <GitCompareArrows size={12} />
              {selected.size === 0 && "Select two runs below to compare."}
              {selected.size === 1 && "1 selected — pick one more."}
              {selected.size === 2 && "2 selected — opening comparison…"}
              <button
                type="button"
                onClick={() => setSelected(new Set())}
                className="ml-auto text-[10px] text-muted-foreground hover:text-foreground transition-colors"
              >
                Clear
              </button>
            </div>
          )}

          {/* Table */}
          <div className="border border-border bg-background/40">
            <Table>
              <TableHeader>
                <TableRow>
                  {compareMode && (
                    <TableHead className="w-8">
                      <span className="sr-only">Select</span>
                    </TableHead>
                  )}
                  {COLUMN_DEFS.map((col) => (
                    <SortableHead
                      key={col.key}
                      label={col.label}
                      className={col.className}
                      active={sort.key === col.key}
                      dir={sort.dir}
                      onClick={() => toggleSort(col.key)}
                    />
                  ))}
                  <TableHead className="text-right">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sorted.map((it) => {
                  const ds = dataSourceBadgeClasses(
                    it.dataProvenance?.source ?? it.dataSource ?? "unavailable"
                  );
                  const isSelected = selected.has(it.id);
                  return (
                    <TableRow
                      key={it.id}
                      data-state={isSelected ? "selected" : undefined}
                    >
                      {compareMode && (
                        <TableCell>
                          <Checkbox
                            checked={isSelected}
                            onCheckedChange={() => toggleSelected(it.id)}
                            aria-label={`Select run #${it.runIndex} for comparison`}
                          />
                        </TableCell>
                      )}
                      <TableCell className="text-[11px] font-tabular text-muted-foreground">
                        #{it.runIndex}
                      </TableCell>
                      <TableCell
                        className="text-[11px] text-muted-foreground"
                        title={fmtAbsoluteTime(it.createdAt)}
                      >
                        {fmtRelativeTime(it.createdAt)}
                      </TableCell>
                      <TableCell>
                        <span
                          className={cn(
                            "text-[10px] uppercase tracking-wider border px-1.5 py-0.5",
                            verdictClasses(it.verdict)
                          )}
                        >
                          {it.verdict}
                        </span>
                      </TableCell>
                      <TableCell className="text-[11px] text-foreground">
                        {it.matchedStrategy}
                      </TableCell>
                      <TableCell>
                        <span
                          className={cn(
                            "text-[10px] uppercase tracking-wider border px-1.5 py-0.5",
                            ds.cls
                          )}
                        >
                          {ds.label}
                        </span>
                      </TableCell>
                      <TableCell
                        className={cn(
                          "text-[11px] font-tabular",
                          sharpeClasses(it.sharpeRatio)
                        )}
                      >
                        {it.sharpeRatio.toFixed(2)}
                      </TableCell>
                      <TableCell
                        className={cn(
                          "text-[11px] font-tabular",
                          returnClasses(it.totalReturn)
                        )}
                      >
                        {fmtSignedPct(it.totalReturn, 2)}
                      </TableCell>
                      <TableCell
                        className={cn(
                          "text-[11px] font-tabular",
                          maxDdClasses(it.maxDrawdown)
                        )}
                      >
                        {fmtPct(it.maxDrawdown, 1)}
                      </TableCell>
                      <TableCell className="text-[11px] font-tabular text-foreground">
                        {fmtPct(it.winRate, 0)}
                      </TableCell>
                      <TableCell className="text-[11px] font-tabular text-foreground">
                        {it.totalTrades}
                      </TableCell>
                      <TableCell className="text-[11px] font-tabular text-foreground">
                        {fmtMoney(it.finalEquity)}
                      </TableCell>
                      <TableCell className="text-right">
                        <button
                          type="button"
                          onClick={() => setViewRunId(it.id)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[10px] border border-border text-muted-foreground hover:border-foreground hover:text-foreground transition-colors"
                        >
                          <Eye size={11} />
                          View
                        </button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>

          {/* Footer */}
          <p className="text-[10px] text-muted-foreground">
            Click a column header to sort. Default: Run # desc (latest first).
            {compareMode &&
              " Toggle Compare 2 off to hide checkboxes."}
          </p>
        </div>
      )}

      {/* Run detail modal */}
      <RunDetailModal
        run={viewRun ?? null}
        runNumber={viewRun?.runIndex ?? null}
        open={!!viewRun}
        onOpenChange={(o) => {
          if (!o) setViewRunId(null);
        }}
      />

      {/* Compare-2 modal */}
      {comparePair && (
        <CompareTwoModal
          runA={comparePair.a}
          runB={comparePair.b}
          runNumberA={comparePair.a.runIndex}
          runNumberB={comparePair.b.runIndex}
          open={compareOpen}
          onOpenChange={setCompareOpen}
        />
      )}
    </div>
  );
}

// ── Sortable column header ──────────────────────────────────────────────────

function SortableHead({
  label,
  active,
  dir,
  onClick,
  className,
}: {
  label: string;
  active: boolean;
  dir: SortDir;
  onClick: () => void;
  className?: string;
}) {
  return (
    <TableHead
      className={className}
      aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : "none"}
    >
      <button
        type="button"
        onClick={onClick}
        className={cn(
          "inline-flex items-center gap-1 text-[10px] uppercase tracking-widest",
          active ? "text-foreground" : "text-muted-foreground hover:text-foreground"
        )}
        aria-label={`Sort by ${label}${active ? ` (${dir === "asc" ? "ascending" : "descending"})` : ""}`}
      >
        {label}
        {active ? (
          dir === "asc" ? (
            <ArrowUp size={10} />
          ) : (
            <ArrowDown size={10} />
          )
        ) : (
          <ArrowUpDown size={10} className="opacity-40" />
        )}
      </button>
    </TableHead>
  );
}

// Note: `useState` and `useEffect` and `useMemo` are imported at the top of
// the file alongside the React namespace import.

export default BacktestHistoryPanel;
