"use client";
import { normalizeMacroDataSource } from "@/lib/quant-macro/data-source";

import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import type { MacroData, PairAnalysis } from "@/types/quant-macro";
import { cn } from "@/lib/utils";

const PAIR_ORDER = [
  "EUR/USD",
  "GBP/USD",
  "USD/JPY",
  "AUD/USD",
  "USD/CAD",
  "NZD/USD",
  "USD/CHF",
  "GBP/JPY",
];

function scoreColor(s: number): string {
  if (s > 60) return "text-positive";
  if (s >= 40) return "text-amber-600 dark:text-amber-400";
  return "text-negative";
}

function scoreBarColor(s: number): string {
  if (s > 60) return "bg-emerald-500";
  if (s >= 40) return "bg-amber-500";
  return "bg-red-500";
}

function labelClass(label: string): string {
  const l = label.toLowerCase();
  if (l.includes("bullish") && !l.includes("slight")) {
    return "border-emerald-500/60 text-emerald-700 dark:text-emerald-400";
  }
  if (l.includes("bearish") && !l.includes("slight")) {
    return "border-red-500/60 text-red-700 dark:text-red-400";
  }
  // Slight / Neutral
  return "border-border text-muted-foreground";
}

function biasClass(bias: PairAnalysis["bias"]): string {
  switch (bias) {
    case "Buy":
      return "bg-emerald-600 text-white border-emerald-600";
    case "Sell":
      return "bg-red-600 text-white border-red-600";
    case "Hold":
    default:
      return "bg-background text-amber-700 dark:text-amber-400 border-amber-500/60";
  }
}

export function PairAnalysisPage() {
  const [data, setData] = useState<MacroData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [dataSource, setDataSource] = useState<"live" | "snapshot" | "sample">("sample");

  async function loadData() {
    setLoading(true);
    setError(false);
    try {
      const res = await fetch("/api/quant-macro/macro-data", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      setData(json as MacroData);
      setDataSource(normalizeMacroDataSource(json._source));
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, []);

  const entries = useMemo(() => {
    if (!data) return [];
    const pa = data.pair_analysis as unknown as
      | Record<string, PairAnalysis>
      | undefined;
    return PAIR_ORDER.map((p) => [p, pa?.[p]] as const).filter(
      (e): e is readonly [string, PairAnalysis] => Boolean(e[1]),
    );
  }, [data]);

  if (loading) {
    return (
      <div className="p-6 max-w-5xl">
        <div className="mb-6">
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
            Quant Macro
          </p>
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">
            Pair Analysis
          </h1>
        </div>
        <div className="flex items-center justify-center gap-2 border border-border bg-card py-12">
          <Loader2 size={16} className="animate-spin text-muted-foreground" />
          <span className="text-sm text-muted-foreground">Loading...</span>
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="p-6 max-w-5xl">
        <div className="mb-6">
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
            Quant Macro
          </p>
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">
            Pair Analysis
          </h1>
        </div>
        <div className="border border-destructive/40 bg-destructive/5 p-4 text-center">
          <p className="text-sm text-foreground mb-2">
            Failed to load data — try refreshing
          </p>
          <button
            onClick={loadData}
            className="text-xs border border-border px-3 py-1.5 text-muted-foreground hover:text-foreground hover:border-foreground transition-colors"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 max-w-5xl">
      <div className="mb-6">
        <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
          Quant Macro
        </p>
        <div className="flex items-start justify-between gap-3">
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">
            Pair Analysis
          </h1>
          {dataSource === "live" ? (
            <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-emerald-500/40 text-emerald-600 dark:text-emerald-400">
              Live data
            </span>
          ) : (
            <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-amber-500/40 text-amber-600 dark:text-amber-400">
              {dataSource === "snapshot" ? "Snapshot data" : "Sample data"}
            </span>
          )}
        </div>
      </div>

      <p className="text-sm text-muted-foreground mb-5">
        Per-pair macro bias scored 0–100 from rate-gap differentials. Score
        &gt;60 bullish, 40–60 neutral, &lt;40 bearish.
      </p>

      {/* Pair setup cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
        {entries.map(([name, p]) => (
          <div
            key={name}
            className="border border-border bg-card p-4 flex flex-col gap-3"
          >
            {/* Pair name */}
            <h3 className="font-serif text-lg font-bold text-foreground">
              {name}
            </h3>

            {/* Big score */}
            <div className="flex items-baseline gap-1.5">
              <span
                className={cn(
                  "font-tabular text-4xl font-bold",
                  scoreColor(p.score ?? 0),
                )}
              >
                {p.score}
              </span>
              <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
                /100
              </span>
            </div>

            {/* Score bar with midpoint */}
            <div className="relative h-2 w-full bg-muted">
              <div
                className={cn("h-full", scoreBarColor(p.score ?? 0))}
                style={{ width: `${p.score}%` }}
              />
              {/* midpoint mark at 50% */}
              <div className="absolute top-[-2px] bottom-[-2px] left-1/2 w-px bg-border/80" />
            </div>
            <div className="flex justify-between text-[9px] text-muted-foreground/60 font-tabular">
              <span>0</span>
              <span className="text-muted-foreground">50</span>
              <span>100</span>
            </div>

            {/* Badges */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={cn(
                  "text-[10px] uppercase tracking-wider px-1.5 py-0.5 border bg-background",
                  labelClass(p.label ?? ""),
                )}
              >
                {p.label}
              </span>
              <span
                className={cn(
                  "text-[10px] uppercase tracking-wider px-1.5 py-0.5 border font-medium",
                  biasClass(p.bias),
                )}
              >
                {p.bias}
              </span>
            </div>

            {/* Note */}
            <p className="text-xs text-muted-foreground leading-relaxed">
              {p.note}
            </p>
          </div>
        ))}
      </div>

      {/* Summary table */}
      <div className="mb-4 flex items-baseline justify-between">
        <h2 className="font-serif text-lg text-foreground">Summary</h2>
        <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
          {entries.length} pairs
        </p>
      </div>

      <div className="border border-border overflow-x-auto">
        <div className="min-w-[640px]">
          {/* Header */}
          <div className="grid grid-cols-[100px_64px_120px_80px_1fr] bg-muted/30 border-b border-border">
            <div className="px-3 py-2 text-[10px] uppercase tracking-wider text-muted-foreground">
              Pair
            </div>
            <div className="px-3 py-2 text-[10px] uppercase tracking-wider text-muted-foreground text-right">
              Score
            </div>
            <div className="px-3 py-2 text-[10px] uppercase tracking-wider text-muted-foreground">
              Label
            </div>
            <div className="px-3 py-2 text-[10px] uppercase tracking-wider text-muted-foreground">
              Bias
            </div>
            <div className="px-3 py-2 text-[10px] uppercase tracking-wider text-muted-foreground">
              Note
            </div>
          </div>
          {/* Rows */}
          {entries.map(([name, p], i) => (
            <div
              key={name}
              className={cn(
                "grid grid-cols-[100px_64px_120px_80px_1fr] items-center border-b border-border",
                i === entries.length - 1 && "border-b-0",
              )}
            >
              <div className="px-3 py-2.5 font-serif text-sm font-bold text-foreground">
                {name}
              </div>
              <div className="px-3 py-2.5 font-tabular text-sm text-right">
                <span className={scoreColor(p.score ?? 0)}>{p.score}</span>
              </div>
              <div className="px-3 py-2.5">
                <span
                  className={cn(
                    "text-[10px] uppercase tracking-wider px-1.5 py-0.5 border bg-background",
                    labelClass(p.label ?? ""),
                  )}
                >
                  {p.label}
                </span>
              </div>
              <div className="px-3 py-2.5">
                <span
                  className={cn(
                    "text-[10px] uppercase tracking-wider px-1.5 py-0.5 border font-medium",
                    biasClass(p.bias),
                  )}
                >
                  {p.bias}
                </span>
              </div>
              <div className="px-3 py-2.5 text-xs text-muted-foreground truncate min-w-0">
                {p.note}
              </div>
            </div>
          ))}
        </div>
      </div>

      <p className="mt-3 text-[10px] text-muted-foreground/80">
        Bias signals: Buy / Sell / Hold derived from score thresholds · rate-gap
        rationale in note column. Data timestamp: {data.timestamp}
      </p>
    </div>
  );
}

export default PairAnalysisPage;
