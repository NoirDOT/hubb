"use client";
import { normalizeMacroDataSource } from "@/lib/quant-macro/data-source";

import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import type { MacroData, NewsItem } from "@/types/quant-macro";

// ─── Helpers ─────────────────────────────────────────────────────────────
const SENTIMENT_DOT: Record<string, string> = {
  Bullish: "bg-chart-1",
  Neutral: "bg-muted-foreground",
  Bearish: "bg-destructive",
};

const IMPACT_CLASS: Record<string, string> = {
  High: "text-destructive border-destructive/40",
  Medium: "text-amber-600 dark:text-amber-400 border-amber-500/40",
  Low: "text-muted-foreground border-border",
};

function formatPub(pub: string): string {
  try {
    const d = new Date(pub);
    if (isNaN(d.getTime())) return pub;
    return d.toISOString().slice(0, 10);
  } catch {
    return pub;
  }
}

function timeLabel(n: NewsItem): string {
  return n.relative_time && n.relative_time.trim().length > 0
    ? n.relative_time
    : formatPub(n.pub ?? "");
}

// ─── Chip ────────────────────────────────────────────────────────────────
function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`text-xs uppercase tracking-wider px-2.5 py-1 border transition-colors ${
        active
          ? "border-primary bg-primary text-primary-foreground"
          : "border-border bg-card text-muted-foreground hover:text-foreground hover:border-foreground/40"
      }`}
    >
      {children}
    </button>
  );
}

// ─── News row ────────────────────────────────────────────────────────────
function NewsRow({ n }: { n: NewsItem }) {
  return (
    <article className="flex gap-3 px-4 py-3 border-b border-border last:border-b-0 hover:bg-muted/20 transition-colors">
      <span
        className={`mt-1.5 inline-block w-2 h-2 shrink-0 ${SENTIMENT_DOT[n.sentiment as string]}`}
        aria-label={n.sentiment as string}
        title={n.sentiment as string}
      />
      <div className="flex-1 min-w-0">
        <a
          href={n.link}
          target="_blank"
          rel="noopener noreferrer"
          className="text-sm font-medium text-foreground hover:underline underline-offset-2"
        >
          {n.title}
        </a>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1.5 text-[11px] text-muted-foreground">
          <span>{n.source}</span>
          <span aria-hidden>·</span>
          <span className="font-tabular">{timeLabel(n)}</span>
          <span aria-hidden>·</span>
          <span
            className={`uppercase tracking-wider px-1 py-0 border ${IMPACT_CLASS[n.impact as string]}`}
          >
            {n.impact}
          </span>
          {n.currency && (
            <span className="ml-auto inline-block text-[10px] uppercase tracking-widest px-1.5 py-0.5 border border-border">
              {n.currency}
            </span>
          )}
        </div>
      </div>
    </article>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────
const CANONICAL_CCYS = ["USD", "EUR", "GBP", "JPY", "AUD", "CAD", "NZD", "CHF"];
const SENTIMENTS = ["Bullish", "Neutral", "Bearish"] as const;

export function NewsfeedPage() {
  const [data, setData] = useState<MacroData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [dataSource, setDataSource] = useState<"live" | "snapshot" | "sample">("sample");
  const [ccyFilter, setCcyFilter] = useState<string>("All");
  const [sentimentFilter, setSentimentFilter] = useState<string>("All");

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

  const news = data?.news ?? [];

  const currencies = useMemo(() => {
    const present = new Set(news.map((n) => n.currency));
    return CANONICAL_CCYS.filter((c) => present.has(c));
  }, [news]);

  const filtered = useMemo(() => {
    return news.filter((n) => {
      if (ccyFilter !== "All" && n.currency !== ccyFilter) return false;
      if (sentimentFilter !== "All" && n.sentiment !== sentimentFilter) return false;
      return true;
    });
  }, [news, ccyFilter, sentimentFilter]);

  if (loading) {
    return (
      <div className="p-6 max-w-5xl">
        <div className="mb-6">
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
            Quant Macro
          </p>
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">
            Live Newsfeed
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
            Live Newsfeed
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
            Live Newsfeed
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
        Aggregated FX headlines from FXStreet, MarketWatch, ForexLive and
        Investing.com with keyword-based sentiment and impact classification.
      </p>

      {/* Filter bar */}
      <div className="space-y-2 mb-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[10px] uppercase tracking-widest text-muted-foreground mr-1">
            Currency
          </span>
          <Chip active={ccyFilter === "All"} onClick={() => setCcyFilter("All")}>
            All
          </Chip>
          {currencies.map((c) => (
            <Chip
              key={c}
              active={ccyFilter === c}
              onClick={() => setCcyFilter(c)}
            >
              {c}
            </Chip>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[10px] uppercase tracking-widest text-muted-foreground mr-1">
            Sentiment
          </span>
          <Chip
            active={sentimentFilter === "All"}
            onClick={() => setSentimentFilter("All")}
          >
            All
          </Chip>
          {SENTIMENTS.map((s) => (
            <Chip
              key={s}
              active={sentimentFilter === s}
              onClick={() => setSentimentFilter(s)}
            >
              {s}
            </Chip>
          ))}
        </div>
      </div>

      {/* News list */}
      <div className="border border-border bg-card">
        <div className="px-4 py-2 border-b border-border bg-muted/30 flex items-center justify-between">
          <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
            Headlines
          </p>
          <span className="text-[11px] text-muted-foreground font-tabular">
            {filtered.length} of {news.length}
          </span>
        </div>
        <div className="max-h-[70vh] overflow-y-auto">
          {filtered.length === 0 ? (
            <p className="px-4 py-8 text-sm text-muted-foreground text-center">
              No headlines match the current filters.
            </p>
          ) : (
            filtered.map((n, i) => <NewsRow key={`${n.link}-${i}`} n={n} />)
          )}
        </div>
      </div>

      <p className="text-xs text-muted-foreground mt-3">
        Sentiment derived from keyword matching against bullish/bearish lexicons;
        impact scored by source-priority and event-flag heuristics. Last updated:{" "}
        <span className="font-tabular">{data.timestamp}</span>
      </p>
    </div>
  );
}

export default NewsfeedPage;
