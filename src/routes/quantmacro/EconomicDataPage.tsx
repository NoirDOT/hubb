"use client";
import { useMacroData } from "@/lib/quant-macro/use-macro-data";
import { MacroFreshnessBadge } from "@/components/quantmacro/macro-freshness-badge";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import type { EconomicDataCcy, MacroData } from "@/types/quant-macro";
import { cn } from "@/lib/utils";

const CCY_ORDER = ["USD", "EUR", "GBP", "JPY", "AUD", "CAD", "NZD", "CHF"];

const INDICATOR_KEYS = [
  "CPI YoY",
  "GDP Growth",
  "Unemployment",
  "Policy Rate",
  "10Y Yield",
  "Policy Path (3M)",
] as const;

type IndicatorKey = (typeof INDICATOR_KEYS)[number];

const biasBorder: Record<string, string> = {
  Bullish: "border-emerald-500/60 text-emerald-700 dark:text-emerald-400",
  Bearish: "border-red-500/60 text-red-700 dark:text-red-400",
  Neutral: "border-border text-muted-foreground",
};

function compositeColor(v: number): string {
  if (v > 0.1) return "text-positive";
  if (v < -0.1) return "text-negative";
  return "text-foreground";
}

function cellColor(key: IndicatorKey, v: number | null): string {
  if (v == null || !Number.isFinite(v)) return "text-muted-foreground";
  switch (key) {
    case "Unemployment":
      if (v > 5) return "text-negative";
      if (v < 4) return "text-positive";
      return "text-foreground";
    case "CPI YoY":
      if (v > 3) return "text-negative";
      if (v < 1.5) return "text-positive";
      return "text-amber-600 dark:text-amber-400";
    case "GDP Growth":
      if (v > 2) return "text-positive";
      if (v < 0) return "text-negative";
      return "text-foreground";
    case "Policy Path (3M)":
      if (v > 0) return "text-positive";
      if (v < 0) return "text-negative";
      return "text-foreground";
    default:
      return "text-foreground";
  }
}

function formatValue(v: number | null, unit: string): string {
  if (v == null || !Number.isFinite(v)) return "n/a";
  const abs = Math.abs(v);
  let str: string;
  if (unit === "bp") {
    str = (v > 0 ? "+" : "") + v.toFixed(0);
  } else if (abs >= 100) {
    str = v.toFixed(1);
  } else if (abs >= 10) {
    str = v.toFixed(2);
  } else {
    str = v.toFixed(2);
  }
  return str;
}

export function EconomicDataPage() {

  const { data, loading: macroLoading, error: macroError, source: dataSource, refetch } = useMacroData();
  const loading = macroLoading && !data;
  const error = macroError != null;

  if (loading) {
    return (
      <div className="p-6 max-w-5xl">
        <div className="mb-6">
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
            Quant Macro
          </p>
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">
            Economic Data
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
            Economic Data
          </h1>
        </div>
        <div className="border border-destructive/40 bg-destructive/5 p-4 text-center">
          <p className="text-sm text-foreground mb-2">
            Failed to load data — try refreshing
          </p>
          <button
            onClick={() => refetch()}
            className="text-xs border border-border px-3 py-1.5 text-muted-foreground hover:text-foreground hover:border-foreground transition-colors"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  const economic = (data.economic_data ?? {}) as any;

  return (
    <div className="p-6 max-w-5xl">
      <div className="mb-6">
        <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
          Quant Macro
        </p>
        <div className="flex items-start justify-between gap-3">
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">
            Economic Data
          </h1>
          <MacroFreshnessBadge source={dataSource} at={(data as any)?._generatedAt || (data as any)?.timestamp} />
        </div>
      </div>

      {/* Per-currency cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-0 border border-border mb-8">
        {CCY_ORDER.map((ccy) => {
          const ed = economic?.[ccy];
          const fieldAsOf = data?.data_quality?.field_asof?.[ccy];
          if (!ed) return null;
          const indicators = (ed.indicators ?? {}) as Record<string, { current: number | null; unit: string }>;
          const composite = Number.isFinite(Number(ed.composite)) ? Number(ed.composite) : 0;
          return (
            <div
              key={ccy}
              className="border-b border-r border-border last:border-r-0 p-4"
            >
              <div className="flex items-start justify-between mb-3">
                <div>
                  <h3 className="font-serif text-xl font-bold text-foreground">
                    {ccy}
                  </h3>
                  <span className="font-tabular text-xs text-muted-foreground">
                    composite{" "}
                    <span className={compositeColor(composite)}>
                      {composite > 0 ? "+" : ""}
                      {composite.toFixed(3)}
                    </span>
                  </span>
                </div>
                <span
                  className={cn(
                    "text-[10px] uppercase tracking-wider px-1.5 py-0.5 border bg-card",
                    biasBorder[ed.bias],
                  )}
                >
                  {ed.bias}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-x-3 gap-y-2">
                {INDICATOR_KEYS.map((key) => {
                  const ind = indicators[key] ?? { current: null, unit: "" };
                  return (
                    <div key={key} className="min-w-0">
                      <p className="text-[10px] uppercase tracking-wider text-muted-foreground truncate">
                        {key}
                      </p>
                      <p className="font-tabular text-sm text-foreground">
                        {formatValue(ind.current, ind.unit)}
                        <span className="text-muted-foreground ml-0.5 text-[11px]">
                          {ind.unit}
                        </span>
                      </p>
                    </div>
                  );
                })}
              </div>
              {fieldAsOf && (
                <p className="text-[10px] text-muted-foreground mt-2 font-tabular">
                  Data as of{" "}
                  {["cpi", "gdp", "rate", "unemp", "yield10y"]
                    .map((k) => {
                      const v = fieldAsOf[k];
                      return v ? `${k === "yield10y" ? "10Y" : k.toUpperCase()} ${v}` : null;
                    })
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              )}
            </div>
          );
        })}
      </div>

      {/* Comparative cross-currency table */}
      <div className="mb-4 flex items-baseline justify-between">
        <h2 className="font-serif text-lg text-foreground">
          Cross-currency comparison
        </h2>
        <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
          Conditional coloring
        </p>
      </div>

      <div className="border border-border overflow-x-auto">
        <div className="min-w-[680px]">
          {/* Header */}
          <div className="grid grid-cols-[64px_repeat(6,1fr)] bg-muted/30 border-b border-border">
            <div className="px-3 py-2 text-[10px] uppercase tracking-wider text-muted-foreground">
              Ccy
            </div>
            {INDICATOR_KEYS.map((k) => (
              <div
                key={k}
                className="px-3 py-2 text-[10px] uppercase tracking-wider text-muted-foreground"
              >
                {k}
              </div>
            ))}
          </div>
          {/* Rows */}
          {CCY_ORDER.map((ccy, i) => {
            const ed = economic?.[ccy];
            if (!ed) return null;
            return (
              <div
                key={ccy}
                className={cn(
                  "grid grid-cols-[64px_repeat(6,1fr)] border-b border-border",
                  i === CCY_ORDER.length - 1 && "border-b-0",
                )}
              >
                <div className="px-3 py-2.5 font-serif text-sm font-bold text-foreground">
                  {ccy}
                </div>
                {INDICATOR_KEYS.map((k) => {
                  const ind = ((ed.indicators ?? {}) as Record<string, { current: number | null; unit: string }>)[k] ?? { current: null, unit: "" };
                  return (
                    <div
                      key={k}
                      className="px-3 py-2.5 font-tabular text-sm text-right"
                    >
                      <span className={cellColor(k, ind.current)}>
                        {formatValue(ind.current, ind.unit)}
                      </span>
                      <span className="text-muted-foreground/60 ml-0.5 text-[10px]">
                        {ind.unit}
                      </span>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>

      <p className="mt-3 text-[10px] text-muted-foreground/80">
        Legend · Unemployment: &gt;5% red, &lt;4% green · CPI YoY: &gt;3% red,
        &lt;1.5% green · GDP: &gt;2% green, &lt;0% red · Policy Path: positive
        green (hiking), negative red (cutting). EUR 10Y is the ECB AAA euro-area
        spot curve (government spot proxy), not the benchmark 10Y yield.
        Data timestamp: {data.timestamp}
      </p>
    </div>
  );
}

export default EconomicDataPage;
