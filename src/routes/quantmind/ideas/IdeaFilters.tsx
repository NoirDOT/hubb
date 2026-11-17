// ═══════════════════════════════════════════════════════════════════════════
// ideas/IdeaFilters.tsx — NEW filter sidebar for the QuantMind ideas page
// (IMPROVE-2 Task 4).
// ═══════════════════════════════════════════════════════════════════════════
//
// Sidebar with four filter groups:
//   • By source         — checkboxes: arxiv, reuters, bloomberg, other
//   • By confidence     — min/max slider (0-100%)
//   • By tags           — multi-select chips (dynamically derived from ideas)
//   • By backtest status— Backtested / Not backtested / Passed / Failed
//
// Filters apply live to the ideas list. State is persisted to localStorage
// under `hubb:idea-filters` so a user's filter selections survive reloads.
//
// The component is controlled — parent owns the `value` (filters state) and
// passes an `onChange` callback. Use the exported `loadIdeaFilters` and
// `saveIdeaFilters` helpers to wire localStorage at the parent level, OR use
// the `useIdeaFilters` hook which handles persistence automatically.
// ═══════════════════════════════════════════════════════════════════════════

"use client";

import { useCallback, useEffect, useState } from "react";
import { SlidersHorizontal, X } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { Slider } from "@/components/ui/slider";
import { cn } from "@/lib/utils";

// ─── Types ─────────────────────────────────────────────────────────────────

export type IdeaSource = "arxiv" | "reuters" | "bloomberg" | "other";
export type BacktestStatusFilter =
  | "backtested"
  | "not_backtested"
  | "passed"
  | "failed";

export interface IdeaFiltersValue {
  /** Empty set = all sources */
  sources: IdeaSource[];
  /** Confidence range as [0-100] inclusive bounds */
  confidenceMin: number;
  confidenceMax: number;
  /** Empty set = all tags */
  tags: string[];
  /** Empty set = all backtest statuses */
  backtest: BacktestStatusFilter[];
}

export const DEFAULT_IDEA_FILTERS: IdeaFiltersValue = {
  sources: [],
  confidenceMin: 0,
  confidenceMax: 100,
  tags: [],
  backtest: [],
};

const STORAGE_KEY = "hubb:idea-filters";

const SOURCE_LABELS: Record<IdeaSource, string> = {
  arxiv: "arXiv",
  reuters: "Reuters",
  bloomberg: "Bloomberg",
  other: "Other",
};

const BACKTEST_LABELS: Record<BacktestStatusFilter, string> = {
  backtested: "Backtested",
  not_backtested: "Not backtested",
  passed: "Passed",
  failed: "Failed",
};

// ─── localStorage helpers ──────────────────────────────────────────────────

/** Read persisted filters from localStorage; returns DEFAULT on parse error. */
export function loadIdeaFilters(): IdeaFiltersValue {
  if (typeof window === "undefined") return DEFAULT_IDEA_FILTERS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_IDEA_FILTERS;
    const parsed = JSON.parse(raw) as Partial<IdeaFiltersValue>;
    return {
      sources: Array.isArray(parsed.sources) ? (parsed.sources as IdeaSource[]) : [],
      confidenceMin: typeof parsed.confidenceMin === "number" ? parsed.confidenceMin : 0,
      confidenceMax: typeof parsed.confidenceMax === "number" ? parsed.confidenceMax : 100,
      tags: Array.isArray(parsed.tags) ? parsed.tags : [],
      backtest: Array.isArray(parsed.backtest) ? (parsed.backtest as BacktestStatusFilter[]) : [],
    };
  } catch {
    return DEFAULT_IDEA_FILTERS;
  }
}

/** Persist filters to localStorage (best-effort; silent on failure). */
export function saveIdeaFilters(v: IdeaFiltersValue): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(v));
  } catch {
    /* ignore quota / private-mode errors */
  }
}

// ─── Hook: persisted filters state ──────────────────────────────────────────

/** useState + localStorage-backed persistence. Returns the current value
 *  and a setter that also writes to localStorage. */
export function useIdeaFilters(): [IdeaFiltersValue, (next: IdeaFiltersValue) => void] {
  const [value, setValue] = useState<IdeaFiltersValue>(() => loadIdeaFilters());

  const update = useCallback((next: IdeaFiltersValue) => {
    setValue(next);
    saveIdeaFilters(next);
  }, []);

  // Re-load from storage on mount if the initial SSR render used the default
  // (defensive — `setValue` above already does this in the initializer, but
  // an HMR or fast-refresh can sometimes leave stale state).
  useEffect(() => {
    setValue(loadIdeaFilters());
  }, []);

  return [value, update];
}

// ─── Filter predicate ───────────────────────────────────────────────────────

/**
 * Apply `filters` to a list of ideas. Each idea can be a sample idea
 * (QmTradingIdea) or an AI-extracted idea (ExtractedIdeaLLM). The matcher
 * tolerates missing fields — a missing field never excludes an idea.
 */
export function applyIdeaFilters<T extends {
  confidence?: number | null;
  tags?: string[];
  backtest_status?: string | null;
  source?: string | null;
  source_url?: string | null;
  source_title?: string | null;
}>(ideas: T[], filters: IdeaFiltersValue): T[] {
  return ideas.filter((idea) => {
    // ── Source filter ───────────────────────────────────────────────────
    if (filters.sources.length > 0) {
      const src = normalizeSource(idea.source, idea.source_url, idea.source_title);
      if (!filters.sources.includes(src)) return false;
    }

    // ── Confidence filter (0-1 → 0-100 normalization) ──────────────────
    const conf = (idea.confidence ?? 0) * 100;
    if (conf < filters.confidenceMin || conf > filters.confidenceMax) return false;

    // ── Tag filter (AND-of-OR — empty set = all tags) ───────────────────
    if (filters.tags.length > 0) {
      const ideaTags = idea.tags ?? [];
      const hasAny = filters.tags.some((t) => ideaTags.includes(t));
      if (!hasAny) return false;
    }

    // ── Backtest status filter ─────────────────────────────────────────
    if (filters.backtest.length > 0) {
      const status = (idea.backtest_status ?? "not_tested").toString();
      const matches = filters.backtest.some((f) => {
        if (f === "backtested") return status !== "not_tested";
        if (f === "not_backtested") return status === "not_tested";
        return status === f;
      });
      if (!matches) return false;
    }

    return true;
  });
}

/** Normalize a free-form source string into one of the canonical sources. */
function normalizeSource(
  source?: string | null,
  sourceUrl?: string | null,
  sourceTitle?: string | null,
): IdeaSource {
  const hay = `${source ?? ""} ${sourceUrl ?? ""} ${sourceTitle ?? ""}`.toLowerCase();
  if (hay.includes("arxiv")) return "arxiv";
  if (hay.includes("reuters")) return "reuters";
  if (hay.includes("bloomberg")) return "bloomberg";
  return "other";
}

// ─── Component ──────────────────────────────────────────────────────────────

export function IdeaFilters({
  value,
  onChange,
  availableTags = [],
  totalCount,
  filteredCount,
  className,
}: {
  value: IdeaFiltersValue;
  onChange: (next: IdeaFiltersValue) => void;
  /** All tags seen across the current ideas list — used to populate the
   *  tag-chip selector. Pass `[]` to hide the tag filter section. */
  availableTags?: string[];
  totalCount?: number;
  filteredCount?: number;
  className?: string;
}) {
  const toggleSource = (s: IdeaSource) => {
    const has = value.sources.includes(s);
    const next = has ? value.sources.filter((x) => x !== s) : [...value.sources, s];
    onChange({ ...value, sources: next });
  };

  const toggleTag = (t: string) => {
    const has = value.tags.includes(t);
    const next = has ? value.tags.filter((x) => x !== t) : [...value.tags, t];
    onChange({ ...value, tags: next });
  };

  const toggleBacktest = (b: BacktestStatusFilter) => {
    const has = value.backtest.includes(b);
    const next = has ? value.backtest.filter((x) => x !== b) : [...value.backtest, b];
    onChange({ ...value, backtest: next });
  };

  const hasActiveFilters =
    value.sources.length > 0 ||
    value.confidenceMin > 0 ||
    value.confidenceMax < 100 ||
    value.tags.length > 0 ||
    value.backtest.length > 0;

  return (
    <aside
      className={cn(
        "border border-border bg-card p-4 space-y-4 lg:sticky lg:top-4 self-start",
        className,
      )}
    >
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-widest text-muted-foreground">
          <SlidersHorizontal size={12} />
          Filters
        </div>
        {hasActiveFilters && (
          <button
            type="button"
            onClick={() => onChange(DEFAULT_IDEA_FILTERS)}
            className="inline-flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground transition-colors"
            title="Reset all filters"
          >
            <X size={10} />
            Clear
          </button>
        )}
      </div>

      {/* Active filter summary */}
      {totalCount != null && filteredCount != null && (
        <div className="text-[10px] text-muted-foreground font-tabular">
          {filteredCount} of {totalCount} ideas
        </div>
      )}

      {/* ── Source filter ────────────────────────────────────────────── */}
      <section>
        <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-2">
          Source
        </p>
        <div className="space-y-1.5">
          {(Object.keys(SOURCE_LABELS) as IdeaSource[]).map((s) => (
            <label
              key={s}
              className="flex items-center gap-2 text-[12px] cursor-pointer hover:text-foreground transition-colors"
            >
              <Checkbox
                checked={value.sources.includes(s)}
                onCheckedChange={() => toggleSource(s)}
              />
              <span>{SOURCE_LABELS[s]}</span>
            </label>
          ))}
        </div>
      </section>

      {/* ── Confidence filter ────────────────────────────────────────── */}
      <section>
        <div className="flex items-baseline justify-between mb-2">
          <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
            Confidence
          </p>
          <span className="text-[10px] font-tabular text-muted-foreground">
            {value.confidenceMin}% – {value.confidenceMax}%
          </span>
        </div>
        <Slider
          value={[value.confidenceMin, value.confidenceMax]}
          min={0}
          max={100}
          step={5}
          onValueChange={(v) => {
            const [lo, hi] = Array.isArray(v) ? v : [v, v];
            onChange({ ...value, confidenceMin: lo, confidenceMax: hi ?? lo });
          }}
        />
      </section>

      {/* ── Tag filter (multi-select chips) ──────────────────────────── */}
      {availableTags.length > 0 && (
        <section>
          <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-2">
            Tags
          </p>
          <div className="flex flex-wrap gap-1">
            {availableTags.map((t) => {
              const active = value.tags.includes(t);
              return (
                <button
                  key={t}
                  type="button"
                  onClick={() => toggleTag(t)}
                  className={cn(
                    "px-2 py-0.5 text-[10px] border transition-colors",
                    active
                      ? "bg-foreground text-background border-foreground"
                      : "bg-transparent text-muted-foreground border-border hover:border-foreground hover:text-foreground",
                  )}
                >
                  {t}
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* ── Backtest status filter ────────────────────────────────────── */}
      <section>
        <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-2">
          Backtest status
        </p>
        <div className="flex flex-wrap gap-1">
          {(Object.keys(BACKTEST_LABELS) as BacktestStatusFilter[]).map((b) => {
            const active = value.backtest.includes(b);
            return (
              <button
                key={b}
                type="button"
                onClick={() => toggleBacktest(b)}
                className={cn(
                  "px-2 py-0.5 text-[10px] border transition-colors",
                  active
                    ? "bg-foreground text-background border-foreground"
                    : "bg-transparent text-muted-foreground border-border hover:border-foreground hover:text-foreground",
                )}
              >
                {BACKTEST_LABELS[b]}
              </button>
            );
          })}
        </div>
      </section>
    </aside>
  );
}

// ─── Derived helper: collect all unique tags from an ideas list ─────────────

export function collectTags<T extends { tags?: string[] }>(ideas: T[]): string[] {
  const set = new Set<string>();
  for (const idea of ideas) {
    for (const t of idea.tags ?? []) set.add(t);
  }
  return Array.from(set).sort();
}

export default IdeaFilters;
