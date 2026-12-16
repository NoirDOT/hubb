"use client";

import { useEffect, useState } from "react";

/**
 * CompositeSparklines — 30-day trajectory of each currency's composite
 * score from stored snapshot history (/api/quant-macro/historical
 * ?type=composite). Direction of travel matters more than today's point.
 */

const CCYS = ["USD", "EUR", "GBP", "JPY", "AUD", "CAD", "NZD", "CHF"] as const;
type Ccy = (typeof CCYS)[number];

type Point = { date: string } & Partial<Record<Ccy, number | null>>;

function sparkPoints(values: number[]): string {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const step = 100 / Math.max(1, values.length - 1);
  return values
    .map((v, i) => `${(i * step).toFixed(1)},${(26 - ((v - min) / range) * 24).toFixed(1)}`)
    .join(" ");
}

export function CompositeSparklines() {
  const [points, setPoints] = useState<Point[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/quant-macro/historical?type=composite&days=30", { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const j = (await res.json()) as { points?: Point[] };
        if (!cancelled) setPoints(j.points ?? []);
      } catch {
        if (!cancelled) setPoints([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (!points || points.length < 3) return null;

  const series = CCYS.map((ccy) => {
    const values = points
      .map((p) => p[ccy])
      .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
    return { ccy, values };
  }).filter((s) => s.values.length >= 3);

  if (series.length === 0) return null;

  return (
    <div className="border border-border p-4 mb-6">
      <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-3">
        Composite trajectory — last 30 days
      </p>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {series.map(({ ccy, values }) => {
          const last = values[values.length - 1];
          const delta = last - values[0];
          return (
            <div key={ccy} className="border border-border/60 p-2.5">
              <div className="flex items-baseline justify-between">
                <span className="text-xs font-semibold text-foreground">{ccy}</span>
                <span className="font-tabular text-xs text-muted-foreground">{last.toFixed(2)}</span>
              </div>
              <svg viewBox="0 0 100 28" preserveAspectRatio="none" className="w-full h-7 mt-1">
                <polyline
                  points={sparkPoints(values)}
                  fill="none"
                  strokeWidth="1.5"
                  className={delta >= 0 ? "stroke-emerald-500" : "stroke-red-500"}
                />
              </svg>
              <div className={`text-[10px] font-tabular mt-0.5 ${delta >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-500"}`}>
                {delta >= 0 ? "+" : ""}{delta.toFixed(2)} / 30d
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
