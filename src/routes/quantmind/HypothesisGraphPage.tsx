"use client";

// ─────────────────────────────────────────────────────────────────────────────
// HypothesisGraphPage — the "memory" view of the self-improving quant loop.
//
// Every backtest run that the engine persists ALSO writes a `QmHypothesisLesson`
// row carrying: the failure mode, the LLM lesson text (if a fine-tune was
// run), the suggestion JSON, the structural fingerprint (strategy|asset|tf|indicator),
// and the metrics snapshot. This page reads those rows back, renders aggregate
// stats, lets the user filter by strategy / asset class / failure mode / verdict,
// and shows every lesson in a paginated list.
//
// The "Repeat fingerprints" section highlights when the same hypothesis shape
// has been tested 2+ times — i.e. the user keeps trying the same thing. That's
// the signal the fine-tune engine uses to recommend "abandon".
//
// Clicking a row dispatches `quant-hub:navigate` to jump to the idea in the
// Trading Ideas page (so the user can act on the lesson).
// ─────────────────────────────────────────────────────────────────────────────

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Brain,
  Loader2,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  X,
  AlertCircle,
  Network,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  formatRelativeTime,
} from "@/components/notifications/notification-types";

// ── Constants ───────────────────────────────────────────────────────────────

const PAGE_SIZE = 50;

// Failure mode color map (mirrors FineTunePanel.tsx — kept local to avoid a
// cross-file import cycle; if these drift, the badges on the graph will look
// out of sync with the in-card badges).
const FAILURE_MODE_COLOR: Record<string, string> = {
  too_few_trades: "border-amber-500/40 text-amber-600 dark:text-amber-400",
  low_sharpe: "border-sky-500/40 text-sky-600 dark:text-sky-400",
  high_drawdown: "border-rose-500/40 text-rose-600 dark:text-rose-400",
  negative_return: "border-rose-500/40 text-rose-600 dark:text-rose-400",
  low_winrate: "border-orange-500/40 text-orange-600 dark:text-orange-400",
  insufficient_data: "border-slate-500/40 text-slate-600 dark:text-slate-400",
  engine_error: "border-rose-500/40 text-rose-600 dark:text-rose-400",
  passed: "border-emerald-500/40 text-emerald-600 dark:text-emerald-400",
};

const FAILURE_MODE_LABEL: Record<string, string> = {
  too_few_trades: "Too few trades",
  low_sharpe: "Low Sharpe",
  high_drawdown: "High drawdown",
  negative_return: "Negative return",
  low_winrate: "Low win rate",
  insufficient_data: "Insufficient data",
  engine_error: "Engine error",
  passed: "Passed",
};

const VERDICT_COLOR: Record<string, string> = {
  passed: "border-emerald-500/40 text-emerald-600 dark:text-emerald-400",
  failed: "border-rose-500/40 text-rose-600 dark:text-rose-400",
  error: "border-amber-500/40 text-amber-600 dark:text-amber-400",
};

const VERDICT_LABEL: Record<string, string> = {
  passed: "Passed",
  failed: "Failed",
  error: "Error",
};

const FAILURE_MODE_FILTERS = [
  { id: "too_few_trades", label: "Too few trades" },
  { id: "low_sharpe", label: "Low Sharpe" },
  { id: "high_drawdown", label: "High drawdown" },
  { id: "negative_return", label: "Negative return" },
  { id: "low_winrate", label: "Low win rate" },
  { id: "insufficient_data", label: "Insufficient data" },
  { id: "engine_error", label: "Engine error" },
  { id: "passed", label: "Passed" },
];

const VERDICT_FILTERS = [
  { id: "passed", label: "Passed" },
  { id: "failed", label: "Failed" },
  { id: "error", label: "Error" },
];

// ── Wire types (mirror /api/quant-mind/hypothesis-graph response) ───────────

type FailureMode = string;

interface SimilarHypothesis {
  id: string;
  ideaId: string;
  ideaTitle: string;
  fingerprint: string;
  strategyType: string;
  assetClass: string;
  timeframe: string;
  indicatorKey: string;
  regimeLabel: string | null;
  verdict: "passed" | "failed" | "error";
  failureMode: FailureMode;
  failureModeDetail: string;
  lessonText: string | null;
  suggestionJson: string | null;
  sharpeRatio: number;
  maxDrawdown: number;
  totalTrades: number;
  totalReturn: number;
  dataSource: string;
  createdAt: string;
}

interface RepeatFingerprint {
  fingerprint: string;
  count: number;
  lastVerdict: string;
}

interface HypothesisGraphStats {
  totalLessons: number;
  passed: number;
  failed: number;
  errored: number;
  lessonsWithLLMAnalysis: number;
  byFailureMode: Record<string, number>;
  byStrategyType: Record<string, number>;
  byAssetClass: Record<string, number>;
  topNegativeLessons: SimilarHypothesis[];
  topPositiveLessons: SimilarHypothesis[];
  repeatFingerprints: RepeatFingerprint[];
}

interface GraphResponse {
  items: SimilarHypothesis[];
  total: number;
  stats: HypothesisGraphStats;
}

// ── Small badge components ───────────────────────────────────────────────────

function FailureModeBadge({ mode }: { mode: FailureMode }) {
  const cls = FAILURE_MODE_COLOR[mode] ?? "border-border text-muted-foreground";
  const label = FAILURE_MODE_LABEL[mode] ?? String(mode);
  return (
    <span
      className={cn(
        "inline-flex items-center px-1.5 py-0.5 text-[10px] uppercase tracking-wider border whitespace-nowrap",
        cls
      )}
    >
      {label}
    </span>
  );
}

function VerdictBadge({ verdict }: { verdict: string }) {
  const cls =
    VERDICT_COLOR[verdict] ?? "border-border text-muted-foreground";
  const label = VERDICT_LABEL[verdict] ?? verdict;
  return (
    <span
      className={cn(
        "inline-flex items-center px-1.5 py-0.5 text-[10px] uppercase tracking-wider border",
        cls
      )}
    >
      {label}
    </span>
  );
}

// ── Stat card ────────────────────────────────────────────────────────────────

function StatCard({
  label,
  value,
  hint,
  accent,
}: {
  label: string;
  value: number | string;
  hint?: string;
  accent?: string;
}) {
  return (
    <div className="border border-border bg-card p-4">
      <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
        {label}
      </p>
      <p
        className={cn(
          "font-serif text-3xl font-tabular mt-1",
          accent ?? "text-foreground"
        )}
      >
        {typeof value === "number" ? value.toLocaleString() : value}
      </p>
      {hint && (
        <p className="text-[10px] text-muted-foreground/70 mt-1">{hint}</p>
      )}
    </div>
  );
}

// ── Page ─────────────────────────────────────────────────────────────────────

export function HypothesisGraphPage() {
  const [items, setItems] = useState<SimilarHypothesis[]>([]);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState<HypothesisGraphStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(0);

  // Filters — empty string means "all".
  const [strategyType, setStrategyType] = useState<string>("");
  const [assetClass, setAssetClass] = useState<string>("");
  const [failureMode, setFailureMode] = useState<string>("");
  const [verdict, setVerdict] = useState<string>("");

  // ── Fetch ────────────────────────────────────────────────────────────────
  const fetchPage = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      params.set("limit", String(PAGE_SIZE));
      params.set("skip", String(page * PAGE_SIZE));
      if (strategyType) params.set("strategyType", strategyType);
      if (assetClass) params.set("assetClass", assetClass);
      if (failureMode) params.set("failureMode", failureMode);
      if (verdict) params.set("verdict", verdict);
      const res = await fetch(
        `/api/quant-mind/hypothesis-graph?${params.toString()}`,
        { cache: "no-store" }
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      const data = (await res.json()) as GraphResponse;
      setItems(data.items ?? []);
      setTotal(Math.max(0, data.total ?? 0));
      setStats(data.stats ?? null);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, [page, strategyType, assetClass, failureMode, verdict]);

  useEffect(() => {
    void fetchPage();
  }, [fetchPage]);

  // Reset to page 0 when any filter changes.
  useEffect(() => {
    setPage(0);
  }, [strategyType, assetClass, failureMode, verdict]);

  const hasFilters =
    !!(strategyType || assetClass || failureMode || verdict);

  function clearFilters() {
    setStrategyType("");
    setAssetClass("");
    setFailureMode("");
    setVerdict("");
  }

  // ── Derived option lists for the filter dropdowns ───────────────────────
  // Pulled from the stats payload so the dropdowns reflect what's actually
  // in the DB (not a hardcoded list that may drift).
  const strategyTypeOptions = useMemo(() => {
    if (!stats) return [];
    return Object.entries(stats.byStrategyType)
      .sort((a, b) => b[1] - a[1])
      .map(([k, n]) => ({ id: k, label: `${k} (${n})` }));
  }, [stats]);

  const assetClassOptions = useMemo(() => {
    if (!stats) return [];
    return Object.entries(stats.byAssetClass)
      .sort((a, b) => b[1] - a[1])
      .map(([k, n]) => ({ id: k, label: `${k} (${n})` }));
  }, [stats]);

  // ── Derived: pagination ────────────────────────────────────────────────
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const hasNext = page + 1 < totalPages;
  const hasPrev = page > 0;

  // ── Row click → jump to the idea in the Trading Ideas page ─────────────
  function handleRowClick(h: SimilarHypothesis) {
    if (typeof window === "undefined") return;
    window.dispatchEvent(
      new CustomEvent("quant-hub:navigate", {
        detail: {
          project: "quantmind",
          section: "ideas",
          entityId: h.ideaId,
        },
      })
    );
  }

  // ── Render ──────────────────────────────────────────────────────────────

  return (
    <div className="p-6 max-w-6xl">
      {/* Header */}
      <div className="mb-6">
        <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
          Quant Mind
        </p>
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="font-serif text-display-md text-foreground">
              Hypothesis Graph
            </h1>
            <p className="text-muted-foreground text-sm mt-1 max-w-2xl">
              The self-improving loop&apos;s memory — every backtest&apos;s
              failure mode + lesson, accumulated so the next idea doesn&apos;t
              repeat the same mistake.
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={fetchPage}
            disabled={loading}
            className="h-8 gap-1.5"
          >
            <RefreshCw size={13} className={cn(loading && "animate-spin")} />
            Refresh
          </Button>
        </div>
      </div>

      {/* Stats grid (5 cards) */}
      {loading && !stats ? (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3 mb-6">
          {Array.from({ length: 5 }).map((_, i) => (
            <div
              key={i}
              className="border border-border bg-card p-4 h-24 animate-pulse"
            >
              <div className="h-2 w-16 bg-muted-foreground/20 mb-3" />
              <div className="h-6 w-12 bg-muted-foreground/30" />
            </div>
          ))}
        </div>
      ) : stats ? (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3 mb-6">
          <StatCard label="Total Lessons" value={stats.totalLessons} />
          <StatCard
            label="Failed"
            value={stats.failed}
            accent="text-rose-500"
          />
          <StatCard
            label="Passed"
            value={stats.passed}
            accent="text-emerald-500"
          />
          <StatCard
            label="With Large Language Model Analysis"
            value={stats.lessonsWithLLMAnalysis}
            hint={
              stats.totalLessons > 0
                ? `${Math.round(
                    (stats.lessonsWithLLMAnalysis / stats.totalLessons) * 100
                  )}% of total`
                : undefined
            }
          />
          <StatCard
            label="Repeat Fingerprints"
            value={stats.repeatFingerprints.length}
            hint="tested 2+ times"
            accent={
              stats.repeatFingerprints.length > 0
                ? "text-amber-500"
                : undefined
            }
          />
        </div>
      ) : null}

      {/* Repeat fingerprints section */}
      {stats && stats.repeatFingerprints.length > 0 && (
        <div className="mb-6 border border-border bg-card p-4">
          <div className="flex items-center gap-2 mb-2">
            <Network size={14} className="text-muted-foreground shrink-0" />
            <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
              Repeat fingerprints · you keep trying the same thing
            </p>
          </div>
          <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-thin">
            {stats.repeatFingerprints.map((rf) => (
              <div
                key={rf.fingerprint}
                className="inline-flex items-center gap-2 px-2 py-1 border border-border bg-muted/30 shrink-0"
              >
                <span className="font-serif text-[11px] text-foreground">
                  {rf.fingerprint}
                </span>
                <Badge
                  variant="outline"
                  className="text-[10px] px-1.5 py-0 h-4 font-tabular"
                >
                  ×{rf.count}
                </Badge>
                <VerdictBadge verdict={rf.lastVerdict} />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Filter bar */}
      <div className="mb-4 flex items-center gap-2 flex-wrap">
        <Select
          value={strategyType || "__all__"}
          onValueChange={(v) => setStrategyType(v === "__all__" ? "" : v)}
        >
          <SelectTrigger className="h-8 w-[180px] text-xs">
            <SelectValue placeholder="Strategy type" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">All strategies</SelectItem>
            {strategyTypeOptions.map((o) => (
              <SelectItem key={o.id} value={o.id}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={assetClass || "__all__"}
          onValueChange={(v) => setAssetClass(v === "__all__" ? "" : v)}
        >
          <SelectTrigger className="h-8 w-[160px] text-xs">
            <SelectValue placeholder="Asset class" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">All assets</SelectItem>
            {assetClassOptions.map((o) => (
              <SelectItem key={o.id} value={o.id}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={failureMode || "__all__"}
          onValueChange={(v) => setFailureMode(v === "__all__" ? "" : v)}
        >
          <SelectTrigger className="h-8 w-[200px] text-xs">
            <SelectValue placeholder="Failure mode" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">All failure modes</SelectItem>
            {FAILURE_MODE_FILTERS.map((f) => (
              <SelectItem key={f.id} value={f.id}>
                {f.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={verdict || "__all__"}
          onValueChange={(v) => setVerdict(v === "__all__" ? "" : v)}
        >
          <SelectTrigger className="h-8 w-[140px] text-xs">
            <SelectValue placeholder="Verdict" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">All verdicts</SelectItem>
            {VERDICT_FILTERS.map((f) => (
              <SelectItem key={f.id} value={f.id}>
                {f.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {hasFilters && (
          <Button
            variant="ghost"
            size="sm"
            onClick={clearFilters}
            className="h-8 gap-1 px-2 text-xs text-muted-foreground"
          >
            <X size={12} />
            Clear
          </Button>
        )}

        <span className="ml-auto text-[11px] text-muted-foreground font-tabular">
          {total.toLocaleString()} total
        </span>
      </div>

      {/* List */}
      {loading && items.length === 0 ? (
        <div className="flex items-center justify-center py-16 border border-border bg-card">
          <Loader2 size={20} className="animate-spin text-muted-foreground" />
        </div>
      ) : error ? (
        <div className="p-4 border border-destructive/40 bg-destructive/5 text-sm text-destructive flex items-start gap-2">
          <AlertCircle size={16} className="mt-0.5 shrink-0" />
          <div>
            <p className="break-words">{error}</p>
            <button
              onClick={() => void fetchPage()}
              className="mt-2 inline-flex items-center gap-1.5 px-2.5 py-1 border border-foreground text-foreground text-xs hover:bg-foreground hover:text-background transition-colors"
            >
              <RefreshCw size={12} />
              Retry
            </button>
          </div>
        </div>
      ) : items.length === 0 ? (
        <div className="p-10 text-center border border-border bg-card">
          <Brain
            size={28}
            className="mx-auto text-muted-foreground/40 mb-3"
          />
          <p className="text-sm text-foreground mb-1">
            No hypotheses recorded yet
          </p>
          <p className="text-xs text-muted-foreground max-w-md mx-auto">
            Run some backtests to start building the graph. Every failed
            backtest becomes a lesson the next idea can learn from — once you
            fine-tune it, the large language model analysis populates the lesson text here.
          </p>
        </div>
      ) : (
        <ul className="border border-border bg-card divide-y divide-border">
          {items.map((h) => (
            <li key={h.id}>
              <button
                type="button"
                onClick={() => handleRowClick(h)}
                className="w-full text-left flex items-start gap-3 px-4 py-3 hover:bg-foreground/[0.02] transition-colors"
              >
                {/* Verdict + failure badges */}
                <div className="flex flex-col gap-1.5 shrink-0 w-[150px]">
                  <VerdictBadge verdict={h.verdict} />
                  <FailureModeBadge mode={h.failureMode} />
                </div>

                {/* Title + fingerprint + lesson */}
                <div className="flex-1 min-w-0">
                  <p
                    className="text-sm text-foreground truncate"
                    title={h.ideaTitle}
                  >
                    {h.ideaTitle || "(untitled)"}
                  </p>
                  <div className="flex items-center gap-2 mt-1 flex-wrap">
                    <span
                      className="font-serif text-[10px] text-muted-foreground/70"
                      title={h.fingerprint}
                    >
                      {h.fingerprint}
                    </span>
                    <span className="text-[10px] text-muted-foreground/70">
                      · {h.strategyType} · {h.assetClass} · {h.timeframe}
                    </span>
                  </div>
                  {h.lessonText ? (
                    <p className="text-[11px] text-muted-foreground italic mt-1.5 line-clamp-2 break-words">
                      “{h.lessonText}”
                    </p>
                  ) : (
                    <p className="text-[10px] text-muted-foreground/60 italic mt-1.5">
                      No large language model analysis yet — run Fine-tune on the idea to populate.
                    </p>
                  )}
                  {h.failureModeDetail && !h.lessonText && (
                    <p className="text-[10px] text-muted-foreground/70 mt-1 line-clamp-1 break-words">
                      {h.failureModeDetail}
                    </p>
                  )}
                </div>

                {/* Metrics (right-aligned, tabular) */}
                <div className="shrink-0 hidden sm:flex flex-col items-end gap-1 w-[150px]">
                  <div className="flex items-center gap-3 text-[11px] font-tabular">
                    <span
                      className={cn(
                        h.sharpeRatio >= 0.5
                          ? "text-emerald-600 dark:text-emerald-400"
                          : h.sharpeRatio < 0
                            ? "text-rose-600 dark:text-rose-400"
                            : "text-foreground"
                      )}
                    >
                      <span className="text-muted-foreground/60 mr-1">Sh</span>
                      {h.sharpeRatio.toFixed(2)}
                    </span>
                    <span className="text-foreground">
                      <span className="text-muted-foreground/60 mr-1">DD</span>
                      {(h.maxDrawdown * 100).toFixed(1)}%
                    </span>
                  </div>
                  <div className="flex items-center gap-3 text-[11px] font-tabular text-muted-foreground">
                    <span>
                      <span className="text-muted-foreground/60 mr-1">Tr</span>
                      {h.totalTrades}
                    </span>
                    <span
                      className={cn(
                        h.totalReturn > 0
                          ? "text-emerald-600 dark:text-emerald-400"
                          : h.totalReturn < 0
                            ? "text-rose-600 dark:text-rose-400"
                            : "text-muted-foreground"
                      )}
                    >
                      <span className="text-muted-foreground/60 mr-1">R</span>
                      {h.totalReturn.toFixed(2)}%
                    </span>
                  </div>
                  <span className="text-[10px] text-muted-foreground/70 mt-0.5">
                    {formatRelativeTime(h.createdAt)}
                  </span>
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}

      {/* Pagination */}
      {total > PAGE_SIZE && (
        <div className="mt-4 flex items-center justify-between">
          <p className="text-xs text-muted-foreground">
            Page {page + 1} of {totalPages} · {total.toLocaleString()} total
          </p>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              disabled={!hasPrev || loading}
              className="h-8 gap-1"
            >
              <ChevronLeft size={13} />
              Prev
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage((p) => p + 1)}
              disabled={!hasNext || loading}
              className="h-8 gap-1"
            >
              Next
              <ChevronRight size={13} />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

export default HypothesisGraphPage;
