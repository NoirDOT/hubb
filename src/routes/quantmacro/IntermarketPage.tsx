"use client";
import { normalizeMacroDataSource } from "@/lib/quant-macro/data-source";

import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import type { MacroData, IntermarketItem } from "@/types/quant-macro";

// ─── Helpers ─────────────────────────────────────────────────────────────
function chgClass(v: number) {
  if (v > 0) return "text-positive";
  if (v < 0) return "text-negative";
  return "text-foreground";
}

function fmtChg(v: number) {
  if (v === 0) return "0.00%";
  return `${v > 0 ? "+" : ""}${v.toFixed(2)}%`;
}

// ─── Correlation bar (horizontal, -1 to +1, center at 0) ──────────────────
function CorrBar({ corr }: { corr: number }) {
  const clamped = Math.max(-1, Math.min(1, corr));
  const widthPct = Math.abs(clamped) * 50; // half-track
  const positive = clamped >= 0;
  const barColor = positive
    ? "bg-chart-1"
    : "bg-destructive";
  return (
    <div className="relative h-2 w-full border border-border bg-muted/30">
      {/* center mark */}
      <div className="absolute top-0 bottom-0 left-1/2 w-px bg-foreground/40" />
      {/* bar */}
      <div
        className={`absolute top-0 bottom-0 ${barColor}`}
        style={{
          width: `${widthPct}%`,
          left: positive ? "50%" : `${50 - widthPct}%`,
        }}
      />
      {/* end labels */}
      <span className="absolute -bottom-4 left-0 text-[9px] text-muted-foreground font-tabular">
        −1
      </span>
      <span className="absolute -bottom-4 left-1/2 -translate-x-1/2 text-[9px] text-muted-foreground font-tabular">
        0
      </span>
      <span className="absolute -bottom-4 right-0 text-[9px] text-muted-foreground font-tabular">
        +1
      </span>
    </div>
  );
}

// ─── Card ─────────────────────────────────────────────────────────────────
function IntermarketCard({ item }: { item: IntermarketItem }) {
  const reinforcing = item.status === "Reinforcing";
  return (
    <div className="p-4 flex flex-col gap-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="font-serif text-base font-bold text-foreground leading-tight">
            {item.asset}
          </h3>
          <span className="inline-block mt-1 text-[10px] uppercase tracking-widest px-1.5 py-0.5 border border-border text-muted-foreground">
            → {item.ccy}
          </span>
        </div>
        <span
          className={`inline-block text-[10px] uppercase tracking-wider px-1.5 py-0.5 border ${
            reinforcing
              ? "border-emerald-500/40 text-positive"
              : "border-amber-500/40 text-amber-600 dark:text-amber-400"
          }`}
        >
          {item.status}
        </span>
      </div>

      <div className="flex items-baseline justify-between">
        <div>
          <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
            Correlation
          </p>
          <p
            className={`font-tabular text-2xl ${
              (item.corr ?? 0) >= 0 ? "text-positive" : "text-negative"
            }`}
          >
            {(item.corr ?? 0) >= 0 ? "+" : ""}
            {(item.corr ?? 0).toFixed(2)}
          </p>
        </div>
        <div className="text-right">
          <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
            1M % chg
          </p>
          <p className={`font-tabular text-base ${chgClass(item.chg_1m ?? 0)}`}>
            {fmtChg(item.chg_1m ?? 0)}
          </p>
        </div>
      </div>

      <div className="mt-2 mb-4">
        <CorrBar corr={item.corr ?? 0} />
      </div>

      <p className="text-xs text-muted-foreground leading-relaxed">{item.note}</p>
    </div>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────
export function IntermarketPage() {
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

  const items = data?.intermarket ?? [];

  const counts = useMemo(() => {
    const reinforcing = items.filter((i) => i.status === "Reinforcing").length;
    const weakening = items.filter((i) => i.status === "Weakening").length;
    const unclear = items.filter((i) => i.status === "Unclear").length;
    return { reinforcing, weakening, unclear };
  }, [items]);

  if (loading) {
    return (
      <div className="p-6 max-w-5xl">
        <div className="mb-6">
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
            Quant Macro
          </p>
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">
            Intermarket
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
            Intermarket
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

  // responsive border logic: on small screens everything is full width with border-b,
  // on sm: 2 cols, on lg: 3 cols. We apply border-b + sm:border-r/lg:border-r for
  // internal dividers, and rely on the outer container border for the outside.
  return (
    <div className="p-6 max-w-5xl">
      <div className="mb-6">
        <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
          Quant Macro
        </p>
        <div className="flex items-start justify-between gap-3">
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">
            Intermarket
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

      <p className="text-sm text-muted-foreground mb-4 max-w-2xl">
        Cross-asset relationships between commodities, equities and FX.
        Correlations are real Pearson values over date-aligned daily returns
        (asset vs currency-strength proxy). Reinforcing means the measured
        correlation has the expected sign; weakening means the opposite;
        unclear means |corr| &lt; 0.20 or too little overlapping data.
      </p>

      {/* Summary stat cards */}
      <div className="grid grid-cols-3 gap-3 mb-6">
        <div className="border border-emerald-500/40 bg-emerald-50/40 dark:bg-emerald-950/20 p-4">
          <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1">
            Reinforcing
          </p>
          <div className="flex items-baseline gap-2">
            <span className="font-serif font-tabular text-3xl text-positive">
              {counts.reinforcing}
            </span>
            <span className="text-xs text-muted-foreground">
              of {items.length} relationships
            </span>
          </div>
        </div>
        <div className="border border-amber-500/40 bg-amber-50/40 dark:bg-amber-950/20 p-4">
          <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1">
            Weakening
          </p>
          <div className="flex items-baseline gap-2">
            <span className="font-serif font-tabular text-3xl text-amber-600 dark:text-amber-400">
              {counts.weakening}
            </span>
            <span className="text-xs text-muted-foreground">
              of {items.length} relationships
            </span>
          </div>
        </div>
        <div className="border border-border bg-muted/20 p-4">
          <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1">
            Unclear
          </p>
          <div className="flex items-baseline gap-2">
            <span className="font-serif font-tabular text-3xl text-muted-foreground">
              {counts.unclear}
            </span>
            <span className="text-xs text-muted-foreground">
              of {items.length} relationships
            </span>
          </div>
        </div>
      </div>

      {/* Card grid — unified border container with internal dividers */}
      <div className="border border-border bg-card grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-0 mb-3">
        {items.map((item, i) => {
          const isLast = i === items.length - 1;
          // Determine right/bottom borders for clean internal dividers
          // On lg (3 cols): every 3rd item gets no right border
          // On sm (2 cols): every 2nd item gets no right border
          const noRightLg = (i + 1) % 3 === 0;
          const noRightSm = (i + 1) % 2 === 0;
          return (
            <div
              key={`${item.asset}-${item.ccy}`}
              className={[
                "border-b border-border",
                isLast ? "last:border-b-0" : "",
                noRightLg ? "lg:border-r-0" : "lg:border-r",
                noRightSm ? "sm:border-r-0" : "sm:border-r",
                "border-r-0", // mobile: full width, no right border
              ].join(" ")}
            >
              <IntermarketCard item={item} />
            </div>
          );
        })}
      </div>

      <p className="text-xs text-muted-foreground mt-3">
        Correlations computed on 60-day rolling returns. Status flags divergences
        vs the historical relationship sign. Last updated:{" "}
        <span className="font-tabular">{data.timestamp}</span>
      </p>
    </div>
  );
}

export default IntermarketPage;
