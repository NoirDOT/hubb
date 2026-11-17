"use client";

// ─── SparklineChart + MiniChart ───────────────────────────────────────────
//
// Two small SVG chart primitives used by the Quant Macro historical cards and
// inline stat widgets. Both are pure SVG (no chart library) so they render
// instantly, scale via viewBox, and inherit color from Tailwind text-color
// utilities when `color` is not specified.
//
// Color rules (SparklineChart):
//   - If `color` prop is passed → always use it.
//   - Otherwise: latest > first → emerald, latest < first → rose, else
//     currentColor (use whatever Tailwind text-* class the parent applies).
//
// Null handling: contiguous runs of non-null values become separate polyline
// segments — the line visually "breaks" across gaps (e.g. weekends, holidays).

import { cn } from "@/lib/utils";

export interface SparklinePoint {
  date: string;
  value: number | null;
}

interface SparklineProps {
  data: SparklinePoint[];
  width?: number; // default 200
  height?: number; // default 60
  color?: string; // explicit override; otherwise auto from trend
  showArea?: boolean; // default true (light fill below the line)
  strokeWidth?: number; // default 1.5
  className?: string;
}

const DEFAULT_WIDTH = 200;
const DEFAULT_HEIGHT = 60;
const DEFAULT_STROKE_WIDTH = 1.5;

/**
 * Split a list of {date, value} points into contiguous runs of non-null
 * values. Each run becomes its own polyline (so the line visually breaks
 * at null gaps).
 */
function splitIntoRuns(points: SparklinePoint[]): SparklinePoint[][] {
  const runs: SparklinePoint[][] = [];
  let current: SparklinePoint[] = [];
  for (const p of points) {
    if (p.value == null) {
      if (current.length > 0) {
        runs.push(current);
        current = [];
      }
    } else {
      current.push(p);
    }
  }
  if (current.length > 0) runs.push(current);
  return runs;
}

/**
 * Build the points string for a polyline in viewBox coordinates.
 */
function buildPolyline(
  run: SparklinePoint[],
  xScale: (date: string) => number,
  yScale: (value: number) => number
): string {
  return run
    .map((p) => `${xScale(p.date).toFixed(2)},${yScale(p.value ?? 0).toFixed(2)}`)
    .join(" ");
}

/**
 * Build a closed polygon (for the area fill) using the polyline points plus
 * the baseline corners.
 */
function buildAreaPolygon(
  run: SparklinePoint[],
  xScale: (date: string) => number,
  yScale: (value: number) => number,
  baselineY: number
): string {
  if (run.length === 0) return "";
  const first = run[0]!;
  const last = run[run.length - 1]!;
  const top = run
    .map(
      (p) => `${xScale(p.date).toFixed(2)},${yScale(p.value ?? 0).toFixed(2)}`
    )
    .join(" ");
  return `${top} ${xScale(last.date).toFixed(2)},${baselineY.toFixed(2)} ${xScale(
    first.date
  ).toFixed(2)},${baselineY.toFixed(2)}`;
}

/**
 * Pick the auto color based on first-vs-latest trend.
 */
function autoColor(
  data: SparklinePoint[],
  fallback: string = "currentColor"
): string {
  const nonNull = data.filter((p) => p.value != null);
  if (nonNull.length < 2) return fallback;
  const first = nonNull[0]!.value ?? 0;
  const latest = nonNull[nonNull.length - 1]!.value ?? 0;
  if (latest > first) return "rgb(16, 185, 129)"; // emerald-500
  if (latest < first) return "rgb(244, 63, 94)"; // rose-500
  return fallback;
}

export function SparklineChart({
  data,
  width = DEFAULT_WIDTH,
  height = DEFAULT_HEIGHT,
  color,
  showArea = true,
  strokeWidth = DEFAULT_STROKE_WIDTH,
  className,
}: SparklineProps) {
  // Defensive: empty / all-null input → render an empty svg so the parent's
  // layout doesn't collapse.
  if (!data || data.length === 0) {
    return (
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className={cn("block", className)}
        preserveAspectRatio="none"
        aria-hidden="true"
      />
    );
  }

  const runs = splitIntoRuns(data);
  const nonNull = data.filter((p) => p.value != null);

  if (nonNull.length === 0) {
    return (
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className={cn("block", className)}
        preserveAspectRatio="none"
        aria-hidden="true"
      />
    );
  }

  // ── scales ─────────────────────────────────────────────────────────────
  const padTop = strokeWidth;
  const padBottom = strokeWidth;
  const innerHeight = height - padTop - padBottom;

  const xMinMs = Date.parse(data[0]!.date);
  const xMaxMs = Date.parse(data[data.length - 1]!.date);
  const xRange = Math.max(1, xMaxMs - xMinMs);

  const values = nonNull.map((p) => p.value ?? 0);
  let yMin = Math.min(...values);
  let yMax = Math.max(...values);
  if (yMin === yMax) {
    // Single flat value — give it a little vertical breathing room so the
    // line isn't glued to the top or bottom edge.
    const pad = Math.abs(yMin) * 0.05 + 0.5;
    yMin -= pad;
    yMax += pad;
  }
  const yRange = yMax - yMin;

  const xScale = (date: string) => {
    const t = Date.parse(date);
    return ((t - xMinMs) / xRange) * width;
  };
  const yScale = (value: number) =>
    padTop + (1 - (value - yMin) / yRange) * innerHeight;

  const stroke = color ?? autoColor(data);
  const baselineY = height - padBottom;

  // ── render ─────────────────────────────────────────────────────────────
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className={cn("block", className)}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {showArea &&
        runs.map((run, i) => (
          <polygon
            key={`area-${i}`}
            points={buildAreaPolygon(run, xScale, yScale, baselineY)}
            fill={stroke}
            opacity={0.14}
          />
        ))}
      {runs.map((run, i) => (
        <polyline
          key={`line-${i}`}
          points={buildPolyline(run, xScale, yScale)}
          fill="none"
          stroke={stroke}
          strokeWidth={strokeWidth}
          strokeLinejoin="round"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </svg>
  );
}

// ─── MiniChart (detail view) ──────────────────────────────────────────────
//
// Larger version with axis labels (date on x, value on y), grid lines, and a
// dot marking the latest observation. Used for the "detail" view when the
// user wants more context than a sparkline.

interface MiniChartProps {
  data: SparklinePoint[];
  width?: number; // default 400
  height?: number; // default 150
  color?: string;
  unit?: string; // suffix rendered next to the y-axis tick labels
  className?: string;
}

const MINI_DEFAULT_WIDTH = 400;
const MINI_DEFAULT_HEIGHT = 150;
const MINI_PAD_LEFT = 44; // room for y-axis labels
const MINI_PAD_RIGHT = 12;
const MINI_PAD_TOP = 10;
const MINI_PAD_BOTTOM = 22; // room for x-axis labels

const MINI_GRID_COLOR = "rgb(120 120 120 / 0.18)";
const MINI_AXIS_LABEL_COLOR = "rgb(120 120 120)";

function formatYTick(v: number, unit?: string): string {
  const abs = Math.abs(v);
  let s: string;
  if (abs >= 1000) s = v.toFixed(0);
  else if (abs >= 100) s = v.toFixed(1);
  else if (abs >= 10) s = v.toFixed(2);
  else s = v.toFixed(2);
  return unit ? `${s}${unit}` : s;
}

function formatXTick(dateStr: string): string {
  // Short month + day, e.g. "Jul 14"
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

export function MiniChart({
  data,
  width = MINI_DEFAULT_WIDTH,
  height = MINI_DEFAULT_HEIGHT,
  color,
  unit,
  className,
}: MiniChartProps) {
  if (!data || data.length === 0) {
    return (
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className={cn("block w-full", className)}
        aria-hidden="true"
      />
    );
  }

  const runs = splitIntoRuns(data);
  const nonNull = data.filter((p) => p.value != null);

  if (nonNull.length === 0) {
    return (
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className={cn("block w-full", className)}
        aria-hidden="true"
      />
    );
  }

  // ── plot area (inside the axis labels) ────────────────────────────────
  const plotLeft = MINI_PAD_LEFT;
  const plotRight = width - MINI_PAD_RIGHT;
  const plotTop = MINI_PAD_TOP;
  const plotBottom = height - MINI_PAD_BOTTOM;
  const plotW = plotRight - plotLeft;
  const plotH = plotBottom - plotTop;

  const xMinMs = Date.parse(data[0]!.date);
  const xMaxMs = Date.parse(data[data.length - 1]!.date);
  const xRange = Math.max(1, xMaxMs - xMinMs);

  const values = nonNull.map((p) => p.value ?? 0);
  let yMin = Math.min(...values);
  let yMax = Math.max(...values);
  if (yMin === yMax) {
    const pad = Math.abs(yMin) * 0.05 + 0.5;
    yMin -= pad;
    yMax += pad;
  }
  const yRange = yMax - yMin;

  const xScale = (date: string) =>
    plotLeft + ((Date.parse(date) - xMinMs) / xRange) * plotW;
  const yScale = (value: number) =>
    plotTop + (1 - (value - yMin) / yRange) * plotH;

  const stroke = color ?? autoColor(data);

  // ── y-axis ticks (4 ticks + the baseline) ──────────────────────────────
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((frac) => {
    const v = yMin + frac * yRange;
    return { v, y: plotTop + (1 - frac) * plotH };
  });

  // ── x-axis ticks (4 evenly-spaced labels) ──────────────────────────────
  const xTicks = [0, 1 / 3, 2 / 3, 1].map((frac) => {
    const ts = xMinMs + frac * xRange;
    const d = new Date(ts);
    const iso = d.toISOString().slice(0, 10);
    return { date: iso, x: plotLeft + frac * plotW };
  });

  // ── latest dot ─────────────────────────────────────────────────────────
  // Last non-null value in the data
  let latestPoint: { x: number; y: number; v: number } | null = null;
  for (let i = data.length - 1; i >= 0; i--) {
    if (data[i]!.value != null) {
      const p = data[i]!;
      latestPoint = {
        x: xScale(p.date),
        y: yScale(p.value ?? 0),
        v: p.value ?? 0,
      };
      break;
    }
  }

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className={cn("block w-full", className)}
      role="img"
    >
      {/* grid + y-axis labels */}
      {yTicks.map((t, i) => (
        <g key={`y-${i}`}>
          <line
            x1={plotLeft}
            y1={t.y}
            x2={plotRight}
            y2={t.y}
            stroke={MINI_GRID_COLOR}
            strokeWidth={1}
          />
          <text
            x={plotLeft - 6}
            y={t.y}
            fill={MINI_AXIS_LABEL_COLOR}
            fontSize={9}
            textAnchor="end"
            dominantBaseline="middle"
            className="font-tabular"
          >
            {formatYTick(t.v, unit)}
          </text>
        </g>
      ))}

      {/* x-axis labels */}
      {xTicks.map((t, i) => (
        <text
          key={`x-${i}`}
          x={t.x}
          y={plotBottom + 14}
          fill={MINI_AXIS_LABEL_COLOR}
          fontSize={9}
          textAnchor="middle"
          dominantBaseline="middle"
        >
          {formatXTick(t.date)}
        </text>
      ))}

      {/* area + line per run */}
      {runs.map((run, i) => (
        <polygon
          key={`area-${i}`}
          points={buildAreaPolygon(run, xScale, yScale, plotBottom)}
          fill={stroke}
          opacity={0.12}
        />
      ))}
      {runs.map((run, i) => (
        <polyline
          key={`line-${i}`}
          points={buildPolyline(run, xScale, yScale)}
          fill="none"
          stroke={stroke}
          strokeWidth={1.5}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      ))}

      {/* latest-point dot */}
      {latestPoint && (
        <circle
          cx={latestPoint.x}
          cy={latestPoint.y}
          r={3}
          fill={stroke}
          stroke="white"
          strokeWidth={1}
        />
      )}
    </svg>
  );
}

export default SparklineChart;
