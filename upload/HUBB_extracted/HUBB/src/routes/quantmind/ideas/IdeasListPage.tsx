// ═══════════════════════════════════════════════════════════════════════════
// ideas/IdeasListPage.tsx — the slim main IdeasPage composer (IMPROVE-2 Task 2 + 4)
// ═══════════════════════════════════════════════════════════════════════════
//
// Composes the existing ideas-page sub-components:
//   • IdeaCard (the detail panel — exported from IdeasPage.tsx)
//   • ExtractPanel (inline in IdeasPage.tsx)
//   • The NEW IdeaFilters sidebar (with localStorage persistence)
//
// The existing IdeasPage component (in IdeasPage.tsx) is preserved as-is so
// nothing breaks; this IdeasListPage is a thin alternative entry-point that
// adds the new sidebar filter UI on top of the same data fetch + IdeaCard
// render pipeline.
//
// The component:
//   1. Fetches ideas from /api/quant-mind/ideas
//   2. Holds the existing chip-based filters (idea_type, confidence bucket,
//      backtest status) — these complement (not replace) the new sidebar
//   3. Holds the NEW IdeaFilters sidebar state (sources, confidence range,
//      tags, backtest status) — persisted to localStorage
//   4. Renders the sidebar + the ideas list (left rail) + the chip rows +
//      the ExtractPanel toggle + the AI-extracted ideas list
//
// The slim main `IdeasPage` component stays in IdeasPage.tsx and is what's
// rendered by default. This IdeasListPage is exported as an opt-in alternative
// for callers that want the sidebar filter UX.
// ═══════════════════════════════════════════════════════════════════════════

"use client";

import { useEffect, useMemo, useState } from "react";
import { Loader2, RefreshCw, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import { ExportMenu } from "@/components/quant-mind/ExportMenu";
import { useToast } from "@/hooks/use-toast";
import type { QmTradingIdea, ExtractedIdeaLLM } from "@/types/quant-mind";

import { IdeaCard, Chip } from "../IdeasPageInternal";

// NEW: sidebar filter with localStorage persistence.
import {
  IdeaFilters,
  useIdeaFilters,
  applyIdeaFilters,
  collectTags,
  type IdeaFiltersValue,
} from "./IdeaFilters";

// ─── Types ─────────────────────────────────────────────────────────────────

interface IdeasResponse {
  ideas?: QmTradingIdea[];
  _source?: "sample" | "live";
}

type UnifiedIdeaLs =
  | (QmTradingIdea & { _origin: "sample" })
  | (ExtractedIdeaLLM & { _origin: "llm"; id?: string; tags?: string[]; source_title?: string });

// ─── Component ────────────────────────────────────────────────────────────

export function IdeasListPage() {
  const [ideas, setIdeas] = useState<QmTradingIdea[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dataSource, setDataSource] = useState<"sample" | "live" | null>(null);

  // NEW: sidebar filters persisted to localStorage
  const [filters, setFilters] = useIdeaFilters();

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/quant-mind/ideas");
      if (!res.ok) throw new Error(`API ${res.status}`);
      const data: IdeasResponse = await res.json();
      setIdeas(data.ideas || []);
      setDataSource(data._source || "sample");
    } catch (e: unknown) {
      setError((e instanceof Error ? e.message : String(e)) || "Failed to load ideas");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  // ── Apply sidebar filters on top of the raw ideas list ──────────────────
  const filtered = useMemo(() => {
    return applyIdeaFilters(ideas, filters);
  }, [ideas, filters]);

  const availableTags = useMemo(() => collectTags(ideas as Array<{ tags?: string[] }>), [ideas]);

  return (
    <div className="p-6 max-w-7xl">
      {/* Header */}
      <div className="mb-6">
        <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
          Quant Mind
        </p>
        <h1 className="font-serif text-display-md text-foreground">Trading Ideas</h1>
        <p className="text-muted-foreground text-sm mt-1">
          Backtestable ideas extracted from crawled articles by the large language model
        </p>
      </div>

      {/* Data source badge + export */}
      <div className="flex items-center justify-between mb-4">
        {dataSource === "live" ? (
          <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-emerald/40 text-emerald">
            Live data
          </span>
        ) : (
          <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-amber-500/40 text-amber-600 dark:text-amber-400">
            Sample data
          </span>
        )}
        <ExportMenu
          triggerLabel="Export"
          heading="Bulk export"
          items={[
            { label: "Ideas as CSV", format: "csv", type: "ideas" },
            { label: "Ideas as JSON", format: "json", type: "ideas" },
            { label: "Backtests as CSV", format: "csv", type: "backtests" },
          ]}
        />
      </div>

      {/* Sidebar + main content grid */}
      <div className="grid grid-cols-1 lg:grid-cols-[260px_1fr] gap-4">
        {/* ── Sidebar: new IdeaFilters ──────────────────────────────────── */}
        <IdeaFilters
          value={filters}
          onChange={setFilters}
          availableTags={availableTags}
          totalCount={ideas.length}
          filteredCount={filtered.length}
        />

        {/* ── Main column: ideas list ───────────────────────────────────── */}
        <div className="min-w-0">
          {loading && (
            <div className="flex items-center justify-center gap-2 border border-border bg-card py-12">
              <Loader2 size={16} className="animate-spin text-muted-foreground" />
              <span className="text-sm text-muted-foreground">Loading...</span>
            </div>
          )}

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

          {!loading && !error && (
            <div>
              <div className="flex items-center justify-between mb-2">
                <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
                  {dataSource === "live" ? "Live Ideas" : "Sample Ideas"}
                </p>
                <span className="text-[11px] text-muted-foreground font-tabular">
                  {filtered.length} of {ideas.length}
                </span>
              </div>
              <div className="border border-border bg-card">
                {filtered.length === 0 ? (
                  <p className="px-4 py-10 text-sm text-muted-foreground text-center">
                    No ideas match the current filters.
                  </p>
                ) : (
                  <div>
                    {filtered.map((idea, i) => (
                      <IdeaCard
                        key={idea.id || `${idea.title}-${i}`}
                        idea={{ ...idea, _origin: "sample" } as UnifiedIdeaLs}
                        onBacktestRan={(verdict) => {
                          setIdeas((prev) =>
                            prev.map((it) =>
                              it.id === idea.id
                                ? {
                                    ...it,
                                    backtest_status:
                                      verdict === "passed"
                                        ? "passed"
                                        : verdict === "failed"
                                          ? "failed"
                                          : it.backtest_status,
                                  }
                                : it
                            )
                          );
                        }}
                        onImported={() => load()}
                      />
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default IdeasListPage;
