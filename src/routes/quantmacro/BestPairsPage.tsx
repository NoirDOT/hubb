"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import type { BestPair, MacroData } from "@/types/quant-macro";
import { cn } from "@/lib/utils";

const confidenceBorder: Record<string, string> = {
  High: "border-emerald-500/60 text-emerald-700 dark:text-emerald-400",
  Medium: "border-amber-500/60 text-amber-600 dark:text-amber-400",
  Low: "border-border text-muted-foreground",
};

const MAX_BAR = 60;

function parsePair(pair: string): {
  direction: string;
  pairCode: string;
  base: string;
  quote: string;
} {
  // "Long AUD/JPY" → direction "Long", pairCode "AUD/JPY", base "AUD", quote "JPY"
  const m = pair.match(/^(Long|Short)\s+(.+)$/);
  if (!m) return { direction: "", pairCode: pair, base: "", quote: "" };
  const direction = m[1];
  const pairCode = m[2];
  const [base, quote] = pairCode.split("/");
  return { direction, pairCode, base, quote };
}

function scoreColor(v: number): string {
  if (v > 0) return "text-positive";
  if (v < 0) return "text-negative";
  return "text-foreground";
}

function fmtPrice(v: number | undefined, pairCode: string): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return v.toFixed(pairCode.endsWith("/JPY") ? 3 : 5);
}

export function BestPairsPage() {
  const [data, setData] = useState<MacroData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [dataSource, setDataSource] = useState<"live" | "sample">("sample");

  async function loadData() {
    setLoading(true);
    setError(false);
    try {
      const res = await fetch("/api/quant-macro/macro-data", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      setData(json as MacroData);
      setDataSource(json._source === "live" ? "live" : "sample");
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, []);

  if (loading) {
    return (
      <div className="p-6 max-w-5xl">
        <div className="mb-6">
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
            Quant Macro
          </p>
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">
            Best Pair Setups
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
            Best Pair Setups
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

  const pairs = data.best_pairs ?? [];

  return (
    <div className="p-6 max-w-5xl">
      <div className="mb-6">
        <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
          Quant Macro
        </p>
        <div className="flex items-start justify-between gap-3">
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">
            Best Pair Setups
          </h1>
          {dataSource === "live" ? (
            <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-emerald-500/40 text-emerald-600 dark:text-emerald-400">
              Live data
            </span>
          ) : (
            <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-amber-500/40 text-amber-600 dark:text-amber-400">
              Sample data
            </span>
          )}
        </div>
      </div>

      <p className="text-sm text-muted-foreground mb-5">
        Top FX setups ranked by composite score differential. Regime-aware
        filtering applied.
      </p>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {pairs.map((p, idx) => {
          const { direction, pairCode, base, quote } = parsePair(p.pair ?? "");
          const isLong = direction === "Long";
          const barWidth = Math.min(
            100,
            (Math.abs(p.score_diff ?? 0) / MAX_BAR) * 100,
          );
          return (
            <div
              key={(p.pair ?? "") + idx}
              className="border border-border bg-card p-5 flex flex-col gap-3"
            >
              {/* Pair name */}
              <div className="flex items-baseline gap-2 flex-wrap">
                <span
                  className={cn(
                    "text-xs uppercase tracking-wider font-medium",
                    isLong
                      ? "text-emerald-700 dark:text-emerald-400"
                      : "text-red-700 dark:text-red-400",
                  )}
                >
                  {direction}
                </span>
                <span className="font-serif text-xl font-bold text-foreground">
                  {pairCode}
                </span>
                <span className="ml-auto text-[10px] text-muted-foreground font-tabular">
                  #{idx + 1}
                </span>
              </div>

              {/* Score differential */}
              <div className="flex items-baseline gap-2">
                <span className="font-tabular text-3xl font-bold text-foreground">
                  {(p.score_diff ?? 0).toFixed(1)}
                </span>
                <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
                  score diff
                </span>
              </div>

              {/* Confidence */}
              <div>
                <span
                  className={cn(
                    "inline-block text-[10px] uppercase tracking-wider px-1.5 py-0.5 border bg-background",
                    confidenceBorder[p.confidence as string],
                  )}
                >
                  {p.confidence} confidence
                </span>
              </div>

              {/* Trade ticket */}
              {p.ticket ? (
                <div className="border-t border-border pt-3 flex flex-col gap-2">
                  <div className="flex items-baseline justify-between">
                    <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
                      Ticket · market order
                    </span>
                    <span className="text-[10px] font-tabular text-muted-foreground">
                      valid to {p.ticket.expires}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                        Entry
                      </p>
                      <p className="font-tabular text-sm font-medium text-foreground">
                        {fmtPrice(p.ticket.entry, pairCode)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                        Stop
                      </p>
                      <p className="font-tabular text-sm font-medium text-red-700 dark:text-red-400">
                        {fmtPrice(p.ticket.stop, pairCode)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                        Target
                      </p>
                      <p className="font-tabular text-sm font-medium text-emerald-700 dark:text-emerald-400">
                        {fmtPrice(p.ticket.target, pairCode)}
                      </p>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                        Size
                      </p>
                      <p className="font-tabular text-xs text-foreground">
                        {p.ticket.lots >= 0.01
                          ? `${p.ticket.lots.toFixed(2)} lots`
                          : `${p.ticket.units} units`}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                        Risk
                      </p>
                      <p className="font-tabular text-xs text-foreground">
                        ${p.ticket.risk_usd.toFixed(0)} / {p.ticket.risk_pct}%
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                        R:R
                      </p>
                      <p className="font-tabular text-xs text-foreground">
                        {p.ticket.risk_reward.toFixed(1)} · {p.ticket.stop_pips.toFixed(0)}p stop
                      </p>
                    </div>
                  </div>
                  {p.ticket.drivers.length > 0 && (
                    <ul className="text-[10px] text-muted-foreground leading-relaxed list-disc pl-3">
                      {p.ticket.drivers.slice(0, 3).map((d, di) => (
                        <li key={di}>{d}</li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : (
                <p className="text-[10px] text-amber-600 dark:text-amber-400 border-t border-border pt-3">
                  No ticket — no usable price history for this pair.
                </p>
              )}

              {/* Base / Quote scores */}
              <div className="grid grid-cols-2 gap-2 border-t border-border pt-3">
                <div className="min-w-0">
                  <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                    Base · {base}
                  </p>
                  <p
                    className={cn(
                      "font-tabular text-sm font-medium",
                      scoreColor(p.base_score ?? 0),
                    )}
                  >
                    {(p.base_score ?? 0) > 0 ? "+" : ""}
                    {(p.base_score ?? 0).toFixed(1)}
                  </p>
                </div>
                <div className="min-w-0">
                  <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                    Quote · {quote}
                  </p>
                  <p
                    className={cn(
                      "font-tabular text-sm font-medium",
                      scoreColor(p.quote_score ?? 0),
                    )}
                  >
                    {(p.quote_score ?? 0) > 0 ? "+" : ""}
                    {(p.quote_score ?? 0).toFixed(1)}
                  </p>
                </div>
              </div>

              {/* Score bar */}
              <div className="flex flex-col gap-1">
                <div className="h-1.5 w-full bg-muted relative overflow-hidden">
                  <div
                    className={cn(
                      "h-full",
                      isLong ? "bg-emerald-500" : "bg-red-500",
                    )}
                    style={{ width: `${barWidth}%` }}
                  />
                </div>
                <div className="flex justify-between text-[9px] text-muted-foreground/60 font-tabular">
                  <span>0</span>
                  <span>{MAX_BAR}</span>
                </div>
              </div>

              {/* Note */}
              <p className="text-xs text-muted-foreground italic leading-relaxed">
                {p.note}
              </p>
            </div>
          );
        })}
      </div>

      <p className="mt-4 text-[10px] text-muted-foreground/80">
        {pairs.length} setups surfaced · ranked by score differential · bar
        scaled to max {MAX_BAR}. Data timestamp: {data.timestamp ?? ""}
      </p>
    </div>
  );
}

export default BestPairsPage;
