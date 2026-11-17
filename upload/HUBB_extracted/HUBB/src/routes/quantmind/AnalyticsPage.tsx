"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Loader2,
  RefreshCw,
  FileText,
  Lightbulb,
  Globe,
  FileBarChart,
  Activity,
  Target,
  LineChart,
  GitBranch,
  TrendingUp,
  Inbox,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { ExportMenu } from "@/components/quant-mind/ExportMenu";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import type {
  QmAnalytics,
  IdeaType,
  TimeHorizon,
  AssetClass,
  BacktestStatus,
} from "@/types/quant-mind";

// ─── Color helpers ──────────────────────────────────────────────────────────

const BACKTEST_STATUS_BAR_COLOR: Record<string, string> = {
  passed: "bg-emerald-500/80",
  testing: "bg-amber-500/80",
  not_tested: "bg-muted-foreground/40",
  failed: "bg-rose-500/80",
  // BATCH-QMIND-1 fix: include "error" so errored ideas render with a
  // distinct color (orange) instead of falling through to the default.
  error: "bg-orange-500/80",
};

const BACKTEST_STATUS_LABEL: Record<string, string> = {
  not_tested: "Not Tested",
  testing: "Testing",
  passed: "Passed",
  failed: "Failed",
  // BATCH-QMIND-1 fix: include "error" so the bar chart's legend + tooltip
  // show "Error" instead of the raw status string.
  error: "Error",
};

const IDEA_TYPE_LABEL: Record<string, string> = {
  strategy_hypothesis: "Strategy Hypothesis",
  market_anomaly: "Market Anomaly",
  factor_signal: "Factor Signal",
  risk_model: "Risk Model",
  execution_algo: "Execution Algo",
  market_structure: "Market Structure",
  general_insight: "General Insight",
};

const TIME_HORIZON_LABEL: Record<string, string> = {
  intraday: "Intraday",
  swing: "Swing",
  position: "Position",
};

const ASSET_CLASS_LABEL: Record<string, string> = {
  forex: "Forex",
  equities: "Equities",
  crypto: "Crypto",
  commodities: "Commodities",
  bonds: "Bonds",
};

// ─── Joined analytics types (mirror /api/quant-mind/analytics/joined) ───────

type Verdict = "passed" | "failed" | "error";

interface IdeaPerformanceRow {
  ideaId: string;
  title: string;
  ideaType: string;
  latestVerdict: Verdict;
  latestSharpe: number;
  latestTotalReturn: number;
  latestMaxDrawdown: number;
  latestRunAt: string;
  totalRuns: number;
}

interface LiveVsBacktestRow {
  tradeId: string;
  symbol: string;
  direction: string;
  netProfit: number | null;
  rMultiple: number | null;
  ideaId: string | null;
  ideaTitle: string | null;
  backtestVerdict: Verdict | null;
}

interface StrategyBreakdownRow {
  strategy: string;
  count: number;
  avgSharpe: number;
  avgReturn: number;
  passRate: number;
  avgTrades: number;
}

interface DataSourceBreakdownRow {
  source: string;
  count: number;
  avgSharpe: number;
  passRate: number;
}

interface PipelineFunnel {
  articlesCrawled: number;
  ideasExtracted: number;
  ideasBacktested: number;
  ideasPassed: number;
  ideasTradedLive: number;
}

interface JoinedAnalytics {
  idea_performance: IdeaPerformanceRow[];
  live_vs_backtest: LiveVsBacktestRow[];
  strategy_breakdown: StrategyBreakdownRow[];
  data_source_breakdown: DataSourceBreakdownRow[];
  pipeline_funnel: PipelineFunnel;
  _source: "live" | "empty";
}

// ─── Verdict badge ──────────────────────────────────────────────────────────

function VerdictBadge({ verdict }: { verdict: Verdict | null }) {
  if (!verdict) return <span className="text-[10px] text-muted-foreground">—</span>;
  const cls =
    verdict === "passed"
      ? "border-emerald-500/40 text-emerald-600 dark:text-emerald-400"
      : verdict === "failed"
        ? "border-rose-500/40 text-rose-600 dark:text-rose-400"
        : "border-amber-500/40 text-amber-600 dark:text-amber-400";
  const label = verdict === "passed" ? "Passed" : verdict === "failed" ? "Failed" : "Error";
  return (
    <span
      className={cn(
        "inline-flex items-center px-1.5 py-0.5 text-[10px] uppercase tracking-wider border",
        cls
      )}
    >
      {label}
    </span>
  );
}

function passRateColor(rate: number): string {
  if (rate >= 0.5) return "bg-emerald-500/80";
  if (rate >= 0.25) return "bg-amber-500/80";
  return "bg-rose-500/80";
}

function fmtNum(n: number | null | undefined, decimals = 2): string {
  if (n === null || n === undefined || Number.isNaN(n) || !Number.isFinite(n)) return "—";
  return n.toFixed(decimals);
}

function fmtPct(n: number, decimals = 1): string {
  return `${(n * 100).toFixed(decimals)}%`;
}

function fmtRelativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "—";
  const diff = Date.now() - then;
  if (diff < 60_000) return "just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  if (diff < 30 * 86_400_000) return `${Math.floor(diff / 86_400_000)}d ago`;
  return new Date(iso).toLocaleDateString();
}

// ─── Stat Box (large) ───────────────────────────────────────────────────────
function BigStat({
  label,
  value,
  icon,
}: {
  label: string;
  value: number;
  icon?: React.ReactNode;
}) {
  return (
    <div className="border border-border bg-card p-4">
      <div className="flex items-start justify-between mb-1">
        <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
          {label}
        </p>
        {icon && <span className="text-muted-foreground">{icon}</span>}
      </div>
      <p className="font-serif text-3xl font-tabular text-foreground">
        {value.toLocaleString()}
      </p>
    </div>
  );
}

// ─── Panel wrapper ──────────────────────────────────────────────────────────
function Panel({
  title,
  total,
  children,
  icon,
  action,
}: {
  title: string;
  total?: number;
  children: React.ReactNode;
  icon?: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="border border-border bg-card">
      <div className="px-4 py-2.5 border-b border-border bg-muted/30 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {icon && <span className="text-muted-foreground shrink-0">{icon}</span>}
          <p className="text-[10px] uppercase tracking-widest text-muted-foreground truncate">
            {title}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {action}
          {typeof total === "number" && (
            <span className="text-[11px] text-muted-foreground font-tabular">{total}</span>
          )}
        </div>
      </div>
      <div className="p-4">{children}</div>
    </div>
  );
}

// ─── Horizontal bar row ─────────────────────────────────────────────────────
function BarRow({
  label,
  count,
  total,
  barClass,
  showPct = false,
}: {
  label: string;
  count: number;
  total: number;
  barClass?: string;
  showPct?: boolean;
}) {
  const pct = total > 0 ? (count / total) * 100 : 0;
  const barColor = barClass || "bg-foreground/80";
  return (
    <div className="flex items-center gap-3 py-1.5">
      <div className="w-32 sm:w-40 text-xs text-foreground truncate">{label}</div>
      <div className="flex-1 h-3 border border-border bg-background relative overflow-hidden">
        <div
          className={cn("h-full transition-all", barColor)}
          style={{ width: `${Math.max(pct, count > 0 ? 2 : 0)}%` }}
        />
      </div>
      <div className="w-14 text-right">
        <span className="text-xs font-tabular text-foreground">{count}</span>
        {showPct && (
          <span className="text-[10px] text-muted-foreground ml-1 font-tabular">
            {pct.toFixed(0)}%
          </span>
        )}
      </div>
    </div>
  );
}

// ─── Top Performers table ───────────────────────────────────────────────────

function TopPerformersTable({ rows }: { rows: IdeaPerformanceRow[] }) {
  const top = rows.slice(0, 10);
  return (
    <div className="border border-border">
      <Table>
        <TableHeader>
          <TableRow className="bg-muted/30 hover:bg-muted/30">
            <TableHead className="h-8 text-[10px] uppercase tracking-widest text-muted-foreground">
              #
            </TableHead>
            <TableHead className="h-8 text-[10px] uppercase tracking-widest text-muted-foreground">
              Idea
            </TableHead>
            <TableHead className="h-8 text-[10px] uppercase tracking-widest text-muted-foreground">
              Verdict
            </TableHead>
            <TableHead className="h-8 text-right text-[10px] uppercase tracking-widest text-muted-foreground">
              Sharpe
            </TableHead>
            <TableHead className="h-8 text-right text-[10px] uppercase tracking-widest text-muted-foreground">
              Return
            </TableHead>
            <TableHead className="h-8 text-right text-[10px] uppercase tracking-widest text-muted-foreground">
              Max Drawdown
            </TableHead>
            <TableHead className="h-8 text-right text-[10px] uppercase tracking-widest text-muted-foreground">
              Runs
            </TableHead>
            <TableHead className="h-8 text-right text-[10px] uppercase tracking-widest text-muted-foreground">
              Last run
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {top.map((r, i) => (
            <TableRow key={r.ideaId}>
              <TableCell className="font-tabular text-xs text-muted-foreground">
                {i + 1}
              </TableCell>
              <TableCell className="max-w-[280px]">
                <div className="text-sm text-foreground truncate" title={r.title}>
                  {r.title}
                </div>
                <div className="text-[10px] text-muted-foreground font-serif truncate">
                  {r.ideaId} ·{" "}
                  {IDEA_TYPE_LABEL[r.ideaType as IdeaType] || r.ideaType}
                </div>
              </TableCell>
              <TableCell>
                <VerdictBadge verdict={r.latestVerdict} />
              </TableCell>
              <TableCell
                className={cn(
                  "text-right font-tabular text-sm",
                  r.latestSharpe >= 0.5
                    ? "text-emerald-600 dark:text-emerald-400"
                    : r.latestSharpe >= 0
                      ? "text-foreground"
                      : "text-rose-600 dark:text-rose-400"
                )}
              >
                {fmtNum(r.latestSharpe, 2)}
              </TableCell>
              <TableCell
                className={cn(
                  "text-right font-tabular text-sm",
                  r.latestTotalReturn > 0
                    ? "text-emerald-600 dark:text-emerald-400"
                    : r.latestTotalReturn < 0
                      ? "text-rose-600 dark:text-rose-400"
                      : "text-foreground"
                )}
              >
                {fmtPct(r.latestTotalReturn, 2)}
              </TableCell>
              <TableCell className="text-right font-tabular text-sm text-foreground">
                {fmtPct(r.latestMaxDrawdown, 1)}
              </TableCell>
              <TableCell className="text-right font-tabular text-sm text-foreground">
                {r.totalRuns}
              </TableCell>
              <TableCell className="text-right font-tabular text-xs text-muted-foreground">
                {fmtRelativeTime(r.latestRunAt)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

// ─── Live vs Backtest scatter plot ──────────────────────────────────────────
//
// SVG 600×400. X-axis = backtest latestSharpe (looked up per ideaId from
// idea_performance), Y-axis = live trade rMultiple. Each dot is a trade
// that was matched to an idea via Trade.setup. Hover tooltip shows the
// idea title + the (Sharpe, R) coordinates.

function LiveVsBacktestScatter({
  liveRows,
  ideaPerf,
}: {
  liveRows: LiveVsBacktestRow[];
  ideaPerf: IdeaPerformanceRow[];
}) {
  // Hover state — must be declared BEFORE any early return so React's
  // rules-of-hooks invariant holds (hooks called in the same order every
  // render).
  const [hover, setHover] = useState<number | null>(null);

  // Build the matched-points dataset: only live trades with an ideaId +
  // a non-null rMultiple, joined to idea_performance for backtest Sharpe.
  const sharpeById = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of ideaPerf) m.set(p.ideaId, p.latestSharpe);
    return m;
  }, [ideaPerf]);

  const points = useMemo(() => {
    const out: {
      tradeId: string;
      symbol: string;
      direction: string;
      rMultiple: number;
      backtestSharpe: number;
      ideaId: string;
      ideaTitle: string | null;
      verdict: Verdict | null;
    }[] = [];
    for (const t of liveRows) {
      if (!t.ideaId) continue;
      if (t.rMultiple === null || t.rMultiple === undefined) continue;
      const sharpe = sharpeById.get(t.ideaId);
      if (sharpe === undefined) continue;
      out.push({
        tradeId: t.tradeId,
        symbol: t.symbol,
        direction: t.direction,
        rMultiple: t.rMultiple,
        backtestSharpe: sharpe,
        ideaId: t.ideaId,
        ideaTitle: t.ideaTitle,
        verdict: t.backtestVerdict,
      });
    }
    return out;
  }, [liveRows, sharpeById]);

  if (points.length === 0) {
    return (
      <div className="border border-dashed border-border bg-muted/20 px-4 py-8 text-center">
        <Inbox size={20} className="mx-auto mb-2 text-muted-foreground" />
        <p className="text-sm text-foreground mb-1">
          No live trades linked to ideas yet
        </p>
        <p className="text-xs text-muted-foreground">
          Link trades to ideas via the <code className="font-serif">Trade.setup</code>{" "}
          field in EdgeLog — set it to the idea id or include the idea title.
        </p>
      </div>
    );
  }

  // SVG layout: 600×400 viewBox. Padding: left 50 (y-axis labels), right 20,
  // top 20, bottom 40 (x-axis labels). Plot area = 530×340.
  const W = 600;
  const H = 400;
  const PAD_L = 50;
  const PAD_R = 20;
  const PAD_T = 20;
  const PAD_B = 40;
  const plotW = W - PAD_L - PAD_R;
  const plotH = H - PAD_T - PAD_B;

  // Compute axis ranges. We want to always include 0 on both axes so the
  // quadrant (positive backtest Sharpe + positive live R) is visible.
  const xs = points.map((p) => p.backtestSharpe);
  const ys = points.map((p) => p.rMultiple);
  const xMin = Math.min(0, ...xs);
  const xMax = Math.max(0, ...xs, 1);
  const yMin = Math.min(0, ...ys);
  const yMax = Math.max(0, ...ys, 1);
  // Avoid zero-range (single point at origin) blowing up the scale.
  const xRange = xMax - xMin || 1;
  const yRange = yMax - yMin || 1;
  // Padding around data so dots don't sit on the axes.
  const xPad = xRange * 0.08;
  const yPad = yRange * 0.08;
  const xLo = xMin - xPad;
  const xHi = xMax + xPad;
  const yLo = yMin - yPad;
  const yHi = yMax + yPad;

  const scaleX = (x: number) =>
    PAD_L + ((x - xLo) / (xHi - xLo)) * plotW;
  const scaleY = (y: number) =>
    PAD_T + (1 - (y - yLo) / (yHi - yLo)) * plotH;

  // X-axis ticks: 5 evenly spaced.
  const xTicks = Array.from({ length: 5 }, (_, i) => {
    const v = xLo + (i * (xHi - xLo)) / 4;
    return { v, x: scaleX(v) };
  });
  const yTicks = Array.from({ length: 5 }, (_, i) => {
    const v = yLo + (i * (yHi - yLo)) / 4;
    return { v, y: scaleY(v) };
  });

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-auto max-h-[420px]"
        role="img"
        aria-label="Live trade R-multiple vs backtest Sharpe scatter plot"
      >
        {/* plot frame */}
        <rect
          x={PAD_L}
          y={PAD_T}
          width={plotW}
          height={plotH}
          fill="none"
          stroke="currentColor"
          strokeOpacity={0.15}
          className="text-foreground"
        />
        {/* zero lines */}
        {xMin <= 0 && xMax >= 0 && (
          <line
            x1={scaleX(0)}
            y1={PAD_T}
            x2={scaleX(0)}
            y2={PAD_T + plotH}
            stroke="currentColor"
            strokeOpacity={0.25}
            strokeDasharray="3 3"
            className="text-foreground"
          />
        )}
        {yMin <= 0 && yMax >= 0 && (
          <line
            x1={PAD_L}
            y1={scaleY(0)}
            x2={PAD_L + plotW}
            y2={scaleY(0)}
            stroke="currentColor"
            strokeOpacity={0.25}
            strokeDasharray="3 3"
            className="text-foreground"
          />
        )}
        {/* y-axis ticks + labels */}
        {yTicks.map((t, i) => (
          <g key={`y-${i}`}>
            <line
              x1={PAD_L - 4}
              y1={t.y}
              x2={PAD_L}
              y2={t.y}
              stroke="currentColor"
              strokeOpacity={0.4}
              className="text-muted-foreground"
            />
            <text
              x={PAD_L - 8}
              y={t.y}
              textAnchor="end"
              dominantBaseline="middle"
              className="fill-muted-foreground"
              fontSize={10}
            >
              {t.v.toFixed(1)}
            </text>
          </g>
        ))}
        {/* x-axis ticks + labels */}
        {xTicks.map((t, i) => (
          <g key={`x-${i}`}>
            <line
              x1={t.x}
              y1={PAD_T + plotH}
              x2={t.x}
              y2={PAD_T + plotH + 4}
              stroke="currentColor"
              strokeOpacity={0.4}
              className="text-muted-foreground"
            />
            <text
              x={t.x}
              y={PAD_T + plotH + 16}
              textAnchor="middle"
              className="fill-muted-foreground"
              fontSize={10}
            >
              {t.v.toFixed(2)}
            </text>
          </g>
        ))}
        {/* axis titles */}
        <text
          x={PAD_L + plotW / 2}
          y={H - 4}
          textAnchor="middle"
          className="fill-muted-foreground"
          fontSize={10}
          fontWeight={600}
        >
          Backtest Sharpe →
        </text>
        <text
          x={12}
          y={PAD_T + plotH / 2}
          textAnchor="middle"
          className="fill-muted-foreground"
          fontSize={10}
          fontWeight={600}
          transform={`rotate(-90 12 ${PAD_T + plotH / 2})`}
        >
          Live R-multiple →
        </text>
        {/* dots */}
        {points.map((p, i) => {
          const cx = scaleX(p.backtestSharpe);
          const cy = scaleY(p.rMultiple);
          const fill =
            p.verdict === "passed"
              ? "rgb(16 185 129)"
              : p.verdict === "failed"
                ? "rgb(244 63 94)"
                : "rgb(245 158 11)";
          const isHover = hover === i;
          return (
            <g key={p.tradeId}>
              <circle
                cx={cx}
                cy={cy}
                r={isHover ? 6 : 4}
                fill={fill}
                fillOpacity={isHover ? 1 : 0.75}
                stroke={isHover ? "white" : "none"}
                strokeWidth={isHover ? 1.5 : 0}
                className="cursor-pointer"
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
              />
              {isHover && (
                <g pointerEvents="none">
                  <line
                    x1={cx}
                    y1={cy}
                    x2={cx}
                    y2={PAD_T + plotH}
                    stroke="currentColor"
                    strokeOpacity={0.4}
                    strokeDasharray="2 2"
                    className="text-foreground"
                  />
                  <line
                    x1={cx}
                    y1={cy}
                    x2={PAD_L}
                    y2={cy}
                    stroke="currentColor"
                    strokeOpacity={0.4}
                    strokeDasharray="2 2"
                    className="text-foreground"
                  />
                </g>
              )}
            </g>
          );
        })}
      </svg>
      {/* hover tooltip */}
      {hover !== null && points[hover] && (
        <div className="absolute top-2 right-2 max-w-[260px] border border-border bg-popover px-3 py-2 shadow-sm">
          <p className="text-xs text-foreground font-medium truncate">
            {points[hover].ideaTitle || points[hover].ideaId}
          </p>
          <p className="text-[10px] text-muted-foreground font-serif mt-0.5">
            {points[hover].symbol} · {points[hover].direction.toUpperCase()}
          </p>
          <div className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-0.5 text-[11px]">
            <span className="text-muted-foreground">Backtest Sharpe</span>
            <span className="font-tabular text-right text-foreground">
              {points[hover].backtestSharpe.toFixed(3)}
            </span>
            <span className="text-muted-foreground">Live R-multiple</span>
            <span className="font-tabular text-right text-foreground">
              {points[hover].rMultiple.toFixed(2)}R
            </span>
            <span className="text-muted-foreground">Backtest verdict</span>
            <span className="text-right">
              <VerdictBadge verdict={points[hover].verdict} />
            </span>
          </div>
        </div>
      )}
      <p className="text-[10px] text-muted-foreground mt-2">
        {points.length} trade{points.length === 1 ? "" : "s"} matched to ideas. Hover a
        dot for details. Green = passed backtest, red = failed, amber = error.
      </p>
    </div>
  );
}

// ─── Strategy breakdown bars ────────────────────────────────────────────────
//
// Horizontal bars: avg Sharpe per strategy. Bar color encodes pass rate
// (≥50% emerald, ≥25% amber, else rose). Numeric Sharpe + pass-rate label
// on the right.

function StrategyBreakdownBars({ rows }: { rows: StrategyBreakdownRow[] }) {
  if (rows.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        No backtest runs to aggregate yet.
      </p>
    );
  }
  const maxAbsSharpe = Math.max(0.5, ...rows.map((r) => Math.abs(r.avgSharpe)));
  return (
    <div className="space-y-2.5">
      {rows.map((r) => {
        const isPositive = r.avgSharpe >= 0;
        const widthPct = (Math.abs(r.avgSharpe) / maxAbsSharpe) * 50; // half-width for signed bars
        return (
          <div key={r.strategy} className="flex items-center gap-3">
            <div className="w-40 text-xs text-foreground truncate" title={r.strategy}>
              {r.strategy}
            </div>
            <div className="flex-1 h-5 relative flex items-center">
              {/* center axis */}
              <div className="absolute left-1/2 top-0 bottom-0 w-px bg-border" />
              {/* bar (right = positive, left = negative) */}
              <div
                className={cn(
                  "absolute top-1/2 -translate-y-1/2 h-3 transition-all",
                  passRateColor(r.passRate)
                )}
                style={{
                  width: `${widthPct}%`,
                  left: isPositive ? "50%" : `${50 - widthPct}%`,
                }}
              />
            </div>
            <div className="w-32 text-right shrink-0">
              <span
                className={cn(
                  "text-xs font-tabular",
                  isPositive
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-rose-600 dark:text-rose-400"
                )}
              >
                {r.avgSharpe.toFixed(2)}
              </span>
              <span className="text-[10px] text-muted-foreground ml-2 font-tabular">
                {r.count}r · {fmtPct(r.passRate, 0)} pass
              </span>
            </div>
          </div>
        );
      })}
      <p className="text-[10px] text-muted-foreground pt-1">
        Bar extends right (positive Sharpe) or left (negative) from the center.
        Color encodes pass rate: green ≥50%, amber ≥25%, red &lt;25%.
      </p>
    </div>
  );
}

// ─── Data source breakdown table ────────────────────────────────────────────

function DataSourceTable({ rows }: { rows: DataSourceBreakdownRow[] }) {
  if (rows.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        No backtest runs to aggregate yet.
      </p>
    );
  }
  return (
    <div className="border border-border">
      <Table>
        <TableHeader>
          <TableRow className="bg-muted/30 hover:bg-muted/30">
            <TableHead className="h-8 text-[10px] uppercase tracking-widest text-muted-foreground">
              Source
            </TableHead>
            <TableHead className="h-8 text-right text-[10px] uppercase tracking-widest text-muted-foreground">
              Runs
            </TableHead>
            <TableHead className="h-8 text-right text-[10px] uppercase tracking-widest text-muted-foreground">
              Avg Sharpe
            </TableHead>
            <TableHead className="h-8 text-right text-[10px] uppercase tracking-widest text-muted-foreground">
              Pass rate
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.source}>
              <TableCell className="text-sm text-foreground font-serif">
                {r.source}
              </TableCell>
              <TableCell className="text-right font-tabular text-sm text-foreground">
                {r.count}
              </TableCell>
              <TableCell
                className={cn(
                  "text-right font-tabular text-sm",
                  r.avgSharpe >= 0.5
                    ? "text-emerald-600 dark:text-emerald-400"
                    : r.avgSharpe >= 0
                      ? "text-foreground"
                      : "text-rose-600 dark:text-rose-400"
                )}
              >
                {fmtNum(r.avgSharpe, 2)}
              </TableCell>
              <TableCell className="text-right">
                <div className="flex items-center justify-end gap-2">
                  <div className="w-16 h-2 border border-border bg-background relative overflow-hidden">
                    <div
                      className={cn("h-full", passRateColor(r.passRate))}
                      style={{ width: `${r.passRate * 100}%` }}
                    />
                  </div>
                  <span className="text-xs font-tabular text-foreground w-10 text-right">
                    {fmtPct(r.passRate, 0)}
                  </span>
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

// ─── Pipeline funnel ────────────────────────────────────────────────────────
//
// Vertical funnel: each stage is a centered horizontal bar whose width is
// proportional to its count relative to the previous stage's width (or the
// first stage's count, whichever is larger). Drop-off % shown between stages.

interface FunnelStage {
  label: string;
  count: number;
  icon: React.ReactNode;
}

function PipelineFunnelView({ funnel }: { funnel: PipelineFunnel }) {
  const stages: FunnelStage[] = [
    {
      label: "Articles crawled",
      count: funnel.articlesCrawled,
      icon: <FileText size={12} />,
    },
    {
      label: "Ideas extracted",
      count: funnel.ideasExtracted,
      icon: <Lightbulb size={12} />,
    },
    {
      label: "Ideas backtested",
      count: funnel.ideasBacktested,
      icon: <Activity size={12} />,
    },
    {
      label: "Ideas passed",
      count: funnel.ideasPassed,
      icon: <Target size={12} />,
    },
    {
      label: "Ideas traded live",
      count: funnel.ideasTradedLive,
      icon: <TrendingUp size={12} />,
    },
  ];

  const max = Math.max(1, ...stages.map((s) => s.count));

  return (
    <div className="space-y-1">
      {stages.map((s, i) => {
        const widthPct = Math.max(4, (s.count / max) * 100);
        const prev = i > 0 ? stages[i - 1].count : null;
        const dropoff =
          prev !== null && prev > 0
            ? ((prev - s.count) / prev) * 100
            : null;
        return (
          <div key={s.label}>
            {dropoff !== null && dropoff > 0 && (
              <div className="flex items-center gap-2 pl-2 text-[10px] text-muted-foreground py-0.5">
                <span>↓</span>
                <span>
                  {dropoff.toFixed(0)}% drop-off · {prev! - s.count} lost
                </span>
              </div>
            )}
            <div className="flex items-center gap-3 py-1">
              <div className="w-40 text-xs text-foreground flex items-center gap-1.5">
                <span className="text-muted-foreground">{s.icon}</span>
                <span className="truncate">{s.label}</span>
              </div>
              <div className="flex-1 h-6 relative">
                <div
                  className={cn(
                    "h-full transition-all flex items-center justify-end pr-2",
                    i === 0
                      ? "bg-foreground/80"
                      : i === stages.length - 1
                        ? "bg-emerald-500/80"
                        : "bg-foreground/60"
                  )}
                  style={{ width: `${widthPct}%` }}
                >
                  <span className="text-[10px] text-background font-tabular font-medium">
                    {s.count.toLocaleString()}
                  </span>
                </div>
              </div>
              <div className="w-12 text-right text-[10px] text-muted-foreground font-tabular">
                {max > 0 ? ((s.count / stages[0].count) * 100).toFixed(0) : "0"}%
              </div>
            </div>
          </div>
        );
      })}
      <p className="text-[10px] text-muted-foreground pt-2">
        Each stage is sized relative to the widest. Drop-off shows how many
        items were lost between consecutive stages.
      </p>
    </div>
  );
}

// ─── Page ───────────────────────────────────────────────────────────────────
type AnalyticsResponse = QmAnalytics;

export function AnalyticsPage() {
  const { toast } = useToast();
  const [analytics, setAnalytics] = useState<QmAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Joined analytics (Performance tab) state.
  const [joined, setJoined] = useState<JoinedAnalytics | null>(null);
  const [joinedLoading, setJoinedLoading] = useState(false);
  const [joinedError, setJoinedError] = useState<string | null>(null);
  const [tab, setTab] = useState<"overview" | "performance">("overview");
  const joinedLoadedOnce = useRef(false);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/quant-mind/analytics");
      if (!res.ok) throw new Error(`API ${res.status}`);
      const data: AnalyticsResponse = await res.json();
      setAnalytics(data);
    } catch (e: unknown) {
      setError((e instanceof Error ? e.message : String(e)) || "Failed to load analytics");
    } finally {
      setLoading(false);
    }
  }

  async function loadJoined() {
    setJoinedLoading(true);
    setJoinedError(null);
    try {
      const res = await fetch("/api/quant-mind/analytics/joined");
      if (!res.ok) throw new Error(`API ${res.status}`);
      const data: JoinedAnalytics = await res.json();
      setJoined(data);
      joinedLoadedOnce.current = true;
    } catch (e: unknown) {
      setJoinedError((e instanceof Error ? e.message : String(e)) || "Failed to load joined analytics");
      toast({
        title: "Joined analytics refresh failed",
        description: (e instanceof Error ? e.message : String(e)) || "Unknown error",
        variant: "destructive",
      });
    } finally {
      setJoinedLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  // Lazy-load joined analytics the first time the user switches to the
  // Performance tab. Subsequent switches reuse the cached data; the refresh
  // button re-fetches on demand. We intentionally only depend on `tab` —
  // adding loadJoined/joinedLoading would cause infinite re-runs since
  // loadJoined is recreated every render.
  useEffect(() => {
    if (tab === "performance" && !joinedLoadedOnce.current && !joinedLoading) {
      loadJoined();
    }
  }, [tab]);

  // Sorted idea type entries (descending count)
  const sortedIdeaTypes = useMemo(() => {
    if (!analytics) return [];
    const entries = Object.entries(analytics.by_idea_type ?? {}) as [IdeaType, number][];
    return entries.sort((a, b) => b[1] - a[1]);
  }, [analytics]);

  const totalIdeasByType = useMemo(
    () => sortedIdeaTypes.reduce((sum, [, n]) => sum + n, 0),
    [sortedIdeaTypes]
  );

  const confidenceBuckets = useMemo(() => {
    if (!analytics) return [] as { label: string; count: number }[];
    const b = analytics.by_confidence_bucket ?? {};
    return [
      { label: "High (>0.7)", count: b.high_gt_0_7 ?? 0 },
      { label: "Medium (0.4-0.7)", count: b.medium_0_4_to_0_7 ?? 0 },
      { label: "Low (<0.4)", count: b.low_lt_0_4 ?? 0 },
    ];
  }, [analytics]);

  const confidenceTotal = useMemo(
    () => confidenceBuckets.reduce((s, b) => s + b.count, 0),
    [confidenceBuckets]
  );

  const horizonRows = useMemo(() => {
    if (!analytics) return [] as { label: string; count: number }[];
    const h = analytics.by_time_horizon ?? {};
    return [
      { label: TIME_HORIZON_LABEL.intraday, count: h.intraday ?? 0 },
      { label: TIME_HORIZON_LABEL.swing, count: h.swing ?? 0 },
      { label: TIME_HORIZON_LABEL.position, count: h.position ?? 0 },
    ];
  }, [analytics]);

  const horizonTotal = useMemo(
    () => horizonRows.reduce((s, r) => s + r.count, 0),
    [horizonRows]
  );

  const assetRows = useMemo(() => {
    if (!analytics) return [] as { label: string; count: number }[];
    const a = analytics.by_asset_class ?? {};
    const order: AssetClass[] = ["forex", "equities", "crypto", "commodities", "bonds"];
    return order.map((ac) => ({ label: ASSET_CLASS_LABEL[ac], count: a[ac] ?? 0 }));
  }, [analytics]);

  const assetTotal = useMemo(
    () => assetRows.reduce((s, r) => s + r.count, 0),
    [assetRows]
  );

  const backtestRows = useMemo(() => {
    if (!analytics) return [] as { label: string; count: number; status: BacktestStatus }[];
    const b = analytics.by_backtest_status ?? {};
    const order: BacktestStatus[] = ["not_tested", "testing", "passed", "failed"];
    return order.map((s) => ({
      label: BACKTEST_STATUS_LABEL[s],
      count: b[s] ?? 0,
      status: s,
    }));
  }, [analytics]);

  const backtestTotal = useMemo(
    () => backtestRows.reduce((s, r) => s + r.count, 0),
    [backtestRows]
  );

  const topSources = analytics?.top_sources_by_article_count || [];

  // Has any backtest data? Used to gate the Performance section.
  const hasBacktests =
    (joined?.idea_performance.length ?? 0) > 0 ||
    (joined?.strategy_breakdown.length ?? 0) > 0;

  return (
    <div className="p-6 max-w-6xl">
      {/* Header */}
      <div className="mb-6">
        <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
          Quant Mind
        </p>
        <h1 className="font-serif text-display-md text-foreground">Analytics</h1>
        <p className="text-muted-foreground text-sm mt-1">
          Aggregate statistics across crawled articles, extracted ideas, and research reports
        </p>
      </div>

      {/* Data source badge */}
      <div className="mb-4 flex justify-end gap-2">
        <ExportMenu
          triggerLabel="Export"
          heading="Bulk export"
          items={[
            {
              label: "Weekly Report (PDF)",
              format: "pdf",
              type: "weekly_report",
            },
            {
              label: "Source Catalog (JSON)",
              format: "json",
              type: "sources",
            },
          ]}
        />
        {analytics?._source === "live" ? (
          <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-emerald/40 text-emerald">
            Live data
          </span>
        ) : analytics?._source === "sample" ? (
          <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-amber-500/40 text-amber-600 dark:text-amber-400">
            Sample data
          </span>
        ) : null}
      </div>

      {/* Tab switcher: Overview | Performance */}
      <Tabs
        value={tab}
        onValueChange={(v) => setTab(v as "overview" | "performance")}
        className="mb-6"
      >
        <TabsList>
          <TabsTrigger value="overview" className="gap-1.5">
            <FileBarChart size={12} />
            Overview
          </TabsTrigger>
          <TabsTrigger value="performance" className="gap-1.5">
            <Activity size={12} />
            Performance
          </TabsTrigger>
        </TabsList>

        {/* ─── Overview tab ─── */}
        <TabsContent value="overview">
          {/* Loading */}
          {loading && (
            <div className="flex items-center justify-center gap-2 border border-border bg-card py-12">
              <Loader2 size={16} className="animate-spin text-muted-foreground" />
              <span className="text-sm text-muted-foreground">Loading...</span>
            </div>
          )}

          {/* Error */}
          {error && !loading && (
            <div className="border border-destructive/40 bg-destructive/5 p-4 text-center">
              <p className="text-sm text-foreground mb-2">
                Failed to load data — try refreshing
              </p>
              <button
                onClick={load}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-foreground text-foreground text-xs hover:bg-foreground hover:text-background transition-colors"
              >
                <RefreshCw size={12} />
                Retry
              </button>
            </div>
          )}

          {/* Body */}
          {!loading && !error && analytics && (
            <>
              {/* Totals row */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-6">
                <BigStat
                  label="Articles"
                  value={analytics.totals?.articles ?? 0}
                  icon={<FileText size={14} />}
                />
                <BigStat
                  label="Ideas"
                  value={analytics.totals?.ideas ?? 0}
                  icon={<Lightbulb size={14} />}
                />
                <BigStat
                  label="Sources"
                  value={analytics.totals?.sources ?? 0}
                  icon={<Globe size={14} />}
                />
                <BigStat
                  label="Reports"
                  value={analytics.totals?.reports ?? 0}
                  icon={<FileBarChart size={14} />}
                />
              </div>

              {/* 2-column grid */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-6">
                {/* Left column */}
                <div className="space-y-4">
                  <Panel title="By Idea Type" total={totalIdeasByType}>
                    {sortedIdeaTypes.length === 0 ? (
                      <p className="text-xs text-muted-foreground">No data.</p>
                    ) : (
                      sortedIdeaTypes.map(([t, n]) => (
                        <BarRow
                          key={t}
                          label={IDEA_TYPE_LABEL[t]}
                          count={n}
                          total={totalIdeasByType}
                          showPct
                        />
                      ))
                    )}
                  </Panel>

                  <Panel title="By Confidence Bucket" total={confidenceTotal}>
                    {confidenceBuckets.map((b, i) => (
                      <BarRow
                        key={b.label}
                        label={b.label}
                        count={b.count}
                        total={confidenceTotal}
                        barClass={
                          i === 0
                            ? "bg-emerald-500/80"
                            : i === 1
                            ? "bg-amber-500/80"
                            : "bg-rose-500/80"
                        }
                        showPct
                      />
                    ))}
                  </Panel>
                </div>

                {/* Right column */}
                <div className="space-y-4">
                  <Panel title="By Time Horizon" total={horizonTotal}>
                    {horizonRows.map((r, i) => (
                      <BarRow
                        key={r.label}
                        label={r.label}
                        count={r.count}
                        total={horizonTotal}
                        barClass={
                          i === 0
                            ? "bg-foreground/80"
                            : i === 1
                            ? "bg-foreground/60"
                            : "bg-foreground/40"
                        }
                        showPct
                      />
                    ))}
                  </Panel>

                  <Panel title="By Asset Class" total={assetTotal}>
                    {assetRows.map((r, i) => (
                      <BarRow
                        key={r.label}
                        label={r.label}
                        count={r.count}
                        total={assetTotal}
                        barClass={`bg-foreground/${[80, 65, 50, 35, 25][i]}`}
                        showPct
                      />
                    ))}
                  </Panel>

                  <Panel title="By Backtest Status" total={backtestTotal}>
                    {backtestRows.map((r) => (
                      <BarRow
                        key={r.status}
                        label={r.label}
                        count={r.count}
                        total={backtestTotal}
                        barClass={BACKTEST_STATUS_BAR_COLOR[r.status]}
                        showPct
                      />
                    ))}
                  </Panel>
                </div>
              </div>

              {/* Top sources full-width */}
              <Panel title="Top Sources by Article Count" total={topSources.length}>
                {topSources.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No source data.</p>
                ) : (
                  <div className="border border-border">
                    {/* table header */}
                    <div className="grid grid-cols-12 px-3 py-2 bg-muted/30 border-b border-border">
                      <p className="col-span-6 text-[10px] uppercase tracking-widest text-muted-foreground">
                        Source
                      </p>
                      <p className="col-span-3 text-[10px] uppercase tracking-widest text-muted-foreground text-right">
                        Articles
                      </p>
                      <p className="col-span-3 text-[10px] uppercase tracking-widest text-muted-foreground text-right">
                        Avg relevance
                      </p>
                    </div>
                    {/* rows */}
                    {topSources.map((s, i) => {
                      const sr = s as { source_name?: string; articles?: number; avg_relevance?: number };
                      return (
                      <div
                        key={`${sr.source_name ?? i}-${i}`}
                        className={cn(
                          "grid grid-cols-12 px-3 py-2 items-center",
                          i < topSources.length - 1 ? "border-b border-border" : ""
                        )}
                      >
                        <p className="col-span-6 text-sm text-foreground truncate">
                          {sr.source_name}
                        </p>
                        <p className="col-span-3 text-sm font-tabular text-foreground text-right">
                          {(sr.articles ?? 0).toLocaleString()}
                        </p>
                        <p className="col-span-3 text-sm font-tabular text-foreground text-right">
                          {(sr.avg_relevance ?? 0).toFixed(2)}
                        </p>
                      </div>
                      );
                    })}
                  </div>
                )}
              </Panel>
            </>
          )}
        </TabsContent>

        {/* ─── Performance tab ─── */}
        <TabsContent value="performance">
          {/* Section header + refresh button */}
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="font-serif text-display-sm text-foreground">
                Joined Performance
              </h2>
              <p className="text-xs text-muted-foreground mt-0.5">
                Ideas → backtests → live trades. Joins QmIdea, QmIdeaBacktest, and
                EdgeLog Trade rows to surface where the pipeline loses money.
              </p>
            </div>
            <button
              onClick={loadJoined}
              disabled={joinedLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-foreground text-foreground text-xs hover:bg-foreground hover:text-background transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {joinedLoading ? (
                <Loader2 size={12} className="animate-spin" />
              ) : (
                <RefreshCw size={12} />
              )}
              Refresh joined analytics
            </button>
          </div>

          {/* Loading */}
          {joinedLoading && !joined && (
            <div className="flex items-center justify-center gap-2 border border-border bg-card py-12">
              <Loader2 size={16} className="animate-spin text-muted-foreground" />
              <span className="text-sm text-muted-foreground">
                Building joins…
              </span>
            </div>
          )}

          {/* Error */}
          {joinedError && !joined && !joinedLoading && (
            <div className="border border-destructive/40 bg-destructive/5 p-4 text-center">
              <p className="text-sm text-foreground mb-2">
                Failed to load joined analytics — try refreshing
              </p>
              <button
                onClick={loadJoined}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-foreground text-foreground text-xs hover:bg-foreground hover:text-background transition-colors"
              >
                <RefreshCw size={12} />
                Retry
              </button>
            </div>
          )}

          {/* Body */}
          {joined && (
            <>
              {/* Empty state — no backtests yet */}
              {!hasBacktests && (
                <div className="border border-dashed border-border bg-muted/20 px-4 py-12 text-center mb-6">
                  <Activity
                    size={24}
                    className="mx-auto mb-3 text-muted-foreground"
                  />
                  <p className="text-sm text-foreground mb-1">
                    No backtests yet
                  </p>
                  <p className="text-xs text-muted-foreground max-w-md mx-auto">
                    Run some backtests to see performance analytics here. Head
                    to the Trading Ideas page and click the{" "}
                    <span className="font-serif">Run backtest</span> button on any
                    idea card to populate the join.
                  </p>
                </div>
              )}

              {/* Top performers */}
              {hasBacktests && (
                <div className="space-y-4">
                  <Panel
                    title="Top Performers (by latest Sharpe)"
                    total={joined.idea_performance.length}
                    icon={<Target size={12} />}
                  >
                    <TopPerformersTable rows={joined.idea_performance} />
                  </Panel>

                  {/* Live vs Backtest scatter + Strategy breakdown side by side */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <Panel
                      title="Live vs Backtest"
                      icon={<LineChart size={12} />}
                      total={
                        joined.live_vs_backtest.filter((r) => r.ideaId).length
                      }
                    >
                      <LiveVsBacktestScatter
                        liveRows={joined.live_vs_backtest}
                        ideaPerf={joined.idea_performance}
                      />
                    </Panel>

                    <Panel
                      title="Strategy Breakdown (avg Sharpe)"
                      icon={<GitBranch size={12} />}
                      total={joined.strategy_breakdown.length}
                    >
                      <StrategyBreakdownBars
                        rows={joined.strategy_breakdown}
                      />
                    </Panel>
                  </div>

                  {/* Data source + Pipeline funnel side by side */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <Panel
                      title="Data Source Breakdown"
                      icon={<Globe size={12} />}
                      total={joined.data_source_breakdown.length}
                    >
                      <DataSourceTable
                        rows={joined.data_source_breakdown}
                      />
                    </Panel>

                    <Panel
                      title="Pipeline Funnel"
                      icon={<TrendingUp size={12} />}
                    >
                      <PipelineFunnelView funnel={joined.pipeline_funnel} />
                    </Panel>
                  </div>
                </div>
              )}
            </>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}

export default AnalyticsPage;
