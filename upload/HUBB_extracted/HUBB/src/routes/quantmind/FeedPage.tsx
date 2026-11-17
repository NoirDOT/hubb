"use client";

import { useEffect, useMemo, useState } from "react";
import { Loader2, RefreshCw, Play } from "lucide-react";
import { cn } from "@/lib/utils";
import type { QmArticle, SourceType } from "@/types/quant-mind";

// ─── Helpers ────────────────────────────────────────────────────────────────

const SOURCE_TYPE_COLOR: Record<string, string> = {
  substack: "border-violet-500/40 text-violet-600 dark:text-violet-400",
  blog: "border-amber-500/40 text-amber-600 dark:text-amber-400",
  aggregator: "border-emerald-500/40 text-emerald-600 dark:text-emerald-400",
  research: "border-rose-500/40 text-rose-600 dark:text-rose-400",
  data: "border-foreground/40 text-foreground",
  tools: "border-foreground/40 text-foreground",
  academic: "border-rose-500/40 text-rose-600 dark:text-rose-400",
  newsletter: "border-violet-500/40 text-violet-600 dark:text-violet-400",
  twitter_x: "border-amber-500/40 text-amber-600 dark:text-amber-400",
  reddit: "border-amber-500/40 text-amber-600 dark:text-amber-400",
  youtube: "border-rose-500/40 text-rose-600 dark:text-rose-400",
  github: "border-foreground/40 text-foreground",
  other: "border-border text-muted-foreground",
};

const SOURCE_TYPE_OPTIONS: { id: "all" | SourceType; label: string }[] = [
  { id: "all", label: "All" },
  { id: "substack", label: "Substack" },
  { id: "aggregator", label: "Aggregator" },
  { id: "blog", label: "Blog" },
  { id: "research", label: "Research" },
  { id: "data", label: "Data" },
  { id: "tools", label: "Tools" },
];

function fmtDate(iso: string): string {
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    return d.toISOString().slice(0, 10);
  } catch {
    return iso;
  }
}

function preview(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

// ─── Chip ───────────────────────────────────────────────────────────────────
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
      className={cn(
        "px-2 py-0.5 text-xs border transition-colors",
        active
          ? "bg-foreground text-background border-foreground"
          : "bg-transparent text-muted-foreground border-border hover:border-foreground hover:text-foreground"
      )}
    >
      {children}
    </button>
  );
}

// ─── Article row ─────────────────────────────────────────────────────────────
function ArticleRow({ a }: { a: QmArticle }) {
  return (
    <article className="px-4 py-4 border-b border-border last:border-b-0 hover:bg-muted/20 transition-colors">
      <div className="flex items-start gap-4">
        <div className="flex-1 min-w-0">
          {/* Top line */}
          <div className="flex flex-wrap items-center gap-2 mb-1.5">
            <span
              className={cn(
                "text-[10px] uppercase tracking-wider px-1.5 py-0.5 border",
                SOURCE_TYPE_COLOR[a.source_type ?? "other"] || SOURCE_TYPE_COLOR.other
              )}
            >
              {a.source_name}
            </span>
            {(a.extracted_ideas_count ?? 0) > 0 && (
              <span className="text-[10px] uppercase tracking-wider border border-emerald-500/40 text-emerald-600 dark:text-emerald-400 px-1.5 py-0.5">
                {(a.extracted_ideas_count ?? 0)} idea{(a.extracted_ideas_count ?? 0) === 1 ? "" : "s"}
              </span>
            )}
            <span className="text-[11px] text-muted-foreground ml-auto font-tabular">
              {fmtDate(a.fetched_at ?? "")}
            </span>
          </div>

          {/* Title */}
          <p className="text-sm font-medium text-foreground mb-1.5 leading-snug">
            {a.title}
          </p>

          {/* Preview */}
          <p className="text-xs text-muted-foreground leading-relaxed line-clamp-2">
            {preview(a.content_text ?? "")}
          </p>

          {/* Tags row */}
          <div className="flex flex-wrap items-center gap-1.5 mt-2">
            <span className="text-[10px] uppercase tracking-wider border border-border px-1.5 py-0.5 text-muted-foreground">
              {a.source_type}
            </span>
            <span className="text-[10px] border border-border px-1.5 py-0.5 text-muted-foreground font-tabular">
              {(a.word_count ?? 0).toLocaleString()} words
            </span>
          </div>
        </div>

        {/* Right rail — relevance */}
        <div className="shrink-0 text-right pl-2">
          <p className="font-serif text-lg font-tabular text-foreground">
            {Math.round((a.relevance_score ?? 0) * 100)}%
          </p>
          <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
            relevance
          </p>
        </div>
      </div>
    </article>
  );
}

// ─── Page ───────────────────────────────────────────────────────────────────
interface FeedResponse {
  articles: QmArticle[];
  total: number;
  _source: "sample" | "live";
}

interface CrawlResponse {
  ok: boolean;
  newCount?: number;
  sourcesCrawled?: number;
  articles?: QmArticle[];
  message?: string;
  error?: string;
  _fallback?: boolean;
}

export function FeedPage() {
  const [articles, setArticles] = useState<QmArticle[]>([]);
  const [source, setSource] = useState<"all" | SourceType>("all");
  const [crawling, setCrawling] = useState(false);
  const [runningPipeline, setRunningPipeline] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{
    kind: "success" | "error" | "info";
    message: string;
  } | null>(null);
  const [dataSource, setDataSource] = useState<"sample" | "live" | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/quant-mind/articles");
      if (!res.ok) throw new Error(`API ${res.status}`);
      const data: FeedResponse = await res.json();
      setArticles(data.articles || []);
      setDataSource(data._source || "sample");
    } catch (e: unknown) {
      setError((e instanceof Error ? e.message : String(e)) || "Failed to load articles");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  // Auto-dismiss toast after 8s
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 8000);
    return () => clearTimeout(t);
  }, [toast]);

  async function handleCrawl() {
    setCrawling(true);
    setToast({
      kind: "info",
      message: "Crawling sources — this may take up to 1 minute...",
    });
    try {
      const res = await fetch("/api/quant-mind/crawl", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data: CrawlResponse = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `Crawl failed (HTTP ${res.status})`);
      }
      // Refresh article list
      await load();
      setToast({
        kind: data._fallback ? "info" : "success",
        message:
          data.message ||
          `Crawled ${data.sourcesCrawled ?? 0} sources, found ${
            data.newCount ?? 0
          } new articles.`,
      });
    } catch (e: unknown) {
      setToast({
        kind: "error",
        message: `Crawl failed: ${(e instanceof Error ? e.message : String(e)) || "unknown error"}. Showing existing DB articles only.`,
      });
    } finally {
      setCrawling(false);
    }
  }

  async function handleRunPipeline() {
    setRunningPipeline(true);
    setToast({
      kind: "info",
      message: "Running pipeline — this may take up to 2 minutes...",
    });
    try {
      const res = await fetch("/api/quant-mind/run-pipeline", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `Pipeline failed (HTTP ${res.status})`);
      }
      // Refresh article list to reflect new articles/ideas
      await load();
      setToast({
        kind: "success",
        message:
          data.message ||
          `Pipeline complete. ${data.newArticles ?? 0} articles, ${
            data.totalIdeas ?? 0
          } ideas, report ${data.reportId ?? ""}.`,
      });
    } catch (e: unknown) {
      setToast({
        kind: "error",
        message: `Pipeline failed: ${(e instanceof Error ? e.message : String(e)) || "unknown error"}.`,
      });
    } finally {
      setRunningPipeline(false);
    }
  }

  const busy = crawling || runningPipeline;

  const filtered = useMemo(() => {
    if (source === "all") return articles;
    return articles.filter((a) => a.source_type === source);
  }, [articles, source]);

  return (
    <div className="p-6 max-w-4xl">
      {/* Header */}
      <div className="mb-6">
        <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
          Quant Mind
        </p>
        <h1 className="font-serif text-display-md text-foreground">Knowledge Feed</h1>
        <p className="text-muted-foreground text-sm mt-1">
          Crawled research and news — scored for relevance and backtestability
        </p>
      </div>

      {/* Toast */}
      {toast && (
        <div
          role="status"
          className={cn(
            "mb-4 px-4 py-3 border text-sm flex items-start gap-2",
            toast.kind === "success" &&
              "border-emerald-500/40 bg-emerald-500/5 text-emerald-700 dark:text-emerald-300",
            toast.kind === "error" &&
              "border-rose-500/40 bg-rose-500/5 text-rose-700 dark:text-rose-300",
            toast.kind === "info" &&
              "border-amber-500/40 bg-amber-500/5 text-amber-700 dark:text-amber-300"
          )}
        >
          <span className="flex-1">{toast.message}</span>
          <button
            type="button"
            aria-label="Dismiss"
            onClick={() => setToast(null)}
            className="text-xs uppercase tracking-wider hover:opacity-70"
          >
            ✕
          </button>
        </div>
      )}

      {/* Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
        <div className="flex flex-wrap items-center gap-1">
          {SOURCE_TYPE_OPTIONS.map((chip) => (
            <Chip
              key={chip.id}
              active={source === chip.id}
              onClick={() => setSource(chip.id)}
            >
              {chip.label}
            </Chip>
          ))}
        </div>
        <div className="flex items-center gap-2">
          {dataSource === "sample" && (
            <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-amber-500/40 text-amber-600 dark:text-amber-400">
              Sample data
            </span>
          )}
          {dataSource === "live" && (
            <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-emerald-500/40 text-emerald-600 dark:text-emerald-400">
              Live data
            </span>
          )}
          <button
            onClick={handleCrawl}
            disabled={busy}
            className="inline-flex items-center gap-1.5 text-xs border border-border px-3 py-1.5 text-muted-foreground hover:text-foreground hover:border-foreground transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <RefreshCw size={12} className={cn(crawling ? "animate-spin" : "")} />
            {crawling ? "Crawling..." : "Crawl Sources"}
          </button>
          <button
            onClick={handleRunPipeline}
            disabled={busy}
            className="inline-flex items-center gap-1.5 text-xs border border-foreground bg-foreground text-background px-3 py-1.5 hover:bg-foreground/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Play size={12} className={cn(runningPipeline ? "animate-spin" : "")} />
            {runningPipeline ? "Running..." : "Run Full Pipeline"}
          </button>
        </div>
      </div>

      {/* Loading */}
      {loading && (
        <div className="flex items-center justify-center gap-2 border border-border bg-card py-12">
          <Loader2 size={16} className="animate-spin text-muted-foreground" />
          <span className="text-sm text-muted-foreground">Loading...</span>
        </div>
      )}

      {/* Error */}
      {error && !loading && (
        <div className="border border-destructive/40 bg-destructive/5 p-4 text-center">
          <p className="text-sm text-foreground mb-2">
            Failed to load data — try refreshing
          </p>
          <button
            onClick={load}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-foreground text-foreground text-xs hover:bg-foreground hover:text-background transition-colors"
          >
            <RefreshCw size={12} />
            Retry
          </button>
        </div>
      )}

      {/* List */}
      {!loading && !error && (
        <div className="border border-border bg-card">
          {/* List header */}
          <div className="px-4 py-2 border-b border-border bg-muted/30 flex items-center justify-between">
            <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
              Articles
            </p>
            <span className="text-[11px] text-muted-foreground font-tabular">
              {filtered.length} of {articles.length}
            </span>
          </div>
          {filtered.length === 0 ? (
            <p className="px-4 py-10 text-sm text-muted-foreground text-center">
              No articles match the current filter.
            </p>
          ) : (
            <div className="max-h-[60vh] overflow-y-auto">
              {filtered.map((a, i) => (
                <ArticleRow key={`${a.url}-${i}`} a={a} />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default FeedPage;
