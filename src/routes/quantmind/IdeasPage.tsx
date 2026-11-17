"use client";

// ═══════════════════════════════════════════════════════════════════════════
// IdeasPage.tsx — slim main page that composes the ideas/ sub-components
// (IMPROVE-2 Task 2 + 4).
// ═══════════════════════════════════════════════════════════════════════════
//
// This file is the public entry point — the existing import path
// `@/routes/quantmind/IdeasPage` continues to work for:
//   • QuantMindPage.tsx  (renders <IdeasPage />)
//   • FineTunePanel.tsx  (imports the BacktestRun type)
//
// The heavy implementation lives in IdeasPageInternal.tsx (4400+ lines,
// unchanged). This file:
//   • Imports IdeaCard + ExtractPanel from IdeasPageInternal
//   • Imports the NEW IdeaFilters sidebar from ./ideas/IdeaFilters
//     (with localStorage persistence under `hubb:idea-filters`)
//   • Composes them into the ideas list view
//
// Layout:
//   • Header + data-source badge + Export menu + Extract toggle
//   • 2-column grid: [new IdeaFilters sidebar] + [ideas list]
//   • Inline ExtractPanel when "Extract Ideas" is clicked
//   • AI-extracted ideas list (LLM ideas) shown above the sample/live list
//
// Total: ~230 lines (was 4482).
// ═══════════════════════════════════════════════════════════════════════════

import { useEffect, useMemo, useState } from "react";
import { Loader2, RefreshCw, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import { ExportMenu } from "@/components/quant-mind/ExportMenu";
import type { QmTradingIdea, ExtractedIdeaLLM } from "@/types/quant-mind";

// Heavy implementation lives next door — all the BacktestPanel/Tweak/Json
// sub-components stay together there (4000+ lines of tightly-coupled code
// that's been working since the original IdeasPage.tsx).
import {
  IdeaCard,
  ExtractPanel,
  type BacktestRun,
  type VerdictRule,
  type StrategyDefLite,
  type UnifiedIdea,
  type IdeasResponse,
} from "./IdeasPageInternal";

// NEW: sidebar filter with localStorage persistence (IMPROVE-2 Task 4).
import {
  IdeaFilters,
  useIdeaFilters,
  applyIdeaFilters,
  collectTags,
} from "./ideas/IdeaFilters";

// Re-export the public surface so the old import path keeps working for
// external consumers (FineTunePanel.tsx imports BacktestRun).
export type { BacktestRun, VerdictRule, StrategyDefLite, UnifiedIdea };

// ─── Component ──────────────────────────────────────────────────────────────

export function IdeasPage() {
  const [ideas, setIdeas] = useState<QmTradingIdea[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dataSource, setDataSource] = useState<"sample" | "live" | null>(null);

  // NEW: sidebar filters persisted to localStorage under `hubb:idea-filters`.
  const [filters, setFilters] = useIdeaFilters();

  const [showExtract, setShowExtract] = useState(false);
  const [extracted, setExtracted] = useState<ExtractedIdeaLLM[]>([]);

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

  // Apply the sidebar filters on top of the raw ideas list. The predicate
  // tolerates missing fields (tags, source, etc.) — a missing field never
  // excludes an idea.
  const filtered = useMemo(() => applyIdeaFilters(ideas, filters), [ideas, filters]);

  // Collect the unique set of tags across all ideas so the tag-chip selector
  // in the sidebar can render them.
  const availableTags = useMemo(
    () => collectTags(ideas as Array<{ tags?: string[] }>),
    [ideas],
  );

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

      {/* Top bar: data-source badge + Export menu + Extract toggle */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
        <div>
          {dataSource === "live" ? (
            <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-emerald/40 text-emerald">
              Live data
            </span>
          ) : (
            <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-amber-500/40 text-amber-600 dark:text-amber-400">
              Sample data
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <ExportMenu
            triggerLabel="Export"
            heading="Bulk export"
            items={[
              { label: "Ideas as CSV", format: "csv", type: "ideas" },
              { label: "Ideas as JSON", format: "json", type: "ideas" },
              { label: "Backtests as CSV", format: "csv", type: "backtests" },
            ]}
          />
          <button
            onClick={() => setShowExtract((v) => !v)}
            className={cn(
              "inline-flex items-center gap-1.5 text-xs px-3 py-1.5 border transition-colors",
              showExtract
                ? "border-foreground bg-foreground text-background"
                : "border-border text-muted-foreground hover:text-foreground hover:border-foreground",
            )}
          >
            <Sparkles size={12} />
            {showExtract ? "Hide Extract" : "Extract Ideas"}
          </button>
        </div>
      </div>

      {/* Sidebar + main content grid */}
      <div className="grid grid-cols-1 lg:grid-cols-[260px_1fr] gap-4">
        {/* ── Sidebar: new IdeaFilters ────────────────────────────────── */}
        <IdeaFilters
          value={filters}
          onChange={setFilters}
          availableTags={availableTags}
          totalCount={ideas.length}
          filteredCount={filtered.length}
        />

        {/* ── Main column: extract panel + ideas list ──────────────────── */}
        <div className="min-w-0 space-y-4">
          {/* Inline Extract Panel */}
          {showExtract && (
            <ExtractPanel
              onClose={() => setShowExtract(false)}
              onExtracted={(newIdeas) =>
                setExtracted((prev) => [...newIdeas, ...prev])
              }
            />
          )}

          {/* Extracted ideas (LLM) — shown above the main list */}
          {extracted.length > 0 && (
            <div>
              <div className="flex items-center justify-between mb-2">
                <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
                  AI-extracted · session
                </p>
                <button
                  onClick={() => setExtracted([])}
                  className="text-[11px] text-muted-foreground hover:text-foreground transition-colors"
                >
                  Clear ({extracted.length})
                </button>
              </div>
              <div className="border border-border bg-card">
                {extracted.map((idea, i) => (
                  <IdeaCard
                    key={`ext-${i}`}
                    idea={{ ...idea, _origin: "llm" } as UnifiedIdea}
                  />
                ))}
              </div>
            </div>
          )}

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

          {/* Main list */}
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
                        idea={{ ...idea, _origin: "sample" } as UnifiedIdea}
                        onBacktestRan={(verdict) => {
                          // Patch the local idea's backtest_status in-place so
                          // the badge updates without a full reload (which would
                          // reset the card's expanded/panel state).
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
                                : it,
                            ),
                          );
                        }}
                        onImported={() => {
                          // A new idea was imported via the Strategy JSON panel's
                          // Import dialog. Reload the full list so the new idea
                          // appears at the top (DB rows sort by createdAt desc).
                          load();
                        }}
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

export default IdeasPage;
