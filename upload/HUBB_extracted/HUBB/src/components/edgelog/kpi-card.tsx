"use client";

import { ReactNode } from "react";

interface KpiCardProps {
  label: string;
  value: string;
  subValue?: string;
  trend?: number; // percent change
  sparkline?: number[];
  tone?: "neutral" | "profit" | "loss" | "attention" | "info" | "purple";
  icon?: ReactNode;
}

const TONE_COLORS: Record<string, string> = {
  profit: "var(--green)",
  loss: "var(--red)",
  attention: "var(--gold)",
  info: "var(--blue)",
  purple: "var(--purple)",
  neutral: "var(--text-1)",
};

export function KpiCard({ label, value, subValue, trend, sparkline, tone = "neutral", icon }: KpiCardProps) {
  const color = TONE_COLORS[tone];

  const maxAbs = sparkline ? Math.max(...sparkline.map(Math.abs), 1) : 1;
  const points = sparkline && sparkline.length > 1
    ? sparkline.map((v, i) => {
        const x = (i / (sparkline.length - 1)) * 100;
        const y = 50 - (v / maxAbs) * 35;
        return `${x},${y}`;
      }).join(" ")
    : "";

  const trendUp = (trend ?? 0) > 0;
  const trendDown = (trend ?? 0) < 0;

  return (
    <div className="edgelog-kpi p-4 group">
      <div className="flex items-start justify-between mb-2.5">
        <div className="flex items-center gap-2">
          {icon && (
            <div
              className="w-7 h-7 flex items-center justify-center"
              style={{ background: `${color}18`, color, borderRadius: 0 }}
            >
              {icon}
            </div>
          )}
          <span className="label-mono">{label}</span>
        </div>
        {trend !== undefined && trend !== 0 && (
          <span
            className="pill"
            style={{
              background: trendUp ? "var(--green-soft)" : "var(--red-soft)",
              color: trendUp ? "var(--green)" : "var(--red)",
            }}
          >
            {trendUp ? "▲" : "▼"} {Math.abs(trend).toFixed(1)}%
          </span>
        )}
      </div>

      <div className="flex items-baseline gap-2">
        <div
          className="text-[28px] font-bold tracking-tight leading-none"
          style={{ color, fontFamily: "var(--font-newsreader)" }}
        >
          {value}
        </div>
      </div>

      {subValue && (
        <div
          className="text-[11px] mt-1"
          style={{ color: "var(--text-3)", fontFamily: 'var(--font-geist-mono)' }}
        >
          {subValue}
        </div>
      )}

      {sparkline && sparkline.length > 1 && (
        <div className="mt-3 -mx-1 h-[40px] relative">
          <svg
            viewBox="0 0 100 50"
            preserveAspectRatio="none"
            className="w-full h-full"
          >
            <defs>
              <linearGradient id={`spark-${label.replace(/\s/g, "")}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={color} stopOpacity="0.4" />
                <stop offset="100%" stopColor={color} stopOpacity="0" />
              </linearGradient>
            </defs>
            <polygon
              points={`0,50 ${points} 100,50`}
              fill={`url(#spark-${label.replace(/\s/g, "")})`}
            />
            <polyline
              points={points}
              fill="none"
              stroke={color}
              strokeWidth="1.5"
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
        </div>
      )}
    </div>
  );
}
