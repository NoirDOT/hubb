"use client";

// SentimentPage — live headline sentiment from the macro pipeline's RSS feed.
//
// Why this replaces the old Alpaca + social panels:
//   • Alpaca news needs ALPACA_API_KEY, which is not set.
//   • Reddit, StockTwits and X block cloud IPs or need paid tokens. The social
//     fetcher returned 0 posts from every source.
// The macro pipeline already reads public RSS feeds and tags each headline as
// Bullish / Bearish / Neutral with a currency. That part works with no key, so
// this page shows it. It is context for risk appetite, not a trade signal.

import { useMemo } from "react";
import { Loader2 } from "lucide-react";
import { useMacroData } from "@/lib/quant-macro/use-macro-data";
import { MacroFreshnessBadge } from "@/components/quantmacro/macro-freshness-badge";
import { cn } from "@/lib/utils";

const CCYS = ["USD", "EUR", "GBP", "JPY", "AUD", "CAD", "NZD", "CHF"];

interface Headline {
  title?: string;
  link?: string;
  source?: string;
  sentiment?: string;
  impact?: string;
  currency?: string;
  relative_time?: string;
}

function tone(s: string) {
  if (s === "Bullish") return "text-emerald-700 dark:text-emerald-400 border-emerald-500/40";
  if (s === "Bearish") return "text-red-700 dark:text-red-400 border-red-500/40";
  return "text-muted-foreground border-border";
}

export function SentimentPage() {
  const { data, loading: macroLoading, error: macroError, source: dataSource, refetch } = useMacroData();
  const loading = macroLoading && !data;
  const error = macroError != null;

  const news = (data?.news ?? []) as Headline[];

  const summary = useMemo(() => {
    const counts = { Bullish: 0, Bearish: 0, Neutral: 0 };
    const byCcy: Record<string, { bull: number; bear: number; neutral: number }> = {};
    for (const n of news) {
      const s = String(n.sentiment ?? "Neutral");
      if (s === "Bullish") counts.Bullish++;
      else if (s === "Bearish") counts.Bearish++;
      else counts.Neutral++;
      const c = String(n.currency ?? "USD").toUpperCase();
      if (!byCcy[c]) byCcy[c] = { bull: 0, bear: 0, neutral: 0 };
      if (s === "Bullish") byCcy[c].bull++;
      else if (s === "Bearish") byCcy[c].bear++;
      else byCcy[c].neutral++;
    }
    return { counts, byCcy, total: news.length };
  }, [news]);

  const bullish = news.filter((n) => n.sentiment === "Bullish").slice(0, 8);
  const bearish = news.filter((n) => n.sentiment === "Bearish").slice(0, 8);
  const total = summary.total || 1;

  if (loading) {
    return (
      <div className="p-6 max-w-5xl">
        <div className="mb-6">
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">Quant Macro</p>
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">News Sentiment</h1>
        </div>
        <div className="flex items-center justify-center gap-2 border border-border bg-card py-12">
          <Loader2 size={16} className="animate-spin text-muted-foreground" />
          <span className="text-sm text-muted-foreground">Loading…</span>
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="p-6 max-w-5xl">
        <div className="mb-6">
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">Quant Macro</p>
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">News Sentiment</h1>
        </div>
        <div className="border border-destructive/40 bg-destructive/5 p-4 text-center">
          <p className="text-sm text-foreground mb-2">Failed to load the macro snapshot.</p>
          <button onClick={() => refetch()} className="text-xs border border-border px-3 py-1.5">
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 max-w-5xl space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">Quant Macro</p>
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">News Sentiment</h1>
          <div className="mt-2">
            <MacroFreshnessBadge source={dataSource} at={(data as any)?._generatedAt || (data as any)?.timestamp} />
          </div>
        </div>
      </div>

      <p className="text-sm text-muted-foreground max-w-3xl">
        Headline sentiment from the live RSS feed in the macro pipeline. Each headline is
        tagged Bullish / Bearish / Neutral by keyword rules. This is a risk-appetite backdrop,
        not a trade signal. Social feeds (Reddit, StockTwits, X) need API keys or block cloud
        IPs, so they are not shown.
      </p>

      {news.length === 0 ? (
        <div className="border border-border bg-card p-6 text-sm text-muted-foreground">
          No headlines in the latest snapshot. Run the macro pipeline to fetch live news.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="border border-border bg-card p-4">
              <div className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1">Headlines</div>
              <div className="font-serif text-3xl">{summary.total}</div>
            </div>
            <div className="border border-emerald-500/40 bg-emerald-50/40 dark:bg-emerald-950/20 p-4">
              <div className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1">Bullish</div>
              <div className="font-serif text-3xl text-positive">
                {summary.counts.Bullish}{" "}
                <span className="text-sm text-muted-foreground">{Math.round((summary.counts.Bullish / total) * 100)}%</span>
              </div>
            </div>
            <div className="border border-red-500/40 bg-red-50/40 dark:bg-red-950/20 p-4">
              <div className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1">Bearish</div>
              <div className="font-serif text-3xl text-negative">
                {summary.counts.Bearish}{" "}
                <span className="text-sm text-muted-foreground">{Math.round((summary.counts.Bearish / total) * 100)}%</span>
              </div>
            </div>
            <div className="border border-border bg-card p-4">
              <div className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1">Neutral</div>
              <div className="font-serif text-3xl text-muted-foreground">
                {summary.counts.Neutral}{" "}
                <span className="text-sm">{Math.round((summary.counts.Neutral / total) * 100)}%</span>
              </div>
            </div>
          </div>

          <div className="border border-border bg-card">
            <div className="px-4 py-2 border-b border-border">
              <h2 className="text-sm font-medium">By currency</h2>
            </div>
            <div className="p-4 grid grid-cols-2 sm:grid-cols-4 gap-2">
              {CCYS.filter((c) => summary.byCcy[c]).map((c) => {
                const row = summary.byCcy[c];
                const n = row.bull + row.bear + row.neutral;
                const score = n ? (row.bull - row.bear) / n : 0;
                return (
                  <div key={c} className="border border-border p-2.5">
                    <div className="flex items-baseline justify-between">
                      <span className="font-bold text-sm">{c}</span>
                      <span className={cn("text-xs font-tabular", score > 0.05 ? "text-positive" : score < -0.05 ? "text-negative" : "text-muted-foreground")}>
                        {score > 0 ? "+" : ""}{score.toFixed(2)}
                      </span>
                    </div>
                    <div className="mt-1 text-[10px] text-muted-foreground">
                      {row.bull} bull · {row.neutral} flat · {row.bear} bear
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {[
              { label: "Bullish headlines", rows: bullish },
              { label: "Bearish headlines", rows: bearish },
            ].map((block) => (
              <div key={block.label} className="border border-border bg-card">
                <div className="px-4 py-2 border-b border-border">
                  <h2 className="text-sm font-medium">{block.label}</h2>
                </div>
                <div className="p-3 space-y-2">
                  {block.rows.length === 0 ? (
                    <p className="text-xs text-muted-foreground">None in the latest snapshot.</p>
                  ) : (
                    block.rows.map((n, i) => (
                      <a
                        key={i}
                        href={n.link || "#"}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block border border-border p-2.5 hover:border-foreground/40"
                      >
                        <div className="flex items-center gap-2 text-[10px] text-muted-foreground mb-1">
                          <span>{n.source}</span>
                          {n.relative_time && <span>· {n.relative_time}</span>}
                          {n.currency && <span className="ml-auto border border-border px-1">{n.currency}</span>}
                          <span className={cn("border px-1", tone(String(n.sentiment)))}>{n.sentiment}</span>
                        </div>
                        <p className="text-xs text-foreground leading-relaxed">{n.title}</p>
                      </a>
                    ))
                  )}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

export default SentimentPage;
