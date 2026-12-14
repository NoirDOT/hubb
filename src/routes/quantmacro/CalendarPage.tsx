"use client";
import { normalizeMacroDataSource } from "@/lib/quant-macro/data-source";

import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import type { CalendarEvent, MacroData } from "@/types/quant-macro";
import { cn } from "@/lib/utils";
import { PreTradeSheet } from "./PreTradeSheet";

const currencyText: Record<string, string> = {
  USD: "text-sky-600 dark:text-sky-400",
  EUR: "text-blue-600 dark:text-blue-400",
  GBP: "text-purple-600 dark:text-purple-400",
  JPY: "text-rose-600 dark:text-rose-400",
  AUD: "text-emerald-600 dark:text-emerald-400",
  CAD: "text-amber-600 dark:text-amber-400",
  NZD: "text-teal-600 dark:text-teal-400",
  CHF: "text-violet-600 dark:text-violet-400",
};

const impactDot: Record<NonNullable<CalendarEvent["importance"]>, string> = {
  high: "bg-red-500",
  medium: "bg-amber-500",
  low: "bg-muted-foreground/40",
};

type Filter = "all" | "high" | "medium" | "low";

const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "high", label: "High" },
  { id: "medium", label: "Medium" },
  { id: "low", label: "Low" },
];

function formatDateHeader(dateStr: string): string {
  const d = new Date(dateStr + "T00:00:00");
  return d.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function CalendarPage() {
  const [data, setData] = useState<MacroData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [dataSource, setDataSource] = useState<"live" | "snapshot" | "sample">("sample");
  const [filter, setFilter] = useState<Filter>("all");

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

  const events = data?.calendar ?? [];
  const todayDate = (data?.timestamp ?? "").slice(0, 10);

  const filtered = useMemo(() => {
    if (filter === "all") return events;
    return events.filter((e) => e.importance === filter);
  }, [events, filter]);

  const grouped = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    for (const e of filtered) {
      const list = map.get(e.date) ?? [];
      list.push(e);
      map.set(e.date, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => (a.time ?? "").localeCompare(b.time ?? ""));
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [filtered]);

  // Playbook per event: what a print above and below the forecast means.
  const playbooks = data?.calendar_playbooks ?? [];
  const pbMap = useMemo(() => {
    const m = new Map<string, (typeof playbooks)[number]>();
    for (const pb of playbooks) {
      m.set(`${pb.date}|${pb.time}|${pb.currency}|${pb.event}`, pb);
    }
    return m;
  }, [playbooks]);

  const highCount = events.filter((e) => e.importance === "high").length;
  const medCount = events.filter((e) => e.importance === "medium").length;

  if (loading) {
    return (
      <div className="p-6 max-w-5xl">
        <div className="mb-6">
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
            Quant Macro
          </p>
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">
            Economic Calendar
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
            Economic Calendar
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
            Economic Calendar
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

      <div className="flex flex-wrap items-center gap-2 mb-4">
        <div className="flex items-center gap-1.5">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              onClick={() => setFilter(f.id)}
              className={cn(
                "text-xs uppercase tracking-wider px-2.5 py-1 border transition-colors",
                filter === f.id
                  ? "border-foreground bg-foreground text-background"
                  : "border-border text-muted-foreground hover:text-foreground hover:border-foreground/40",
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-2">
          <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-red-500/40 text-red-600 dark:text-red-400">
            High impact · {highCount}
          </span>
          <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-amber-500/40 text-amber-600 dark:text-amber-400">
            Medium impact · {medCount}
          </span>
        </div>
      </div>

      <PreTradeSheet events={events} />

      <div className="border border-border max-h-[75vh] overflow-y-auto">
        {/* ── Column headers ─────────────────────────────────────────────── */}
        {/* Same grid template as the row cells (10px impact dot, 44/52px time, */}
        {/* 40/48px currency, 1fr event, 44/64px forecast, 44/64px previous, */}
        {/* 44/72px actual). Non-sticky — just sits at the top of the table so */}
        {/* the columns are labeled. The per-day date strip below is sticky at */}
        {/* top-0 to provide context while scrolling through the week. */}
        <div className="grid grid-cols-[10px_44px_40px_1fr_44px_44px_44px] sm:grid-cols-[10px_52px_48px_1fr_64px_64px_72px] gap-2 sm:gap-3 items-center px-4 py-2 bg-muted/60 border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground font-medium">
          <span aria-hidden />
          <span>Time</span>
          <span>Ccy</span>
          <span>Event</span>
          <span className="text-right">Forecast</span>
          <span className="text-right">Previous</span>
          <span className="text-right">Actual</span>
        </div>

        {grouped.length === 0 && (
          <div className="p-8 text-center text-sm text-muted-foreground">
            No events match this filter.
          </div>
        )}
        {grouped.map(([date, list]) => (
          <div key={date}>
            <div className="sticky top-0 z-10 flex items-center gap-2 px-4 py-2 bg-muted/30 border-b border-border">
              <span className="text-xs font-medium uppercase tracking-wider text-foreground">
                {formatDateHeader(date)}
              </span>
              {date === todayDate && (
                <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 bg-foreground text-background">
                  Today
                </span>
              )}
              <span className="ml-auto text-[10px] text-muted-foreground">
                {list.length} event{list.length === 1 ? "" : "s"}
              </span>
            </div>

            {list.map((e, i) => (
              <div
                key={`${date}-${i}`}
                className={cn(
                  "grid grid-cols-[10px_44px_40px_1fr_44px_44px_44px] sm:grid-cols-[10px_52px_48px_1fr_64px_64px_72px] gap-2 sm:gap-3 items-center px-4 py-2.5 border-b border-border",
                  i === list.length - 1 && "border-b-0",
                )}
              >
                <span
                  className={cn(
                    "inline-block h-2 w-2",
                    impactDot[e.importance as NonNullable<CalendarEvent["importance"]>],
                  )}
                  aria-label={`${e.importance} impact`}
                />
                <span className="font-tabular text-xs text-muted-foreground">
                  {e.time}
                </span>
                <span
                  className={cn(
                    "text-[10px] font-bold tracking-wider",
                    currencyText[e.currency ?? ""] ?? "text-muted-foreground",
                  )}
                >
                  {e.currency}
                </span>
                <div className="min-w-0">
                  <p className="text-sm text-foreground truncate">{e.event}</p>
                  {(() => {
                    const pb = pbMap.get(
                      `${e.date}|${e.time}|${e.currency}|${e.event}`,
                    );
                    if (!pb || pb.above === "mixed") return null;
                    const good = pb.above === "good";
                    return (
                      <p className="text-[10px] text-muted-foreground truncate">
                        Above {e.forecast || "forecast"} is{" "}
                        {good ? "good" : "bad"} for {e.currency} · below is{" "}
                        {good ? "bad" : "good"}
                      </p>
                    );
                  })()}
                </div>
                <span className="font-tabular text-xs text-muted-foreground text-right">
                  {e.forecast || "—"}
                </span>
                <span className="font-tabular text-xs text-muted-foreground/70 text-right">
                  {e.previous || "—"}
                </span>
                <span className="font-tabular text-xs text-right">
                  {e.actual ? (
                    <span className="text-foreground">{e.actual}</span>
                  ) : (
                    <span className="text-muted-foreground/40">—</span>
                  )}
                </span>
              </div>
            ))}
          </div>
        ))}
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {filtered.length} of {events.length} events shown ·{" "}
          {grouped.length} session day{grouped.length === 1 ? "" : "s"}
        </p>
        <p className="text-[10px] text-muted-foreground/70">
          Last updated {data.timestamp}
        </p>
      </div>
    </div>
  );
}

export default CalendarPage;
