"use client";

// ─────────────────────────────────────────────────────────────────────────────
// GlobalSearchBar — header-mounted cross-workspace search input.
//
// Sits in the AppShell top bar (between project tabs and the notification bell).
//
// Behaviour:
//   • Shows a search input with a `⌘K` hint badge.
//   • On focus (and after a debounce on input), fetches results from:
//       - /api/edgelog/trades?q=         (trade logs)
//       - /api/quant-mind/ideas?q=       (ideas)
//       - /api/quant-mind/papers/list?q= (papers)
//       - /api/strategies?q=             (strategies)
//       - /api/bots/list?q=              (bots)
//   • Shows 3–4 results per category in a Popover dropdown.
//   • Clicking a result dispatches a `quant-hub:navigate` CustomEvent to jump
//     to the right workspace + section (the AppShell already listens for it).
//   • The Cmd+K shortcut (registered via useKeyboardShortcuts) focuses this
//     input — the parent passes `onSearchFocus` that calls `inputRef.focus()`.
//
// Uses the pepy design tokens (pepy-label, pepy-value, pepy-tag classes).
// ─────────────────────────────────────────────────────────────────────────────

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { Search, X, Loader2 } from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import type { ProjectId } from "@/types";

// ── Types ──────────────────────────────────────────────────────────────────

interface TradeRow {
  id?: string | number;
  ticket?: number;
  symbol: string;
  direction?: string;
  status?: string;
  openTime?: string | Date;
  closeTime?: string | Date | null;
  netProfit?: number | null;
  playbookId?: string | null;
}

interface IdeaRow {
  id: string;
  title: string;
  description?: string;
  idea_type?: string;
  confidence?: number;
  created_at?: string;
  backtest_status?: string;
}

interface PaperRow {
  id: string;
  title: string;
  arxivId?: string | null;
  authors?: string[];
  publishedDate?: string | null;
  warningCount?: number;
}

interface StrategyRow {
  id: string;
  name: string;
  description?: string;
  category?: string;
}

interface BotRow {
  id: string;
  strategy_id: string;
  symbol: string;
  status: string;
  pnl?: number;
  pnl_pct?: number;
  current_equity?: number;
}

interface CategoryResult<T> {
  items: T[];
  loading: boolean;
  error?: string;
}

// ── Search helpers ──────────────────────────────────────────────────────────

function matches(haystack: string | null | undefined, q: string): boolean {
  if (!haystack) return false;
  return haystack.toLowerCase().includes(q.toLowerCase());
}

async function fetchJson(url: string, signal: AbortSignal): Promise<any> {
  const r = await fetch(url, { signal });
  if (!r.ok) return null; // gracefully skip removed/unavailable sources
  return r.json();
}

// ── Result row renderer ─────────────────────────────────────────────────────

interface ResultItem {
  id: string;
  title: string;
  subtitle?: string;
  tag?: string;
  tagClass?: "green" | "red" | "blue" | "orange" | "default";
}

function resultTagClass(c?: ResultItem["tagClass"]): string {
  switch (c) {
    case "green":
      return "pepy-tag-green";
    case "red":
      return "pepy-tag-red";
    case "blue":
      return "pepy-tag-blue";
    case "orange":
      return "pepy-tag-orange";
    default:
      return "pepy-tag";
  }
}

interface ResultRowProps {
  item: ResultItem;
  onSelect: () => void;
}

function ResultRow({ item, onSelect }: ResultRowProps) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className="w-full flex items-start gap-2 px-3 py-2 text-left transition-colors hover:bg-[var(--paper-2)] border-b border-[var(--rule)] last:border-b-0"
    >
      <div className="min-w-0 flex-1">
        <div
          className="pepy-value truncate"
          style={{ fontSize: "13px", lineHeight: 1.3 }}
          title={item.title}
        >
          {item.title}
        </div>
        {item.subtitle && (
          <div
            className="pepy-label truncate"
            style={{ marginTop: 2, opacity: 0.7 }}
            title={item.subtitle}
          >
            {item.subtitle}
          </div>
        )}
      </div>
      {item.tag && (
        <span
          className={cn(resultTagClass(item.tagClass), "shrink-0")}
          style={{ fontSize: "10px" }}
        >
          {item.tag}
        </span>
      )}
    </button>
  );
}

// ── Main component ──────────────────────────────────────────────────────────

export interface GlobalSearchBarHandle {
  focus: () => void;
}

export const GlobalSearchBar = forwardRef<GlobalSearchBarHandle>(
  function GlobalSearchBar(_props, ref) {
    const inputRef = useRef<HTMLInputElement | null>(null);
    const [query, setQuery] = useState("");
    const [open, setOpen] = useState(false);
    const [loading, setLoading] = useState(false);

    // Per-category result buckets.
    const [trades, setTrades] = useState<CategoryResult<TradeRow>>({
      items: [],
      loading: false,
    });
    const [ideas, setIdeas] = useState<CategoryResult<IdeaRow>>({
      items: [],
      loading: false,
    });
    const [papers, setPapers] = useState<CategoryResult<PaperRow>>({
      items: [],
      loading: false,
    });
    const [strategies, setStrategies] = useState<
      CategoryResult<StrategyRow>
    >({ items: [], loading: false });
    const [bots, setBots] = useState<CategoryResult<BotRow>>({
      items: [],
      loading: false,
    });

    // Expose focus() to the parent (so the keyboard shortcut can focus us).
    useImperativeHandle(
      ref,
      () => ({
        focus: () => {
          inputRef.current?.focus();
          inputRef.current?.select();
          setOpen(true);
        },
      }),
      []
    );

    // Debounced search — only fires when query ≥ 1 char and the popover is open.
    const abortRef = useRef<AbortController | null>(null);

    const runSearch = useCallback(async (q: string) => {
      // Cancel any in-flight search.
      if (abortRef.current) abortRef.current.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setLoading(true);
      setTrades({ items: [], loading: true });
      setIdeas({ items: [], loading: true });
      setPapers({ items: [], loading: true });
      setStrategies({ items: [], loading: true });
      setBots({ items: [], loading: true });

      // Each category fetch is independent — wrap each in try/catch so a single
      // failure doesn't kill the rest. The AbortController cancels everything
      // if a newer search starts.
      const fetchTrades = async () => {
        try {
          const j = await fetchJson(
            `/api/edgelog/trades?limit=50&q=${encodeURIComponent(q)}`,
            controller.signal
          );
          const rows: TradeRow[] = j.trades ?? [];
          const filtered = rows
            .filter((t) =>
              matches(t.symbol, q) ||
              matches(t.direction, q) ||
              matches(t.status, q) ||
              matches(String(t.ticket ?? ""), q)
            )
            .slice(0, 4);
          setTrades({ items: filtered, loading: false });
        } catch (e: unknown) {
          if ((e as any)?.name === "AbortError") return;
          setTrades({ items: [], loading: false, error: String(e) });
        }
      };

      const fetchIdeas = async () => {
        try {
          const j = await fetchJson(
            `/api/quant-mind/ideas?q=${encodeURIComponent(q)}`,
            controller.signal
          );
          const rows: IdeaRow[] = j.ideas ?? [];
          const filtered = rows
            .filter(
              (i) =>
                matches(i.title, q) ||
                matches(i.description, q) ||
                matches(i.idea_type, q) ||
                matches(i.id, q)
            )
            .slice(0, 4);
          setIdeas({ items: filtered, loading: false });
        } catch (e: unknown) {
          if ((e as any)?.name === "AbortError") return;
          setIdeas({ items: [], loading: false, error: String(e) });
        }
      };

      const fetchPapers = async () => {
        try {
          const j = await fetchJson(
            `/api/quant-mind/papers/list?limit=50&q=${encodeURIComponent(q)}`,
            controller.signal
          );
          const rows: PaperRow[] = j.artifacts ?? [];
          const filtered = rows
            .filter(
              (p) =>
                matches(p.title, q) ||
                matches(p.arxivId, q) ||
                (p.authors ?? []).some((a) => matches(a, q))
            )
            .slice(0, 4);
          setPapers({ items: filtered, loading: false });
        } catch (e: unknown) {
          if ((e as any)?.name === "AbortError") return;
          setPapers({ items: [], loading: false, error: String(e) });
        }
      };

      const fetchStrategies = async () => {
        try {
          const j = await fetchJson(
            `/api/strategies?q=${encodeURIComponent(q)}`,
            controller.signal
          );
          const rows: StrategyRow[] = j.strategies ?? [];
          const filtered = rows
            .filter(
              (s) =>
                matches(s.name, q) ||
                matches(s.id, q) ||
                matches(s.description, q) ||
                matches(s.category, q)
            )
            .slice(0, 4);
          setStrategies({ items: filtered, loading: false });
        } catch (e: unknown) {
          if ((e as any)?.name === "AbortError") return;
          setStrategies({ items: [], loading: false, error: String(e) });
        }
      };

      const fetchBots = async () => {
        try {
          const j = await fetchJson(
            `/api/bots/list?q=${encodeURIComponent(q)}`,
            controller.signal
          );
          const rows: BotRow[] = j.bots ?? [];
          const filtered = rows
            .filter(
              (b) =>
                matches(b.id, q) ||
                matches(b.symbol, q) ||
                matches(b.strategy_id, q) ||
                matches(b.status, q)
            )
            .slice(0, 4);
          setBots({ items: filtered, loading: false });
        } catch (e: unknown) {
          if ((e as any)?.name === "AbortError") return;
          setBots({ items: [], loading: false, error: String(e) });
        }
      };

      await Promise.allSettled([
        fetchTrades(),
        fetchIdeas(),
        fetchPapers(),
        fetchStrategies(),
        fetchBots(),
      ]);
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }, []);

    // Debounce the search by 250ms.
    useEffect(() => {
      if (!open) return;
      const q = query.trim();
      if (q.length === 0) {
        setTrades({ items: [], loading: false });
        setIdeas({ items: [], loading: false });
        setPapers({ items: [], loading: false });
        setStrategies({ items: [], loading: false });
        setBots({ items: [], loading: false });
        setLoading(false);
        return;
      }
      const t = setTimeout(() => {
        void runSearch(q);
      }, 250);
      return () => clearTimeout(t);
    }, [query, open, runSearch]);

    // Navigation: dispatch the cross-project navigate event the AppShell /
    // page.tsx already listens for.
    const navigate = useCallback(
      (project: ProjectId, section?: string, id?: string) => {
        window.dispatchEvent(
          new CustomEvent("quant-hub:navigate", {
            detail: { project, section, id },
          })
        );
        setOpen(false);
        inputRef.current?.blur();
        setQuery("");
      },
      []
    );

    // Escape closes the popover (in addition to Popover's own escape).
    function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
      if (e.key === "Escape") {
        setOpen(false);
        inputRef.current?.blur();
      } else if (e.key === "Enter") {
        // Open on Enter if there are results.
        if (!open) setOpen(true);
      }
    }

    // Flatten category results for the dropdown rendering.
    const tradeItems: ResultItem[] = useMemo(
      () =>
        trades.items.map((t) => ({
          id: `trade-${t.id ?? t.ticket ?? t.symbol}`,
          title: `${t.symbol} ${t.direction ?? ""}`.trim(),
          subtitle: `Trade #${t.ticket ?? t.id ?? "?"}${
            t.status ? ` · ${t.status}` : ""
          }${
            t.netProfit != null
              ? ` · ${t.netProfit >= 0 ? "+" : ""}${t.netProfit.toFixed(2)}`
              : ""
          }`,
          tag: "edgelog",
          tagClass: "default",
        })),
      [trades.items]
    );

    const ideaItems: ResultItem[] = useMemo(
      () =>
        ideas.items.map((i) => ({
          id: `idea-${i.id}`,
          title: i.title,
          subtitle: i.idea_type
            ? `${i.idea_type}${
                i.confidence != null ? ` · conf ${(i.confidence * 100).toFixed(0)}%` : ""
              }${i.backtest_status ? ` · ${i.backtest_status}` : ""}`
            : undefined,
          tag: "idea",
          tagClass: "blue",
        })),
      [ideas.items]
    );

    const paperItems: ResultItem[] = useMemo(
      () =>
        papers.items.map((p) => ({
          id: `paper-${p.id}`,
          title: p.title,
          subtitle: [
            p.arxivId ? `arXiv:${p.arxivId}` : null,
            p.authors && p.authors.length > 0
              ? p.authors.slice(0, 2).join(", ") +
                (p.authors.length > 2 ? " et al." : "")
              : null,
            p.publishedDate
              ? new Date(p.publishedDate).toLocaleDateString()
              : null,
          ]
            .filter(Boolean)
            .join(" · "),
          tag: "paper",
          tagClass: "default",
        })),
      [papers.items]
    );

    const strategyItems: ResultItem[] = useMemo(
      () =>
        strategies.items.map((s) => ({
          id: `strategy-${s.id}`,
          title: s.name,
          subtitle: [s.category, s.description].filter(Boolean).join(" · "),
          tag: "strategy",
          tagClass: "orange",
        })),
      [strategies.items]
    );

    const botItems: ResultItem[] = useMemo(
      () =>
        bots.items.map((b) => ({
          id: `bot-${b.id}`,
          title: `${b.symbol} · ${b.strategy_id}`,
          subtitle: `${b.status}${
            b.pnl_pct != null
              ? ` · ${b.pnl_pct >= 0 ? "+" : ""}${b.pnl_pct.toFixed(2)}%`
              : ""
          }`,
          tag: "bot",
          tagClass:
            b.status === "running"
              ? "green"
              : b.status === "stopped" || b.status === "killed"
              ? "red"
              : "default",
        })),
      [bots.items]
    );

    const hasAny =
      tradeItems.length > 0 ||
      ideaItems.length > 0 ||
      paperItems.length > 0 ||
      strategyItems.length > 0 ||
      botItems.length > 0;
    const allLoading =
      loading &&
      !hasAny &&
      (trades.loading ||
        ideas.loading ||
        papers.loading ||
        strategies.loading ||
        bots.loading);
    const q = query.trim();

    function clearInput() {
      setQuery("");
      inputRef.current?.focus();
    }

    return (
      <Popover open={open} onOpenChange={setOpen}>
        <div className="relative flex items-center">
          <Search
            size={13}
            className="absolute left-2.5 text-muted-foreground pointer-events-none"
            aria-hidden="true"
          />
          <PopoverTrigger asChild>
            <input
              ref={inputRef}
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                if (!open) setOpen(true);
              }}
              onFocus={() => setOpen(true)}
              onKeyDown={handleKeyDown}
              placeholder="Search trades, ideas, papers, bots…"
              aria-label="Global search"
              role="searchbox"
              className="w-44 sm:w-56 h-8 pl-8 pr-12 text-xs font-mono bg-transparent border border-border rounded-md focus:outline-none focus:border-foreground/40 transition-colors placeholder:text-muted-foreground/60"
              style={{ fontSize: "11px" }}
            />
          </PopoverTrigger>

          {/* ⌘K hint badge — visible only when the input is empty */}
          {query.length === 0 && (
            <kbd
              className="absolute right-2 pointer-events-none hidden sm:inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[9px] font-mono uppercase tracking-wider text-muted-foreground/70 border border-border rounded"
              aria-hidden="true"
            >
              ⌘K
            </kbd>
          )}

          {/* Clear button — visible when there's text */}
          {query.length > 0 && (
            <button
              type="button"
              onClick={clearInput}
              className="absolute right-1.5 flex items-center justify-center w-5 h-5 text-muted-foreground hover:text-foreground"
              aria-label="Clear search"
            >
              <X size={12} />
            </button>
          )}
        </div>

        <PopoverContent
          align="end"
          sideOffset={6}
          className="w-[440px] max-w-[calc(100vw-1rem)] p-0"
          style={{
            background: "var(--paper)",
            border: "1px solid var(--rule)",
            borderRadius: "10px",
            boxShadow: "0 8px 24px rgba(0,0,0,0.08)",
          }}
          onOpenAutoFocus={(e) => e.preventDefault()}
        >
          {/* Header bar */}
          <div
            className="flex items-center justify-between px-3 py-2 border-b border-[var(--rule)]"
            style={{ background: "var(--paper-2)" }}
          >
            <span className="pepy-label">Search results</span>
            <span className="pepy-label" style={{ opacity: 0.6 }}>
              {q ? `"${q}"` : "type to search"}
            </span>
          </div>

          {/* Body — scrollable list of categories */}
          <div className="max-h-[420px] overflow-y-auto">
            {!q && (
              <div className="px-4 py-8 text-center">
                <p
                  className="pepy-body-serif"
                  style={{ fontSize: "13px", opacity: 0.8 }}
                >
                  Search across trade logs, ideas, papers, strategies, and bots.
                </p>
                <p
                  className="pepy-label"
                  style={{ marginTop: 8, opacity: 0.6 }}
                >
                  Press ⌘K anytime to focus this search.
                </p>
              </div>
            )}

            {q && allLoading && (
              <div className="px-4 py-8 flex items-center justify-center gap-2 text-muted-foreground">
                <Loader2 size={14} className="animate-spin" />
                <span className="pepy-label">Searching…</span>
              </div>
            )}

            {q && !allLoading && !hasAny && (
              <div className="px-4 py-8 text-center">
                <p
                  className="pepy-body-serif"
                  style={{ fontSize: "13px", opacity: 0.7 }}
                >
                  No matches found for{" "}
                  <strong style={{ color: "var(--ink)" }}>"{q}"</strong>.
                </p>
              </div>
            )}

            {q && hasAny && (
              <>
                {tradeItems.length > 0 && (
                  <CategorySection
                    label="Trade logs"
                    project="edgelog"
                    section="trade-log"
                    onNavigate={navigate}
                    items={tradeItems}
                  />
                )}
                {ideaItems.length > 0 && (
                  <CategorySection
                    label="Ideas"
                    project="quantmind"
                    section="ideas"
                    onNavigate={navigate}
                    items={ideaItems}
                  />
                )}
                {paperItems.length > 0 && (
                  <CategorySection
                    label="Papers"
                    project="quantmind"
                    section="papers"
                    onNavigate={navigate}
                    items={paperItems}
                  />
                )}
                {strategyItems.length > 0 && (
                  <CategorySection
                    label="Strategies"
                    project="quantforge"
                    section="backtest"
                    onNavigate={navigate}
                    items={strategyItems}
                  />
                )}
                {botItems.length > 0 && (
                  <CategorySection
                    label="Bots"
                    project="quantforge"
                    section="bots"
                    onNavigate={navigate}
                    items={botItems}
                  />
                )}
              </>
            )}
          </div>

          {/* Footer */}
          <div
            className="flex items-center justify-between px-3 py-2 border-t border-[var(--rule)]"
            style={{ background: "var(--paper-2)" }}
          >
            <span className="pepy-label" style={{ opacity: 0.6 }}>
              ↑↓ navigate · ↵ open · esc close
            </span>
            <span className="pepy-label" style={{ opacity: 0.6 }}>
              cross-workspace
            </span>
          </div>
        </PopoverContent>
      </Popover>
    );
  }
);

// ── Category section ─────────────────────────────────────────────────────────

interface CategorySectionProps {
  label: string;
  project: ProjectId;
  section: string;
  onNavigate: (
    project: ProjectId,
    section?: string,
    id?: string
  ) => void;
  items: ResultItem[];
}

function CategorySection({
  label,
  project,
  section,
  onNavigate,
  items,
}: CategorySectionProps) {
  return (
    <div className="border-b border-[var(--rule)] last:border-b-0">
      <div
        className="flex items-center justify-between px-3 py-1.5"
        style={{ background: "var(--paper-2)" }}
      >
        <span className="pepy-label">{label}</span>
        <span className="pepy-label" style={{ opacity: 0.5 }}>
          {project}/{section}
        </span>
      </div>
      {items.map((item) => (
        <ResultRow
          key={item.id}
          item={item}
          onSelect={() => onNavigate(project, section, item.id)}
        />
      ))}
    </div>
  );
}

export default GlobalSearchBar;
