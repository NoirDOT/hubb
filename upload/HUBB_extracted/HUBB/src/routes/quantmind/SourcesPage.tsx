"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Loader2,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  ExternalLink,
  Database,
  Rss,
  Activity,
  Download,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { SourceCategory, SourcePriority, SourceType } from "@/types/quant-mind";

import { AlphaUniverseView } from "@/components/alpha/AlphaUniverseView";
import { SuggestedNextView } from "@/components/alpha/SuggestedNextView";
import { BookOpen, Globe, Lightbulb } from "lucide-react";

// ─── Types ──────────────────────────────────────────────────────────────────

interface QmSourceRow {
  name: string;
  url: string;
  type: SourceType;
  category: SourceCategory;
  category_label: string;
  description: string;
  priority: SourcePriority;
  rss_feed: string | null;
  has_rss: boolean;
  functional: boolean | null;
  functional_note: string | null;
  items_found: number | null;
  last_tested_at: string | null;
}

interface CatalogStats {
  total: number;
  functional: number;
  broken: number;
  untested: number;
  with_rss: number;
  by_category: Partial<
    Record<string, { total: number; functional: number; with_rss: number }>
  >;
}

interface SourcesResponse {
  sources: QmSourceRow[];
  total: number;
  stats: CatalogStats;
  category_labels: Record<string, string>;
  _source: "live";
}

// BATCH-QMIND: TestStatus / TestResult / TestResponse types removed — the
// POST /api/quant-mind/sources/test endpoint was deleted and the "Test all"
// button + handler have been removed from this page. Sources refresh
// automatically on the next scheduler run (see crawl_sources job in
// src/lib/quant-mind/scheduler.ts).

// ─── Style helpers ───────────────────────────────────────────────────────────

const PRIORITY_STYLE: Record<string, string> = {
  critical: "border-rose-500/40 text-rose-600 dark:text-rose-400",
  high: "border-amber-500/40 text-amber-600 dark:text-amber-400",
  medium: "border-emerald-500/40 text-emerald-600 dark:text-emerald-400",
  low: "border-border text-muted-foreground",
};

const CATEGORY_DOT: Record<string, string> = {
  substack_feeds: "bg-violet-500",
  quantitative_blogs: "bg-emerald-500",
  arxiv_papers: "bg-rose-500",
  ssrn_papers: "bg-rose-400",
  central_bank_research: "bg-sky-500",
  hedge_fund_research: "bg-amber-500",
  quant_forums: "bg-cyan-500",
  reddit_communities: "bg-orange-500",
  macro_research: "bg-teal-500",
  trading_education: "bg-blue-500",
  commodities: "bg-yellow-500",
  indices_equities: "bg-indigo-500",
  technical_analysis: "bg-fuchsia-500",
};

function FunctionalBadge({
  functional,
  hasRss,
}: {
  functional: boolean | null;
  hasRss: boolean;
}) {
  if (functional === null && !hasRss) {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-border text-muted-foreground">
        <Database className="w-3 h-3" /> Scrape
      </span>
    );
  }
  if (functional === true) {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-emerald-500/40 text-emerald-600 dark:text-emerald-400">
        <CheckCircle2 className="w-3 h-3" /> Live
      </span>
    );
  }
  if (functional === false) {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-rose-500/40 text-rose-600 dark:text-rose-400">
        <XCircle className="w-3 h-3" /> Broken
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-amber-500/40 text-amber-600 dark:text-amber-400">
      <AlertTriangle className="w-3 h-3" /> Untested
    </span>
  );
}

// BATCH-QMIND: TestStatusIcon helper removed along with the Test all button.

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    return d.toISOString().replace("T", " ").slice(0, 16) + " UTC";
  } catch {
    return iso;
  }
}

// ─── Stat card ───────────────────────────────────────────────────────────────

function StatCard({
  label,
  value,
  sub,
  accent,
}: {
  label: string;
  value: number | string;
  sub?: string;
  accent: "default" | "ok" | "bad" | "warn";
}) {
  return (
    <div
      className={cn(
        "border bg-card p-4",
        accent === "ok" && "border-emerald-500/30",
        accent === "bad" && "border-rose-500/30",
        accent === "warn" && "border-amber-500/30",
        accent === "default" && "border-border"
      )}
    >
      <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
        {label}
      </p>
      <p className="font-serif text-3xl text-foreground mt-1">{value}</p>
      {sub && <p className="text-xs text-muted-foreground mt-1">{sub}</p>}
    </div>
  );
}

// ─── Source card ─────────────────────────────────────────────────────────────

function SourceCard({ s }: { s: QmSourceRow }) {
  // BATCH-QMIND: live test result path removed — POST /api/quant-mind/sources/test
  // was deleted; functional flag comes from the baked-in catalog only.
  const liveFunctional = s.functional;
  const liveItems = s.items_found;
  const liveNote = s.functional_note;

  return (
    <article className="border border-border bg-card p-4 hover:border-foreground/30 transition-colors">
      <div className="flex items-start justify-between gap-3 mb-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span
              className={cn(
                "w-2 h-2 rounded-full shrink-0",
                CATEGORY_DOT[s.category] ?? "bg-muted-foreground"
              )}
              aria-hidden
            />
            <h3 className="font-medium text-foreground truncate">{s.name}</h3>
            <FunctionalBadge functional={liveFunctional ?? null} hasRss={s.has_rss} />
            <span
              className={cn(
                "text-[10px] uppercase tracking-wider px-1.5 py-0.5 border",
                PRIORITY_STYLE[s.priority]
              )}
            >
              {s.priority}
            </span>
          </div>
          <p className="text-xs text-muted-foreground mt-1 line-clamp-2">
            {s.description}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground mb-2">
        <span className="inline-flex items-center gap-1">
          <span className="uppercase tracking-wider text-[10px]">Cat</span>
          <span className="text-foreground/80">{s.category_label}</span>
        </span>
        {s.has_rss && (
          <span className="inline-flex items-center gap-1">
            <Rss className="w-3 h-3" />
            <span className="text-foreground/80">RSS</span>
          </span>
        )}
        {liveItems !== null && liveItems > 0 && (
          <span className="inline-flex items-center gap-1">
            <Activity className="w-3 h-3" />
            <span className="text-foreground/80">{liveItems} items</span>
          </span>
        )}
        <span className="uppercase tracking-wider text-[10px]">Type</span>
        <span className="text-foreground/80">{s.type}</span>
      </div>

      {liveNote && (
        <p
          className={cn(
            "text-[11px] mt-2 px-2 py-1 border-l-2",
            liveFunctional
              ? "border-emerald-500/60 text-emerald-700 dark:text-emerald-300 bg-emerald-500/5"
              : "border-rose-500/60 text-rose-700 dark:text-rose-300 bg-rose-500/5"
          )}
        >
          {liveNote}
        </p>
      )}

      <div className="flex items-center justify-between gap-2 mt-3 pt-3 border-t border-border">
        <a
          href={s.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground transition-colors truncate"
        >
          <ExternalLink className="w-3 h-3 shrink-0" />
          <span className="truncate">{s.url.replace(/^https?:\/\//, "")}</span>
        </a>
        <span className="text-[10px] text-muted-foreground shrink-0">
          tested {fmtDate(s.last_tested_at)}
        </span>
      </div>
    </article>
  );
}

// ─── Main page ───────────────────────────────────────────────────────────────

export function SourcesPage() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<SourcesResponse | null>(null);

  // BATCH-QMIND: "Test all" button + handler + test state removed —
  // POST /api/quant-mind/sources/test was deleted (silently 404'd).
  // Sources refresh automatically on the next scheduler run via the
  // crawl_sources job (see src/lib/quant-mind/scheduler.ts).

  const [filter, setFilter] = useState<SourceCategory | "all" | "live" | "broken">("all");
  const [alphaTab, setAlphaTab] = useState<'sources' | 'universe' | 'suggested'>('sources');


  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/quant-mind/sources", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json: SourcesResponse = await res.json();
      setData(json);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to load sources");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const stats = data?.stats;
  const sources = data?.sources ?? [];

  const filtered = useMemo(() => {
    if (filter === "all") return sources;
    if (filter === "live") return sources.filter((s) => s.functional === true);
    if (filter === "broken") return sources.filter((s) => s.functional === false);
    return sources.filter((s) => s.category === filter);
  }, [sources, filter]);

  const categoryKeys = useMemo(() => {
    if (!data?.category_labels) return [] as SourceCategory[];
    return Object.keys(data.category_labels) as SourceCategory[];
  }, [data]);

  return (
    <div className="p-6 max-w-6xl">
      {/* ── Alpha Universe Tab Switcher ── */}
      <div className="flex items-center gap-1 mb-6 border-b border-border pb-2">
        <button
          type="button"
          onClick={() => setAlphaTab('sources')}
          className={cn(
            'px-3 py-1.5 text-xs font-medium rounded-t-md transition-colors',
            alphaTab === 'sources'
              ? 'bg-foreground text-background'
              : 'text-muted-foreground hover:text-foreground'
          )}
        >
          <BookOpen className="h-3.5 w-3.5 mr-1.5 inline" />
          Knowledge Sources
        </button>
        <button
          type="button"
          onClick={() => setAlphaTab('universe')}
          className={cn(
            'px-3 py-1.5 text-xs font-medium rounded-t-md transition-colors',
            alphaTab === 'universe'
              ? 'bg-foreground text-background'
              : 'text-muted-foreground hover:text-foreground'
          )}
        >
          <Globe className="h-3.5 w-3.5 mr-1.5 inline" />
          Alpha Universe
        </button>
        <button
          type="button"
          onClick={() => setAlphaTab('suggested')}
          className={cn(
            'px-3 py-1.5 text-xs font-medium rounded-t-md transition-colors',
            alphaTab === 'suggested'
              ? 'bg-foreground text-background'
              : 'text-muted-foreground hover:text-foreground'
          )}
        >
          <Lightbulb className="h-3.5 w-3.5 mr-1.5 inline" />
          Suggested Next
        </button>
      </div>

      {alphaTab === 'universe' && <AlphaUniverseView />}
      {alphaTab === 'suggested' && <SuggestedNextView />}
      {alphaTab === 'sources' && (
        <div>
      {/* Header */}
      <div className="mb-6">
        <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
          Quant Mind
        </p>
        <h1 className="font-serif text-display-md text-foreground">Sources</h1>
        <p className="text-muted-foreground text-sm mt-1">
          Content source catalog — every RSS feed, blog, paper repository, forum,
          and research desk that Quant Mind crawls for backtestable trading ideas.
        </p>
      </div>

      {/* Stats */}
      {stats && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 mb-6">
          <StatCard label="Total sources" value={stats.total} accent="default" />
          <StatCard
            label="Functional"
            value={stats.functional}
            sub={`${Math.round((stats.functional / stats.total) * 100)}% of catalog`}
            accent="ok"
          />
          <StatCard
            label="Broken / dead"
            value={stats.broken}
            sub="discontinued or blocked"
            accent="bad"
          />
          <StatCard
            label="With RSS"
            value={stats.with_rss}
            sub={`${stats.total - stats.with_rss} require scrape`}
            accent="warn"
          />
          <StatCard
            label="Categories"
            value={categoryKeys.length}
            sub="source types"
            accent="default"
          />
        </div>
      )}

      {/* Test panel — removed: POST /api/quant-mind/sources/test endpoint was deleted. */}

      {/* Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
        <div className="flex flex-wrap items-center gap-1">
          <FilterChip active={filter === "all"} onClick={() => setFilter("all")}>
            All ({stats?.total ?? 0})
          </FilterChip>
          <FilterChip active={filter === "live"} onClick={() => setFilter("live")}>
            Live ({stats?.functional ?? 0})
          </FilterChip>
          <FilterChip active={filter === "broken"} onClick={() => setFilter("broken")}>
            Broken ({stats?.broken ?? 0})
          </FilterChip>
          {categoryKeys.map((c) => {
            const cs = stats?.by_category?.[c];
            if (!cs || cs.total === 0) return null;
            return (
              <FilterChip key={c} active={filter === c} onClick={() => setFilter(c)}>
                {data?.category_labels[c]} ({cs.total})
              </FilterChip>
            );
          })}
        </div>
        {/* BATCH-QMIND: "Test all RSS feeds" button removed — endpoint was deleted.
            Sources refresh on the next scheduler run (crawl_sources job). */}
        <button
          type="button"
          onClick={() => {
            // File-download trigger (Content-Disposition: attachment).
            // useRouter().push() does NOT trigger downloads — it does client-side
            // navigation. window.location.href is the correct pattern here.
            // eslint-disable-next-line @next/next/no-location-assign-relative-destination
            window.location.href =
              "/api/quant-mind/export?format=json&type=sources";
          }}
          className="inline-flex items-center gap-1.5 text-xs border border-border px-3 py-1.5 text-muted-foreground hover:text-foreground hover:border-foreground transition-colors"
        >
          <Download className="w-3.5 h-3.5" />
          Export catalog (JSON)
        </button>
      </div>

      {/* Error */}
      {error && (
        <div className="mb-4 p-3 border border-rose-500/40 bg-rose-500/5 text-rose-700 dark:text-rose-300 text-sm">
          {error}
        </div>
      )}

      {/* Loading */}
      {loading && (
        <div className="flex items-center justify-center py-12 text-muted-foreground">
          <Loader2 className="w-5 h-5 animate-spin mr-2" />
          Loading source catalog…
        </div>
      )}

      {/* Source grid */}
      {!loading && filtered.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {filtered.map((s) => (
            <SourceCard key={s.name} s={s} />
          ))}
        </div>
      )}

      {!loading && filtered.length === 0 && (
        <div className="py-12 text-center text-muted-foreground text-sm">
          No sources match the current filter.
        </div>
      )}

      {/* Footer note */}
      {!loading && data && (
        <p className="mt-6 text-xs text-muted-foreground border-t border-border pt-4">
          Catalog expanded from the original{" "}
          <span className="text-foreground/80">quant_brain.py</span> 9-source
          baseline (which was pruned to "verified working only"). Now spans{" "}
          <span className="text-foreground/80">{stats?.total} sources</span> across{" "}
          <span className="text-foreground/80">{categoryKeys.length} categories</span>,
          including arXiv q-fin preprints, central bank research, hedge fund
          insights, and quant communities. Last batch test:{" "}
          {fmtDate(data.sources[0]?.last_tested_at)}.
          {/* BATCH-QMIND: live source testing removed — sources refresh on the next scheduler run. */}
        </p>
      )}
            </div>
      )}
</div>
  );
}

// ─── Filter chip ─────────────────────────────────────────────────────────────

function FilterChip({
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

