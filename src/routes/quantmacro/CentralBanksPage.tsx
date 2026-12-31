"use client";
import { useMacroData } from "@/lib/quant-macro/use-macro-data";
import { MacroFreshnessBadge } from "@/components/quantmacro/macro-freshness-badge";

import { useEffect, useState } from "react";
import { Calendar, Loader2 } from "lucide-react";
import type { CentralBank, MacroData } from "@/types/quant-macro";
import { cn } from "@/lib/utils";

const biasBorder: Record<string, string> = {
  HAWKISH: "border-emerald-500/60 text-emerald-700 dark:text-emerald-400",
  NEUTRAL: "border-border text-muted-foreground",
  DOVISH: "border-red-500/60 text-red-700 dark:text-red-400",
};

const biasBg: Record<string, string> = {
  HAWKISH: "border-emerald-500/40",
  NEUTRAL: "border-border",
  DOVISH: "border-red-500/40",
};

function rateChangeColor(change: string): string {
  const m = String(change ?? "").match(/([+-]?\d+(?:\.\d+)?)([a-z%]*)/i);
  if (!m) return "text-muted-foreground";
  const sign = change.trim().startsWith("+")
    ? "up"
    : change.trim().startsWith("-")
      ? "down"
      : "hold";
  if (sign === "up") return "text-positive";
  if (sign === "down") return "text-negative";
  return "text-muted-foreground";
}

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Format a rate date: YYYY-MM-DD → "30 Dec 2026"; YYYY-MM → "Nov 2026". */
function formatRateDate(date: string): string {
  const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(date);
  if (!m) return date;
  const year = m[1];
  const month = MONTHS_SHORT[Number(m[2]) - 1] ?? m[2];
  if (!m[3]) return `${month} ${year}`;
  return `${m[3]} ${month} ${year}`;
}

/** Age of the rate observation in days (month dates count from month end). */
function rateAgeDays(date: string): number | null {
  const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(date);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = m[3] ? Number(m[3]) : new Date(year, month, 0).getDate();
  const t = new Date(year, month - 1, day).getTime();
  if (!Number.isFinite(t)) return null;
  return Math.floor((Date.now() - t) / (24 * 60 * 60 * 1000));
}

function confidenceColor(c: number): string {
  if (c > 75) return "bg-emerald-500";
  if (c >= 50) return "bg-amber-500";
  return "bg-red-500";
}

function confidenceText(c: number): string {
  if (c > 75) return "text-emerald-700 dark:text-emerald-400";
  if (c >= 50) return "text-amber-600 dark:text-amber-400";
  return "text-red-600 dark:text-red-400";
}

export function CentralBanksPage() {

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
            Central Banks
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
            Central Banks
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

  const banks = Array.isArray(data.central_banks) ? data.central_banks : [];
  const hawkish = banks.filter((b) => b.bias === "HAWKISH").length;
  const neutral = banks.filter((b) => b.bias === "NEUTRAL").length;
  const dovish = banks.filter((b) => b.bias === "DOVISH").length;

  const summary = [
    {
      label: "Hawkish",
      count: hawkish,
      cls: "border-emerald-500/40 text-emerald-700 dark:text-emerald-400",
      dot: "bg-emerald-500",
    },
    {
      label: "Neutral",
      count: neutral,
      cls: "border-border text-muted-foreground",
      dot: "bg-muted-foreground/40",
    },
    {
      label: "Dovish",
      count: dovish,
      cls: "border-red-500/40 text-red-700 dark:text-red-400",
      dot: "bg-red-500",
    },
  ];

  return (
    <div className="p-6 max-w-5xl">
      <div className="mb-6">
        <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
          Quant Macro
        </p>
        <div className="flex items-start justify-between gap-3">
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">
            Central Banks
          </h1>
          <MacroFreshnessBadge source={dataSource} at={(data as any)?._generatedAt || (data as any)?.timestamp} />
        </div>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-3 gap-3 mb-6">
        {summary.map((s) => (
          <div
            key={s.label}
            className={cn(
              "border bg-card p-4 flex flex-col gap-1",
              s.cls.split(" ")[0],
            )}
          >
            <div className="flex items-center gap-2">
              <span className={cn("inline-block h-2 w-2", s.dot)} />
              <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
                {s.label}
              </span>
            </div>
            <span className={cn("font-serif text-3xl font-bold", s.cls)}>
              {s.count}
            </span>
            <span className="text-[10px] text-muted-foreground">
              {s.count === 1 ? "bank" : "banks"}
            </span>
          </div>
        ))}
      </div>

      {/* Bank cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {banks.map((b) => (
          <div
            key={b.bank_name}
            className={cn(
              "border bg-card p-5 flex flex-col gap-3",
              biasBg[b.bias as string],
            )}
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-serif text-lg font-bold text-foreground">
                  {b.bank_name}
                </h3>
                <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
                  {b.currency}
                </span>
              </div>
              <span
                className={cn(
                  "text-[10px] uppercase tracking-wider px-1.5 py-0.5 border bg-background",
                  biasBorder[b.bias as string],
                )}
              >
                {b.bias}
              </span>
            </div>

            {/* Rate */}
            <div className="flex flex-col gap-1">
              <div className="flex items-baseline gap-3">
                <span className="font-tabular text-3xl font-bold text-foreground">
                  {(b.policy_rate ?? 0).toFixed(2)}%
                </span>
                <span
                  className={cn(
                    "font-tabular text-xs",
                    rateChangeColor(String(b.rate_change ?? "")),
                  )}
                >
                  {b.rate_change} · 3M
                </span>
              </div>
              <div
                className={cn(
                  "text-[11px]",
                  b.rate_date && (rateAgeDays(b.rate_date) ?? 0) > 45
                    ? "text-amber-500"
                    : "text-muted-foreground",
                )}
              >
                Rate date:{" "}
                <span className="font-medium">
                  {b.rate_date ? formatRateDate(b.rate_date) : "unknown"}
                </span>
                {b.rate_date && (rateAgeDays(b.rate_date) ?? 0) > 45
                  ? ` (${rateAgeDays(b.rate_date)} days old)`
                  : ""}
                {b.rate_source ? ` · ${b.rate_source}` : ""}
                {b.rate_note ? ` · ${b.rate_note}` : ""}
              </div>
            </div>

            {/* Analysis */}
            <p className="text-sm text-muted-foreground leading-relaxed">
              {b.analysis}
            </p>

            {/* Next meeting */}
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Calendar className="h-3.5 w-3.5" />
              <span>Next meeting · {b.next_meeting}</span>
            </div>

            {/* Data completeness — share of tracked fields live from FRED */}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
                  Data live
                </span>
                <span
                  className={cn(
                    "font-tabular text-xs font-medium",
                    b.data_live_pct != null
                      ? confidenceText(b.data_live_pct)
                      : "text-muted-foreground",
                  )}
                >
                  {b.data_live_pct != null ? `${b.data_live_pct}%` : "—"}
                </span>
              </div>
              <div className="h-1.5 w-full bg-muted relative overflow-hidden">
                <div
                  className={cn("h-full", confidenceColor(b.data_live_pct ?? 0))}
                  style={{ width: `${b.data_live_pct ?? 0}%` }}
                />
              </div>
            </div>
          </div>
        ))}
      </div>

      <p className="mt-4 text-[10px] text-muted-foreground/80">
        {banks.length} central banks tracked · data-live shows the share of
        tracked fields sourced live from free official feeds (FRED, central bank
        portals, BIS) (&gt;75 green, 50–75 amber, &lt;50 red); older snapshots
        without it show —. Rate dates older than 45 days show in amber. Data
        timestamp: {data.timestamp}
      </p>
    </div>
  );
}

export default CentralBanksPage;
