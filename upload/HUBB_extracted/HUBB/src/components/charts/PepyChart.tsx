"use client";

import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
  CartesianGrid,
} from "recharts";
import { cn } from "@/lib/utils";

export interface ChartPoint {
  label: string;
  [key: string]: string | number;
}

export interface ChipOption {
  id: string;
  label: string;
}

interface PepyLineChartProps {
  data: ChartPoint[];
  lines: {
    key: string;
    label: string;
    color: string;
  }[];
  height?: number;
  showGrid?: boolean;
  showLegend?: boolean;
  unit?: string;
  className?: string;
}

const COLORS = [
  "hsl(161, 91%, 30%)",
  "hsl(220, 70%, 55%)",
  "hsl(35, 80%, 55%)",
  "hsl(340, 75%, 55%)",
  "hsl(270, 60%, 55%)",
];

function CustomTooltip({
  active,
  payload,
  label,
  unit,
}: {
  active?: boolean;
  payload?: { name: string; value: number; color: string }[];
  label?: string;
  unit?: string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-card border border-border px-3 py-2 text-sm shadow-sm">
      <p className="text-muted-foreground text-xs mb-1">{label}</p>
      {payload.map((entry) => (
        <div key={entry.name} className="flex items-center gap-2">
          <span
            className="inline-block w-2 h-2 rounded-full"
            style={{ backgroundColor: entry.color }}
          />
          <span className="text-foreground font-tabular">
            {typeof entry.value === "number"
              ? entry.value.toLocaleString(undefined, {
                  maximumFractionDigits: 4,
                })
              : entry.value}
            {unit ? ` ${unit}` : ""}
          </span>
        </div>
      ))}
    </div>
  );
}

export function PepyLineChart({
  data,
  lines,
  height = 180,
  showGrid = true,
  showLegend = false,
  unit,
  className,
}: PepyLineChartProps) {
  return (
    <div className={cn("w-full", className)} style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 4, right: 8, left: -24, bottom: 0 }}>
          {showGrid && (
            <CartesianGrid
              strokeDasharray="3 3"
              stroke="hsl(var(--border))"
              opacity={0.5}
            />
          )}
          <XAxis
            dataKey="label"
            tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
            axisLine={false}
            tickLine={false}
          />
          <YAxis
            tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
            axisLine={false}
            tickLine={false}
            tickFormatter={(v) =>
              typeof v === "number"
                ? v >= 1000
                  ? `${(v / 1000).toFixed(1)}k`
                  : String(v)
                : v
            }
          />
          <Tooltip content={<CustomTooltip unit={unit} />} />
          {showLegend && <Legend wrapperStyle={{ fontSize: 12 }} />}
          {lines.map((line, i) => (
            <Line
              key={line.key}
              type="monotone"
              dataKey={line.key}
              name={line.label}
              stroke={line.color || COLORS[i % COLORS.length]}
              strokeWidth={2.5}
              dot={{
                r: 3,
                fill: line.color || COLORS[i % COLORS.length],
                strokeWidth: 0,
              }}
              activeDot={{ r: 5 }}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/* ─── Time Range Chips ────────────────────────────────────────────────── */

interface ChipsProps {
  options: ChipOption[];
  value: string;
  onChange: (v: string) => void;
  className?: string;
}

export function TimeChips({ options, value, onChange, className }: ChipsProps) {
  return (
    <div className={cn("flex items-center gap-1", className)}>
      {options.map((opt) => (
        <button
          key={opt.id}
          onClick={() => onChange(opt.id)}
          className={cn(
            "px-2 py-0.5 text-xs border transition-colors",
            value === opt.id
              ? "bg-foreground text-background border-foreground"
              : "bg-transparent text-muted-foreground border-border hover:border-foreground hover:text-foreground"
          )}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

export const TIME_CHIPS: ChipOption[] = [
  { id: "7d", label: "7d" },
  { id: "30d", label: "30d" },
  { id: "3m", label: "3m" },
  { id: "6m", label: "6m" },
  { id: "1y", label: "1y" },
  { id: "all", label: "all" },
];
