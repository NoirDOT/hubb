// ═══════════════════════════════════════════════════════════════════════════
// IdeasPageInternal.tsx — the heavy implementation file for the QuantMind
// ideas page (IMPROVE-2 Task 2 split).
// ═══════════════════════════════════════════════════════════════════════════
//
// This file is a verbatim copy of the original IdeasPage.tsx (4482 lines)
// with the main `IdeasPage` component renamed to `IdeasPageImpl`. All other
// exports (Chip, IdeaCard, BacktestPanel, BacktestTweakPanel, BacktestRun,
// VerdictRule, StrategyDefLite, UnifiedIdea) are preserved.
//
// The slim main `IdeasPage` component now lives in IdeasPage.tsx and
// composes this module's sub-components + the new IdeaFilters sidebar.
//
// Keeping the heavy implementation in a single file (rather than splitting it
// further) preserves all the cross-component dependencies and type sharing
// that have been working since the original IdeasPage.tsx was authored.
// ═══════════════════════════════════════════════════════════════════════════

"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Loader2,
  RefreshCw,
  Sparkles,
  ChevronDown,
  ChevronRight,
  FlaskConical,
  TrendingUp,
  TrendingDown,
  AlertCircle,
  Braces,
  Copy,
  Check,
  Download,
  Upload,
  FileCheck,
  PlusCircle,
  ExternalLink,
  MessageSquare,
  Send,
  CheckCircle2,
  History,
  RotateCcw,
  SlidersHorizontal,
  LineChart,
  BarChart3,
  GitBranch,
  Layers,
  X,
  Plus,
} from "lucide-react";
import ReactMarkdown from "react-markdown";
import { cn } from "@/lib/utils";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useToast } from "@/hooks/use-toast";
import { useRealtimeClient } from "@/hooks/useRealtimeClient";
import {
  useRealtimeProgress,
  type RealtimeEvent,
} from "@/hooks/useRealtimeProgress";
import { ExportMenu } from "@/components/quant-mind/ExportMenu";
import { BacktestHistoryPanel } from "@/components/quant-mind/BacktestHistoryPanel";
import { FineTunePanel } from "@/routes/quantmind/FineTunePanel";
import type {
  QmTradingIdea,
  ExtractedIdeaLLM,
  IdeaType,
  Complexity,
  TimeHorizon,
  AssetClass,
  BacktestStatus,
} from "@/types/quant-mind";

// ─── Color maps (border-only, no fill) ─────────────────────────────────────

const IDEA_TYPE_COLOR: Record<string, string> = {
  strategy_hypothesis: "border-emerald-500/40 text-emerald-600 dark:text-emerald-400",
  market_anomaly: "border-amber-500/40 text-amber-600 dark:text-amber-400",
  factor_signal: "border-violet-500/40 text-violet-600 dark:text-violet-400",
  risk_model: "border-rose-500/40 text-rose-600 dark:text-rose-400",
  execution_algo: "border-sky-500/40 text-sky-600 dark:text-sky-400",
  market_structure: "border-foreground/40 text-foreground",
  general_insight: "border-border text-muted-foreground",
};

const BACKTEST_STATUS_LABEL: Record<string, string> = {
  not_tested: "Not Tested",
  testing: "Testing",
  passed: "Passed",
  failed: "Failed",
};

const BACKTEST_STATUS_COLOR: Record<string, string> = {
  passed: "border-emerald-500/40 text-emerald-600 dark:text-emerald-400",
  testing: "border-amber-500/40 text-amber-600 dark:text-amber-400",
  not_tested: "border-border text-muted-foreground",
  failed: "border-rose-500/40 text-rose-600 dark:text-rose-400",
};

const IDEA_TYPE_LABEL: Record<string, string> = {
  strategy_hypothesis: "Strategy Hypothesis",
  market_anomaly: "Market Anomaly",
  factor_signal: "Factor Signal",
  risk_model: "Risk Model",
  execution_algo: "Execution Algo",
  market_structure: "Market Structure",
  general_insight: "General Insight",
};

const COMPLEXITY_LABEL: Record<string, string> = {
  low: "Low",
  medium: "Med",
  high: "High",
};

const TIME_HORIZON_LABEL: Record<string, string> = {
  intraday: "Intraday",
  swing: "Swing",
  position: "Position",
};

const ASSET_CLASS_LABEL: Record<string, string> = {
  forex: "Forex",
  equities: "Equities",
  crypto: "Crypto",
  commodities: "Commodities",
  bonds: "Bonds",
};

const IDEA_TYPE_FILTERS: { id: "all" | IdeaType; label: string }[] = [
  { id: "all", label: "All" },
  { id: "strategy_hypothesis", label: "Strategy Hypothesis" },
  { id: "market_anomaly", label: "Market Anomaly" },
  { id: "factor_signal", label: "Factor Signal" },
  { id: "risk_model", label: "Risk Model" },
  { id: "execution_algo", label: "Execution Algo" },
  { id: "market_structure", label: "Market Structure" },
  { id: "general_insight", label: "General Insight" },
];

type ConfidenceFilter = "all" | "high" | "med" | "low";
const CONFIDENCE_FILTERS: { id: ConfidenceFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "high", label: "High (>0.7)" },
  { id: "med", label: "Med (0.4-0.7)" },
  { id: "low", label: "Low (<0.4)" },
];

type BacktestFilter = "all" | BacktestStatus;
const BACKTEST_FILTERS: { id: BacktestFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "not_tested", label: "Not Tested" },
  { id: "testing", label: "Testing" },
  { id: "passed", label: "Passed" },
  { id: "failed", label: "Failed" },
];

// ─── Chip ───────────────────────────────────────────────────────────────────
// IMPROVE-2 (Task 4): exported so ideas/IdeaFilters.tsx can reuse the same
// visual style for the new sidebar filter chips. Was previously internal-only.
export function Chip({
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

// ─── Idea card (works for both sample ideas and AI-extracted ideas) ────────
// IMPROVE-2 (Task 2): exported as `IdeaCard` so ideas/IdeaDetailPanel.tsx
// can re-export it under the `IdeaDetailPanel` alias. The internal
// implementation is unchanged.
export type UnifiedIdea =
  | (QmTradingIdea & { _origin: "sample" })
  | (ExtractedIdeaLLM & { _origin: "llm"; id?: string; tags?: string[]; source_title?: string });

export function IdeaCard({
  idea,
  onBacktestRan,
  onImported,
}: {
  idea: UnifiedIdea;
  onBacktestRan?: (verdict: "passed" | "failed" | "error") => void;
  onImported?: (newIdeaId: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [showBacktest, setShowBacktest] = useState(false);
  const [showJson, setShowJson] = useState(false);
  const [showFollowup, setShowFollowup] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showPortfolio, setShowPortfolio] = useState(false);
  // Bumped whenever a backtest finishes for THIS idea. Passed to the
  // BacktestHistoryPanel as `refreshKey` so it refetches the history list
  // and the just-completed run appears at the top of the table.
  const [historyRefreshKey, setHistoryRefreshKey] = useState(0);

  const confidencePct = Math.round((idea.confidence ?? 0) * 100);
  const isLlm = idea._origin === "llm";

  const entry = (idea.entry_conditions || []) as string[];
  const exit = (idea.exit_conditions || []) as string[];
  const ind = (idea.key_indicators || []) as string[];
  const risk = (idea.risk_considerations || []) as string[];
  const hasDetails = entry.length > 0 || exit.length > 0 || ind.length > 0 || risk.length > 0;

  const tags = (idea as any).tags as string[] | undefined;
  const sourceTitle = (idea as any).source_title as string | undefined;
  const sourceUrl = (idea as any).source_url as string | undefined;

  // Backtest is only available for ideas with a stable id (sample + DB-persisted).
  // AI-extracted ideas that haven't been saved yet don't have an id to POST to.
  const ideaId = (idea as any).id as string | undefined;
  const canBacktest = !!ideaId;

  return (
    <article className="px-4 py-4 border-b border-border last:border-b-0 hover:bg-muted/20 transition-colors">
      <div className="flex items-start gap-4">
        <div className="flex-1 min-w-0">
          {/* Top line */}
          <div className="flex flex-wrap items-center gap-2 mb-1.5">
            <span
              className={cn(
                "text-[10px] uppercase tracking-wider px-1.5 py-0.5 border",
                IDEA_TYPE_COLOR[idea.idea_type ?? ""]
              )}
            >
              {IDEA_TYPE_LABEL[idea.idea_type ?? ""]}
            </span>
            {isLlm && (
              <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-violet-500/40 text-violet-600 dark:text-violet-400">
                llm
              </span>
            )}
            {(idea as any).backtest_status && (
              <span
                className={cn(
                  "text-[10px] uppercase tracking-wider px-1.5 py-0.5 border",
                  BACKTEST_STATUS_COLOR[(idea as any).backtest_status as BacktestStatus]
                )}
              >
                {BACKTEST_STATUS_LABEL[(idea as any).backtest_status as BacktestStatus]}
              </span>
            )}
          </div>

          {/* Title */}
          <p className="text-sm font-medium text-foreground mb-1.5 leading-snug">
            {idea.title}
          </p>

          {/* Description */}
          <p className="text-xs text-muted-foreground leading-relaxed line-clamp-3 mb-2">
            {idea.description}
          </p>

          {/* Tag chips row */}
          <div className="flex flex-wrap items-center gap-1.5 mb-2">
            <span className="text-[10px] uppercase tracking-wider border border-border px-1.5 py-0.5 text-muted-foreground">
              {COMPLEXITY_LABEL[idea.complexity ?? ""]}
            </span>
            <span className="text-[10px] uppercase tracking-wider border border-border px-1.5 py-0.5 text-muted-foreground">
              {TIME_HORIZON_LABEL[idea.time_horizon ?? ""]}
            </span>
            {idea.asset_classes?.map((ac) => (
              <span
                key={ac}
                className="text-[10px] uppercase tracking-wider border border-border px-1.5 py-0.5 text-muted-foreground"
              >
                {ASSET_CLASS_LABEL[ac]}
              </span>
            ))}
          </div>

          {/* Source attribution */}
          {sourceTitle && (
            <p className="text-[11px] text-muted-foreground mb-2">
              From:{" "}
              {sourceUrl ? (
                <a
                  href={sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-foreground hover:underline underline-offset-2"
                >
                  {sourceTitle}
                </a>
              ) : (
                <span className="text-foreground">{sourceTitle}</span>
              )}
            </p>
          )}

          {/* Expandable details */}
          {hasDetails && (
            <div className="mt-2">
              <button
                type="button"
                onClick={() => setExpanded((v) => !v)}
                className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground transition-colors"
              >
                {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                {expanded ? "Hide details" : "Show details"}
              </button>
              {expanded && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3 border border-border bg-muted/20 p-3">
                  <DetailList label="Entry conditions" items={entry} />
                  <DetailList label="Exit conditions" items={exit} />
                  <DetailList label="Key indicators" items={ind} />
                  <DetailList label="Risk considerations" items={risk} />
                </div>
              )}
            </div>
          )}

          {/* Tags */}
          {tags && tags.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 mt-2">
              {tags.map((t, i) => (
                <span
                  key={`${t}-${i}`}
                  className="text-[10px] border border-border px-1.5 py-0.5 text-muted-foreground"
                >
                  {t}
                </span>
              ))}
            </div>
          )}

          {/* Actions row */}
          {canBacktest && (
            <div className="flex items-center gap-2 mt-3">
              <button
                type="button"
                onClick={() => setShowBacktest((v) => !v)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] border border-border text-muted-foreground hover:border-foreground hover:text-foreground transition-colors"
              >
                <FlaskConical size={12} />
                {showBacktest ? "Hide backtest" : "Run backtest"}
              </button>
              <button
                type="button"
                onClick={() => setShowJson((v) => !v)}
                className={cn(
                  "inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] border transition-colors",
                  showJson
                    ? "border-foreground bg-foreground text-background"
                    : "border-border text-muted-foreground hover:border-foreground hover:text-foreground"
                )}
              >
                <Braces size={12} />
                {showJson ? "Hide JSON" : "Generate JSON"}
              </button>
              <button
                type="button"
                onClick={() => setShowFollowup((v) => !v)}
                className={cn(
                  "inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] border transition-colors",
                  showFollowup
                    ? "border-foreground bg-foreground text-background"
                    : "border-border text-muted-foreground hover:border-foreground hover:text-foreground"
                )}
              >
                <MessageSquare size={12} />
                {showFollowup ? "Hide chat" : "Follow-up chat"}
              </button>
              <button
                type="button"
                onClick={() => setShowHistory((v) => !v)}
                className={cn(
                  "inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] border transition-colors",
                  showHistory
                    ? "border-foreground bg-foreground text-background"
                    : "border-border text-muted-foreground hover:border-foreground hover:text-foreground"
                )}
                title="Compare past runs side-by-side"
              >
                <History size={12} />
                {showHistory ? "Hide history" : "History"}
              </button>
              <button
                type="button"
                onClick={() => setShowPortfolio((v) => !v)}
                className={cn(
                  "inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] border transition-colors",
                  showPortfolio
                    ? "border-foreground bg-foreground text-background"
                    : "border-border text-muted-foreground hover:border-foreground hover:text-foreground"
                )}
                title="Run the strategy across multiple symbols and aggregate"
              >
                <Layers size={12} />
                {showPortfolio ? "Hide portfolio" : "Portfolio"}
              </button>
            </div>
          )}
          {!canBacktest && (
            <p className="text-[10px] text-muted-foreground mt-3">
              Backtest + strategy JSON + follow-up chat available after the idea is saved to the database.
            </p>
          )}

          {/* Backtest panel */}
          {canBacktest && showBacktest && (
            <BacktestPanel
              ideaId={ideaId!}
              ideaTitle={idea.title}
              onRan={(verdict) => {
                onBacktestRan?.(verdict);
                // Bump the history panel's refresh key so it refetches and
                // shows the just-completed run at the top of the table.
                setHistoryRefreshKey((n) => n + 1);
              }}
            />
          )}

          {/* Strategy JSON panel */}
          {canBacktest && showJson && (
            <StrategyJsonPanel
              ideaId={ideaId!}
              ideaTitle={idea.title}
              onImported={onImported}
            />
          )}

          {/* Follow-up chat panel */}
          {canBacktest && showFollowup && <FollowupChat ideaId={ideaId!} />}

          {/* Backtest history panel — comparison table + trend chart +
              compare-2 dialog. Auto-refreshes when a backtest finishes
              (historyRefreshKey is bumped by the BacktestPanel's onRan). */}
          {canBacktest && showHistory && (
            <BacktestHistoryPanel
              ideaId={ideaId!}
              refreshKey={historyRefreshKey}
            />
          )}

          {/* Portfolio backtest panel — multi-symbol run across 1-5
              symbols (auto-picked by asset class, editable) with equal
              or custom weights. Renders the aggregate portfolio equity
              curve + per-symbol breakdown + overlaid symbol curves. */}
          {canBacktest && showPortfolio && (
            <PortfolioBacktestPanel ideaId={ideaId!} />
          )}
        </div>

        {/* Right rail — confidence */}
        <div
          className="shrink-0 text-right pl-2"
          title="AI self-confidence — the LLM's own claim, not a measured edge. Treat as advisory only."
        >
          <p className="font-serif text-lg font-tabular text-foreground">
            {confidencePct}%
          </p>
          <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
            AI conf
          </p>
        </div>
      </div>
    </article>
  );
}

// ─── Backtest Panel (inline in IdeaCard) ────────────────────────────────────
//
// IMPROVE-2 (Task 2): exported so ideas/IdeaBacktestPanel.tsx can re-export
// it under the `IdeaBacktestPanel` alias. The internal implementation is
// unchanged.
//
// Calls POST /api/quant-mind/ideas/[id]/backtest, then renders the verdict +
// headline metrics + a sparkline of the equity curve + the translator notes.
// On mount, also GETs the latest persisted backtest (if any) so re-opening a
// card shows the prior result without re-running.

/** Verdict rule thresholds (mirrors `VerdictRule` on the server). */
export interface VerdictRule {
  minTrades: number;
  minSharpe: number;
  minTotalReturn: number;
  maxDrawdown: number;
}

/** Serializable strategy definition (subset of `StrategyDefinition` — the
 *  `generate` function is stripped by /api/strategies before sending). */
export interface StrategyDefLite {
  id: string;
  name: string;
  description: string;
  category: string;
  preferredTimeframe?: string;
  paramDefs: Array<{
    name: string;
    label: string;
    defaultValue: number;
    min: number;
    max: number;
    step: number;
    description: string;
  }>;
  defaultParams: Record<string, number>;
}

export interface BacktestRun {
  ideaId: string;
  ideaTitle: string;
  matchedStrategy: string;
  matchConfidence: number;
  matchNotes: string;
  config: Record<string, unknown>;
  verdict: "passed" | "failed" | "error";
  verdictReason: string;
  /** The verdict rule actually used (per-strategy category rule, optionally
   *  patched with verdictOverrides). Newer persisted rows carry this; legacy
   *  rows (and error responses) may not — the UI falls back to deriving the
   *  rule client-side from the matched strategy's category. */
  verdictRule?: VerdictRule | null;
  /** True when verdictOverrides were applied to the rule (UI cue). */
  verdictRuleCustomized?: boolean;
  engineMs: number;
  dataSource: string;
  /** Provenance of the bars used. Newer persisted rows carry this; legacy
   *  rows (and error responses) may not — the UI falls back to `dataSource`. */
  dataProvenance?: {
    source: string;
    attemptedSources: string[];
    barsFetched: number;
    fallbackReason?: string;
  } | null;
  errorMessage?: string;
  runAt: string;
  metrics: {
    totalReturn: number;
    annualizedReturn: number;
    buyAndHoldReturn: number;
    sharpeRatio: number;
    sortinoRatio: number;
    calmarRatio: number;
    maxDrawdown: number;
    annualizedVolatility: number;
    totalTrades: number;
    winRate: number;
    profitFactor: number;
    avgTrade: number;
    expectancy: number;
    recoveryFactor: number;
  } | null;
  finalEquity: number | null;
  initialCapital: number | null;
  equityCurve: { date: string; equity: number; drawdownPct: number }[];
  tradesCount: number;
  sampleTrades: any[];
  persistedId?: string;
}

// IMPROVE-2 (Task 2): exported as `BacktestPanel` so
// ideas/IdeaBacktestPanel.tsx can re-export it under the `IdeaBacktestPanel`
// alias. The internal implementation is unchanged.
export function BacktestPanel({
  ideaId,
  ideaTitle,
  onRan,
}: {
  ideaId: string;
  ideaTitle: string;
  onRan?: (verdict: "passed" | "failed" | "error") => void;
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [run, setRun] = useState<BacktestRun | null>(null);
  const [loadedExisting, setLoadedExisting] = useState(false);
  // Strategy registry cache — fetched once when a run is available so the
  // Tweak panel can render per-param inputs and the verdict banner can show
  // the strategy's category slug. Null while loading; empty array on fetch
  // failure (UI degrades gracefully — verdict rule line just hides).
  const [strategyDefs, setStrategyDefs] = useState<StrategyDefLite[] | null>(null);

  // ─── Realtime progress (socket.io via gateway → port 3030) ─────────────
  // Subscribe to backtest:* events for this tab's clientId. We filter to
  // events whose payload.ideaId matches THIS panel's ideaId so multiple
  // panels open at once don't cross-pollinate each other's timelines.
  const { clientId } = useRealtimeClient();
  const allBacktestEvents = useRealtimeProgress(clientId, [
    "backtest:start",
    "backtest:translating",
    "backtest:fetching-bars",
    "backtest:running",
    "backtest:complete",
    "backtest:error",
  ]);

  // Per-ideaId filter: only show events for THIS panel's idea.
  const myEvents = useMemo(() => {
    return allBacktestEvents.filter((ev) => {
      const payload = ev.data as { ideaId?: string } | null;
      return payload?.ideaId === ideaId;
    });
  }, [allBacktestEvents, ideaId]);

  // Realtime error events arrive before the HTTP 500 response. Surface
  // them immediately so the user sees the error without waiting.
  useEffect(() => {
    if (myEvents.length === 0) return;
    const last = myEvents[myEvents.length - 1];
    if (last.event === "backtest:error") {
      const errMsg = (last.data as any)?.error || "Backtest failed";
      setError(errMsg);
      setLoading(false);
    }
  }, [myEvents]);

  // On mount, try to load the latest persisted backtest.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/quant-mind/ideas/${encodeURIComponent(ideaId)}/backtest`, {
          cache: "no-store",
        });
        if (res.ok) {
          const data = (await res.json()) as BacktestRun;
          if (!cancelled && data && data.verdict) {
            setRun(data);
          }
        }
      } catch {
        // 404 = no prior run, that's fine.
      } finally {
        if (!cancelled) setLoadedExisting(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [ideaId]);

  // Fetch the strategy registry once we have a run — needed so the Tweak
  // panel can render per-param inputs (paramDefs) and the verdict banner
  // can resolve the strategy's category for the rule label. Cached at the
  // component level (re-fetched only if ideaId changes — different idea
  // could in principle map to a different strategy, though in practice
  // the registry is static per session).
  useEffect(() => {
    if (!run) return;
    if (strategyDefs) return; // already cached
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/strategies", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as { strategies?: StrategyDefLite[] };
        if (!cancelled && Array.isArray(data.strategies)) {
          setStrategyDefs(data.strategies);
        }
      } catch {
        // Strategy list unavailable — the Tweak panel + verdict rule line
        // will degrade gracefully (just hide the rule line).
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [run, strategyDefs]);

  /**
   * Run (or re-run) the backtest. Accepts optional `overrides` (config
   * patches) and `verdictOverrides` (verdict-rule patches). When neither
   * is supplied, runs with the translator defaults — same as the original
   * "Run backtest" button.
   */
  async function runBacktest(opts?: {
    overrides?: Record<string, unknown>;
    verdictOverrides?: Partial<VerdictRule>;
  }) {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/quant-mind/ideas/${encodeURIComponent(ideaId)}/backtest`,
        {
          method: "POST",
          // Pass the per-tab realtime clientId so the server knows which
          // socket.io room to broadcast backtest:* progress events to.
          headers: {
            "Content-Type": "application/json",
            ...(clientId ? { "x-qm-client-id": clientId } : {}),
          },
          body: JSON.stringify({
            overrides: opts?.overrides ?? {},
            verdictOverrides: opts?.verdictOverrides ?? {},
          }),
        }
      );
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody?.error || `API ${res.status}`);
      }
      const data = (await res.json()) as BacktestRun;
      setRun(data);
      onRan?.(data.verdict);
    } catch (e: unknown) {
      setError((e instanceof Error ? e.message : String(e)) || "Backtest failed");
    } finally {
      setLoading(false);
    }
  }

  // Resolve the strategy definition for the current run's strategyId so
  // we can show paramDefs in the Tweak panel + the category slug in the
  // verdict banner.
  const strategyId = (run?.config?.strategyId as string | undefined) ?? "";
  const strategyDef = useMemo(() => {
    if (!strategyDefs || !strategyId) return null;
    return strategyDefs.find((s) => s.id === strategyId) ?? null;
  }, [strategyDefs, strategyId]);

  return (
    <div className="mt-3 border border-border bg-muted/30 p-3">
      <div className="flex items-center justify-between mb-2">
        <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
          Backtest bridge
        </p>
        <button
          type="button"
          onClick={() => runBacktest()}
          disabled={loading}
          className={cn(
            "inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] border transition-colors",
            loading
              ? "border-border text-muted-foreground cursor-wait"
              : "border-foreground bg-foreground text-background hover:opacity-90"
          )}
        >
          {loading ? (
            <>
              <Loader2 size={12} className="animate-spin" />
              Running…
            </>
          ) : (
            <>
              <FlaskConical size={12} />
              {run ? "Re-run backtest" : "Run backtest"}
            </>
          )}
        </button>
      </div>

      {/* Realtime progress timeline — shown while loading if we've received
          any backtest:* events for this idea. Falls back to the simple
          "Running…" button label if realtime hasn't fired yet (e.g. the
          realtime-svc is down). */}
      {loading && myEvents.length > 0 && (
        <BacktestProgressTimeline events={myEvents} />
      )}

      {error && (
        <div className="flex items-start gap-2 text-xs text-rose-600 dark:text-rose-400 mb-2">
          <AlertCircle size={14} className="mt-0.5 shrink-0" />
          <span className="break-words">{error}</span>
        </div>
      )}

      {!run && !error && !loading && loadedExisting && (
        <p className="text-[11px] text-muted-foreground">
          No backtest run yet. Click <span className="text-foreground">Run backtest</span> to translate this idea into a strategy and simulate it.
        </p>
      )}

      {run && (
        <>
          <BacktestResultView run={run} strategyDef={strategyDef} />
          <BacktestTweakPanel
            run={run}
            strategyDef={strategyDef}
            loading={loading}
            onApply={(overrides, verdictOverrides) =>
              runBacktest({ overrides, verdictOverrides })
            }
          />
          <AdvancedAnalysisPanel ideaId={ideaId} />
          {(run.verdict === "failed" || run.verdict === "error") && (
            <FineTunePanel
              ideaId={ideaId}
              run={run}
              onApplied={(newRun) => setRun(newRun)}
            />
          )}
        </>
      )}
    </div>
  );
}

// ── Advanced Analysis Panel ─────────────────────────────────────────────────
//
// Collapsible section below the Tweak & Re-run panel. Three tabs:
//   • Optimization  → grid search over strategy params (top 5 by Sharpe)
//   • Walk-Forward  → train on slices 0..i, test on slice i+1 (5 folds)
//   • Monte Carlo   → bootstrap-shuffle trade order 1000× for equity dist
//
// Each tab has its own Run button + loading + error state and renders a
// tab-specific result view. All three reuse the same engine via the
// /api/quant-mind/ideas/[id]/optimize endpoint.

type AnalysisType = "optimization" | "walk_forward" | "monte_carlo";

interface OptimizationTrialView {
  params: Record<string, number>;
  sharpe: number;
  totalReturn: number;
  maxDrawdown: number;
  totalTrades: number;
  verdict: "passed" | "failed";
  config?: Record<string, unknown>;
}
interface OptimizationResultView {
  ok: boolean;
  error?: string;
  best?: OptimizationTrialView;
  trials: OptimizationTrialView[];
  durationMs: number;
}
interface WalkForwardResultView {
  ok: boolean;
  error?: string;
  folds: Array<{
    fold: number;
    trainSharpe: number;
    testSharpe: number;
    trainReturn: number;
    testReturn: number;
  }>;
  aggregate?: {
    avgTestSharpe: number;
    sharpeStability: number;
    pctProfitableFolds: number;
  };
  durationMs: number;
}
interface MonteCarloResultView {
  ok: boolean;
  error?: string;
  numSimulations: number;
  percentiles?: { p5: number; p50: number; p95: number };
  probabilityOfRuin?: number;
  histogram?: number[];
  durationMs: number;
}

function AdvancedAnalysisPanel({ ideaId }: { ideaId: string }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<AnalysisType>("optimization");

  // Per-tab loading / error / result state. Keeping them separate means a
  // slow Monte Carlo run doesn't block switching to the Optimization tab.
  const [optLoading, setOptLoading] = useState(false);
  const [optError, setOptError] = useState<string | null>(null);
  const [optResult, setOptResult] = useState<OptimizationResultView | null>(null);

  const [wfLoading, setWfLoading] = useState(false);
  const [wfError, setWfError] = useState<string | null>(null);
  const [wfResult, setWfResult] = useState<WalkForwardResultView | null>(null);

  const [mcLoading, setMcLoading] = useState(false);
  const [mcError, setMcError] = useState<string | null>(null);
  const [mcResult, setMcResult] = useState<MonteCarloResultView | null>(null);

  async function runAnalysis(type: AnalysisType) {
    const setLoading =
      type === "optimization"
        ? setOptLoading
        : type === "walk_forward"
          ? setWfLoading
          : setMcLoading;
    const setError =
      type === "optimization"
        ? setOptError
        : type === "walk_forward"
          ? setWfError
          : setMcError;
    const setResult =
      type === "optimization"
        ? setOptResult
        : type === "walk_forward"
          ? setWfResult
          : setMcResult;

    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/quant-mind/ideas/${encodeURIComponent(ideaId)}/optimize`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ analysisType: type }),
        }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || `API ${res.status}`);
      setResult(data.result);
    } catch (e: unknown) {
      setError((e instanceof Error ? e.message : String(e)) || "Analysis failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="mt-3 border border-border">
      <CollapsibleTrigger asChild>
        <button
          type="button"
          className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px] border-b border-border bg-muted/30 hover:bg-muted/60 transition-colors"
        >
          <span className="flex items-center gap-1.5 text-muted-foreground uppercase tracking-widest">
            <LineChart size={12} />
            Advanced analysis
          </span>
          <ChevronDown
            size={14}
            className={cn(
              "text-muted-foreground transition-transform",
              open && "rotate-180"
            )}
          />
        </button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="p-3">
          <Tabs value={tab} onValueChange={(v) => setTab(v as AnalysisType)}>
            <TabsList className="h-8">
              <TabsTrigger value="optimization" className="text-[11px] gap-1 px-2">
                <SlidersHorizontal size={11} />
                Optimization
              </TabsTrigger>
              <TabsTrigger value="walk_forward" className="text-[11px] gap-1 px-2">
                <GitBranch size={11} />
                Walk-Forward
              </TabsTrigger>
              <TabsTrigger value="monte_carlo" className="text-[11px] gap-1 px-2">
                <BarChart3 size={11} />
                Monte Carlo
              </TabsTrigger>
            </TabsList>

            {/* ── Optimization tab ─────────────────────────────────────── */}
            <TabsContent value="optimization">
              <AdvancedTabShell
                loading={optLoading}
                error={optError}
                onRun={() => runAnalysis("optimization")}
                hasResult={!!optResult}
                durationMs={optResult?.durationMs}
              >
                {optResult?.best && (
                  <div className="border border-emerald-500/40 bg-emerald-500/5 p-2 mb-2">
                    <p className="text-[10px] uppercase tracking-widest text-emerald-600 dark:text-emerald-400">
                      Best (by Sharpe)
                    </p>
                    <TrialRow trial={optResult.best} best />
                  </div>
                )}
                {optResult && optResult.trials.length > 0 && (
                  <div className="border border-border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="h-7 text-[10px]">Params</TableHead>
                          <TableHead className="h-7 text-[10px] text-right">Sharpe</TableHead>
                          <TableHead className="h-7 text-[10px] text-right">Return</TableHead>
                          <TableHead className="h-7 text-[10px] text-right">MaxDD</TableHead>
                          <TableHead className="h-7 text-[10px] text-right">Trades</TableHead>
                          <TableHead className="h-7 text-[10px]">Verdict</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {optResult.trials.map((t, i) => (
                          <TrialRow key={i} trial={t} best={i === 0} />
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </AdvancedTabShell>
            </TabsContent>

            {/* ── Walk-Forward tab ─────────────────────────────────────── */}
            <TabsContent value="walk_forward">
              <AdvancedTabShell
                loading={wfLoading}
                error={wfError}
                onRun={() => runAnalysis("walk_forward")}
                hasResult={!!wfResult}
                durationMs={wfResult?.durationMs}
              >
                {wfResult?.aggregate && (
                  <div className="grid grid-cols-3 gap-2 mb-2">
                    <Metric
                      label="Avg test Sharpe"
                      value={wfResult.aggregate.avgTestSharpe.toFixed(2)}
                      good={wfResult.aggregate.avgTestSharpe >= 0.5}
                      bad={wfResult.aggregate.avgTestSharpe < 0}
                    />
                    <Metric
                      label="Stability (σ)"
                      value={wfResult.aggregate.sharpeStability.toFixed(2)}
                      bad={wfResult.aggregate.sharpeStability > 1}
                    />
                    <Metric
                      label="Profitable folds"
                      value={`${(wfResult.aggregate.pctProfitableFolds * 100).toFixed(0)}%`}
                      good={wfResult.aggregate.pctProfitableFolds >= 0.5}
                      bad={wfResult.aggregate.pctProfitableFolds < 0.3}
                    />
                  </div>
                )}
                {wfResult && wfResult.folds.length > 0 && (
                  <div className="border border-border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="h-7 text-[10px]">Fold</TableHead>
                          <TableHead className="h-7 text-[10px] text-right">Train Sharpe</TableHead>
                          <TableHead className="h-7 text-[10px] text-right">Test Sharpe</TableHead>
                          <TableHead className="h-7 text-[10px] text-right">Train Return</TableHead>
                          <TableHead className="h-7 text-[10px] text-right">Test Return</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {wfResult.folds.map((f) => (
                          <TableRow key={f.fold}>
                            <TableCell className="text-[11px] py-1.5 font-tabular">{f.fold}</TableCell>
                            <TableCell className="text-[11px] py-1.5 text-right font-tabular">{f.trainSharpe.toFixed(2)}</TableCell>
                            <TableCell className={cn("text-[11px] py-1.5 text-right font-tabular", f.testSharpe >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400")}>
                              {f.testSharpe.toFixed(2)}
                            </TableCell>
                            <TableCell className="text-[11px] py-1.5 text-right font-tabular">{(f.trainReturn * 100).toFixed(2)}%</TableCell>
                            <TableCell className={cn("text-[11px] py-1.5 text-right font-tabular", f.testReturn >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400")}>
                              {(f.testReturn * 100).toFixed(2)}%
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </AdvancedTabShell>
            </TabsContent>

            {/* ── Monte Carlo tab ──────────────────────────────────────── */}
            <TabsContent value="monte_carlo">
              <AdvancedTabShell
                loading={mcLoading}
                error={mcError}
                onRun={() => runAnalysis("monte_carlo")}
                hasResult={!!mcResult}
                durationMs={mcResult?.durationMs}
              >
                {mcResult?.percentiles && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-2">
                    <Metric label="P5 equity" value={fmtMoney(mcResult.percentiles.p5)} bad={mcResult.percentiles.p5 < 0} />
                    <Metric label="P50 (median)" value={fmtMoney(mcResult.percentiles.p50)} />
                    <Metric label="P95 equity" value={fmtMoney(mcResult.percentiles.p95)} good={mcResult.percentiles.p95 > 0} />
                    <Metric
                      label="Prob. of ruin"
                      value={`${((mcResult.probabilityOfRuin ?? 0) * 100).toFixed(1)}%`}
                      bad={(mcResult.probabilityOfRuin ?? 0) > 0.2}
                      good={(mcResult.probabilityOfRuin ?? 0) === 0}
                    />
                  </div>
                )}
                {mcResult?.histogram && mcResult.histogram.length > 0 && (
                  <div className="border border-border p-2">
                    <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1">
                      Final equity distribution · {mcResult.numSimulations.toLocaleString()} sims
                    </p>
                    <MonteCarloHistogram histogram={mcResult.histogram} />
                  </div>
                )}
              </AdvancedTabShell>
            </TabsContent>
          </Tabs>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

// Wrapper that renders the Run button + loading spinner + error banner +
// duration footer. Children are the tab-specific result views.
function AdvancedTabShell({
  loading,
  error,
  onRun,
  hasResult,
  durationMs,
  children,
}: {
  loading: boolean;
  error: string | null;
  onRun: () => void;
  hasResult: boolean;
  durationMs?: number;
  children?: React.ReactNode;
}) {
  return (
    <div className="mt-2 space-y-2">
      <div className="flex items-center justify-between">
        <p className="text-[10px] text-muted-foreground">
          {hasResult && durationMs != null
            ? `Last run: ${durationMs}ms`
            : "Not yet run."}
        </p>
        <button
          type="button"
          onClick={onRun}
          disabled={loading}
          className={cn(
            "inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] border transition-colors",
            loading
              ? "border-border text-muted-foreground cursor-wait"
              : "border-foreground bg-foreground text-background hover:opacity-90"
          )}
        >
          {loading ? (
            <>
              <Loader2 size={12} className="animate-spin" />
              Running…
            </>
          ) : (
            <>
              <FlaskConical size={12} />
              {hasResult ? "Re-run" : "Run analysis"}
            </>
          )}
        </button>
      </div>
      {error && (
        <div className="flex items-start gap-2 text-xs text-rose-600 dark:text-rose-400">
          <AlertCircle size={14} className="mt-0.5 shrink-0" />
          <span className="break-words">{error}</span>
        </div>
      )}
      {hasResult && children}
    </div>
  );
}

function TrialRow({
  trial,
  best,
}: {
  trial: OptimizationTrialView;
  best?: boolean;
}) {
  const paramStr = Object.entries(trial.params)
    .map(([k, v]) => `${k}:${v}`)
    .join(", ");
  return (
    <TableRow className={best ? "bg-emerald-500/5" : undefined}>
      <TableCell className="text-[10px] py-1.5 font-tabular max-w-[260px] truncate" title={paramStr}>
        {paramStr}
      </TableCell>
      <TableCell className={cn("text-[11px] py-1.5 text-right font-tabular", trial.sharpe >= 0.5 ? "text-emerald-600 dark:text-emerald-400" : trial.sharpe < 0 ? "text-rose-600 dark:text-rose-400" : "")}>
        {trial.sharpe.toFixed(2)}
      </TableCell>
      <TableCell className={cn("text-[11px] py-1.5 text-right font-tabular", trial.totalReturn >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400")}>
        {(trial.totalReturn * 100).toFixed(2)}%
      </TableCell>
      <TableCell className="text-[11px] py-1.5 text-right font-tabular">
        {(trial.maxDrawdown * 100).toFixed(1)}%
      </TableCell>
      <TableCell className="text-[11px] py-1.5 text-right font-tabular">{trial.totalTrades}</TableCell>
      <TableCell className="text-[10px] py-1.5">
        <span
          className={cn(
            "px-1.5 py-0.5 border uppercase tracking-wider",
            trial.verdict === "passed"
              ? "border-emerald-500/40 text-emerald-600 dark:text-emerald-400"
              : "border-rose-500/40 text-rose-600 dark:text-rose-400"
          )}
        >
          {trial.verdict}
        </span>
      </TableCell>
    </TableRow>
  );
}

// Simple 10-bar SVG histogram of Monte Carlo final-equity buckets.
function MonteCarloHistogram({ histogram }: { histogram: number[] }) {
  const max = Math.max(...histogram, 1);
  const barW = 28;
  const gap = 4;
  const height = 60;
  const width = histogram.length * (barW + gap);
  return (
    <svg width={width} height={height + 16} className="block max-w-full">
      {histogram.map((count, i) => {
        const h = (count / max) * height;
        const x = i * (barW + gap);
        const y = height - h;
        return (
          <g key={i}>
            <rect
              x={x}
              y={y}
              width={barW}
              height={h}
              className="fill-foreground/70"
            />
            <text
              x={x + barW / 2}
              y={height + 12}
              textAnchor="middle"
              className="fill-muted-foreground text-[9px] font-tabular"
            >
              {i + 1}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

// ── Backtest progress timeline (renders the realtime backtest:* events as a
// small horizontal stage strip). Each stage = one row with an icon, label,
// and the message from the server. Stages the server has reported as
// complete show a checkmark; the latest one shows a spinner; future ones
// are dimmed.

const BACKTEST_STAGE_ORDER = [
  "start",
  "translating",
  "fetching-bars",
  "running",
  "complete",
] as const;
type BacktestStageKey = (typeof BACKTEST_STAGE_ORDER)[number];

const BACKTEST_STAGE_LABEL: Record<BacktestStageKey, string> = {
  start: "Started",
  translating: "Translating",
  "fetching-bars": "Loading bars",
  running: "Running engine",
  complete: "Done",
};

function BacktestProgressTimeline({ events }: { events: RealtimeEvent[] }) {
  // Build a map of stage → latest event for that stage.
  const stageToEvent = new Map<BacktestStageKey, RealtimeEvent>();
  for (const ev of events) {
    // Event names are `backtest:<stage>` — strip the prefix.
    const stageKey = ev.event.replace(/^backtest:/, "") as BacktestStageKey;
    if (BACKTEST_STAGE_ORDER.includes(stageKey)) {
      stageToEvent.set(stageKey, ev);
    }
  }
  // The "current" stage is the latest one the server reported. Anything
  // before it is "done"; anything after is "pending".
  const completedStages = new Set<BacktestStageKey>();
  let lastStageIdx = -1;
  for (let i = 0; i < BACKTEST_STAGE_ORDER.length; i++) {
    if (stageToEvent.has(BACKTEST_STAGE_ORDER[i])) {
      completedStages.add(BACKTEST_STAGE_ORDER[i]);
      lastStageIdx = i;
    }
  }
  const isComplete = stageToEvent.has("complete");
  const hasError = events.some((ev) => ev.event === "backtest:error");

  return (
    <div className="mb-2 border border-border bg-background/60 p-2 space-y-1">
      {BACKTEST_STAGE_ORDER.map((stage, i) => {
        const ev = stageToEvent.get(stage);
        const isDone = completedStages.has(stage) && i < lastStageIdx;
        const isCurrent = i === lastStageIdx && !isComplete && !hasError;
        const isPending = i > lastStageIdx;
        const msg = (ev?.data as { message?: string } | null)?.message;
        return (
          <div
            key={stage}
            className={cn(
              "flex items-start gap-2 text-[11px] py-0.5",
              isPending && "opacity-40"
            )}
          >
            <span className="shrink-0 mt-0.5">
              {isDone ? (
                <CheckCircle2 size={12} className="text-emerald-500" />
              ) : isCurrent ? (
                <Loader2 size={12} className="animate-spin text-foreground" />
              ) : isComplete && completedStages.has(stage) ? (
                <CheckCircle2 size={12} className="text-emerald-500" />
              ) : hasError && stage === "complete" ? (
                <AlertCircle size={12} className="text-rose-500" />
              ) : (
                <span className="block w-3 h-3 border border-border" />
              )}
            </span>
            <div className="flex-1 min-w-0">
              <span
                className={cn(
                  "font-medium",
                  isCurrent && "text-foreground",
                  isDone && "text-muted-foreground",
                  isPending && "text-muted-foreground"
                )}
              >
                {BACKTEST_STAGE_LABEL[stage]}
              </span>
              {msg && (
                <span className="block text-[10px] text-muted-foreground break-words">
                  {msg}
                </span>
              )}
            </div>
          </div>
        );
      })}
      {hasError && (
        <p className="text-[10px] text-rose-600 dark:text-rose-400 pt-1">
          Pipeline error — see error card below.
        </p>
      )}
    </div>
  );
}

// ─── Backtest Tweak & Re-run panel ──────────────────────────────────────────
//
// Collapsible section below the backtest result that lets the user tweak the
// translated config (symbol, timeframe, dates, position size, initial
// capital, per-param strategy inputs) and the verdict thresholds, then
// re-run the engine with those overrides applied. The strategy's `paramDefs`
// (from /api/strategies) drive the per-param inputs so each strategy gets
// the right fields with the right min/max/step.
//
// The "Apply & Re-run" button POSTs `{ overrides, verdictOverrides }` to
// the same backtest endpoint. On success, the parent BacktestPanel patches
// `run` in place (existing onBacktestRan callback chain handles
// in-place re-render). The "Reset to defaults" button clears all overrides
// (re-seeds from the current run's config + the per-strategy verdict rule).

const TIMEFRAME_OPTIONS = ["1m", "5m", "15m", "30m", "1h", "4h", "1d", "1w"] as const;

/**
 * Per-strategy verdict rule registry — mirrors the server-side
 * `VERDICT_RULES_BY_CATEGORY` so the Tweak panel can seed the verdict
 * override inputs with the correct defaults per category. The `default`
 * rule is used when the strategy's category isn't in the registry.
 */
const VERDICT_RULES_BY_CATEGORY: Record<string, VerdictRule> = {
  "Mean Reversion": { minTrades: 15, minSharpe: 0.8, minTotalReturn: 0, maxDrawdown: 0.20 },
  "Trend Following": { minTrades: 8, minSharpe: 0.6, minTotalReturn: 0.05, maxDrawdown: 0.35 },
  "Momentum": { minTrades: 10, minSharpe: 0.7, minTotalReturn: 0.03, maxDrawdown: 0.30 },
  "Volatility": { minTrades: 12, minSharpe: 0.5, minTotalReturn: 0, maxDrawdown: 0.25 },
  "Pairs": { minTrades: 12, minSharpe: 1.0, minTotalReturn: 0, maxDrawdown: 0.15 },
  "Hybrid": { minTrades: 10, minSharpe: 0.6, minTotalReturn: 0.02, maxDrawdown: 0.30 },
  default: { minTrades: 10, minSharpe: 0.5, minTotalReturn: 0, maxDrawdown: 0.5 },
};

// IMPROVE-2 (Task 2): exported as `BacktestTweakPanel` so
// ideas/IdeaFineTunePanel.tsx can re-export it under the `IdeaFineTunePanel`
// alias. The internal implementation is unchanged.
export function BacktestTweakPanel({
  run,
  strategyDef,
  loading,
  onApply,
}: {
  run: BacktestRun;
  strategyDef: StrategyDefLite | null;
  loading: boolean;
  onApply: (
    overrides: Record<string, unknown>,
    verdictOverrides: Partial<VerdictRule>
  ) => void;
}) {
  // Collapsed by default — the panel only expands when the user wants to
  // tweak. The verdict overrides sub-section is also collapsed by default
  // (most users won't touch thresholds).
  const [open, setOpen] = useState(false);
  const [verdictOpen, setVerdictOpen] = useState(false);

  // ── Resolve the per-strategy verdict rule (the defaults for the verdict
  //    override inputs). Prefer the rule actually used on the current run
  //    (it survives re-hydration from DB); fall back to deriving it from
  //    the strategy's category. The `default` rule is the catch-all.
  const baseRule: VerdictRule = useMemo(() => {
    if (run.verdictRule) return { ...run.verdictRule };
    if (strategyDef?.category) {
      const cat = strategyDef.category;
      const fromReg = VERDICT_RULES_BY_CATEGORY[cat] ?? VERDICT_RULES_BY_CATEGORY.default;
      return { ...fromReg };
    }
    return { ...VERDICT_RULES_BY_CATEGORY.default };
  }, [run.verdictRule, strategyDef]);

  // ── Editable input state — seeded from the current run's config + the
  //    per-strategy verdict rule. Re-seeded whenever the run id changes
  //    (so after an Apply & Re-run the inputs reflect the new run's
  //    config, not the pre-tweak one).
  const runId = run.persistedId ?? run.runAt;
  const [symbol, setSymbol] = useState(String(run.config.symbol ?? ""));
  const [timeframe, setTimeframe] = useState(String(run.config.timeframe ?? "1d"));
  const [startDate, setStartDate] = useState(String(run.config.startDate ?? ""));
  const [endDate, setEndDate] = useState(String(run.config.endDate ?? ""));
  const [positionSizePct, setPositionSizePct] = useState(
    String(run.config.positionSizePct ?? "")
  );
  const [initialCapital, setInitialCapital] = useState(
    String(run.config.initialCapital ?? "")
  );
  const [strategyParams, setStrategyParams] = useState<Record<string, string>>(
    () => {
      const params = (run.config.strategyParams ?? {}) as Record<string, number>;
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(params)) {
        out[k] = String(v);
      }
      return out;
    }
  );
  const [verdictOverrides, setVerdictOverrides] = useState<Record<keyof VerdictRule, string>>({
    minTrades: String(baseRule.minTrades),
    minSharpe: String(baseRule.minSharpe),
    minTotalReturn: String(baseRule.minTotalReturn),
    maxDrawdown: String(baseRule.maxDrawdown),
  });

  // Re-seed inputs when the run changes (Apply & Re-run produces a new run).
  // We intentionally only re-seed when the run id changes — within a single
  // run, the user's edits should persist even if the parent re-renders.
  useEffect(() => {
    setSymbol(String(run.config.symbol ?? ""));
    setTimeframe(String(run.config.timeframe ?? "1d"));
    setStartDate(String(run.config.startDate ?? ""));
    setEndDate(String(run.config.endDate ?? ""));
    setPositionSizePct(String(run.config.positionSizePct ?? ""));
    setInitialCapital(String(run.config.initialCapital ?? ""));
    const params = (run.config.strategyParams ?? {}) as Record<string, number>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(params)) {
      out[k] = String(v);
    }
    setStrategyParams(out);
    // For verdict overrides, re-seed from the new run's verdict rule (or
    // the per-strategy default). If the user previously set custom values,
    // they get overwritten — that's the desired behaviour: the new run
    // reflects whatever was applied, and tweaking again starts from there.
    const seed = run.verdictRule ?? baseRule;
    setVerdictOverrides({
      minTrades: String(seed.minTrades),
      minSharpe: String(seed.minSharpe),
      minTotalReturn: String(seed.minTotalReturn),
      maxDrawdown: String(seed.maxDrawdown),
    });
  }, [runId, baseRule, run.config, run.verdictRule]);

  /**
   * Build the overrides + verdictOverrides payload from the current input
   * state. Only includes fields the user actually changed (so unchanged
   * fields don't get re-stamped, preserving translator-derived values).
   */
  function buildPayload(): {
    overrides: Record<string, unknown>;
    verdictOverrides: Partial<VerdictRule>;
  } {
    const overrides: Record<string, unknown> = {};
    if (symbol && symbol !== String(run.config.symbol ?? ""))
      overrides.symbol = symbol;
    if (timeframe && timeframe !== String(run.config.timeframe ?? ""))
      overrides.timeframe = timeframe;
    if (startDate && startDate !== String(run.config.startDate ?? ""))
      overrides.startDate = startDate;
    if (endDate && endDate !== String(run.config.endDate ?? ""))
      overrides.endDate = endDate;
    if (positionSizePct && positionSizePct !== String(run.config.positionSizePct ?? ""))
      overrides.positionSizePct = Number(positionSizePct);
    if (initialCapital && initialCapital !== String(run.config.initialCapital ?? ""))
      overrides.initialCapital = Number(initialCapital);

    // Strategy params: only include keys whose value changed OR that
    // aren't in the original config (new keys the user added).
    const origParams = (run.config.strategyParams ?? {}) as Record<string, number>;
    const newParams: Record<string, number> = {};
    for (const [k, v] of Object.entries(strategyParams)) {
      const num = Number(v);
      if (!isFinite(num)) continue;
      if (origParams[k] !== num) newParams[k] = num;
    }
    if (Object.keys(newParams).length > 0) {
      // Merge — the API deep-merges strategyParams with the translator's
      // resolved params (per-param override, not full-replace).
      overrides.strategyParams = { ...origParams, ...newParams };
    }

    // Verdict overrides: only include fields that differ from the
    // per-strategy base rule (so unchanged fields don't trigger the
    // "custom" UI cue).
    const vOverrides: Partial<VerdictRule> = {};
    const numMinTrades = Number(verdictOverrides.minTrades);
    const numMinSharpe = Number(verdictOverrides.minSharpe);
    const numMinTotalReturn = Number(verdictOverrides.minTotalReturn);
    const numMaxDrawdown = Number(verdictOverrides.maxDrawdown);
    if (isFinite(numMinTrades) && numMinTrades !== baseRule.minTrades)
      vOverrides.minTrades = numMinTrades;
    if (isFinite(numMinSharpe) && numMinSharpe !== baseRule.minSharpe)
      vOverrides.minSharpe = numMinSharpe;
    if (isFinite(numMinTotalReturn) && numMinTotalReturn !== baseRule.minTotalReturn)
      vOverrides.minTotalReturn = numMinTotalReturn;
    if (isFinite(numMaxDrawdown) && numMaxDrawdown !== baseRule.maxDrawdown)
      vOverrides.maxDrawdown = numMaxDrawdown;

    return { overrides, verdictOverrides: vOverrides };
  }

  function handleApply() {
    const { overrides, verdictOverrides } = buildPayload();
    onApply(overrides, verdictOverrides);
  }

  function handleReset() {
    // Reset all inputs to the current run's config + per-strategy rule.
    setSymbol(String(run.config.symbol ?? ""));
    setTimeframe(String(run.config.timeframe ?? "1d"));
    setStartDate(String(run.config.startDate ?? ""));
    setEndDate(String(run.config.endDate ?? ""));
    setPositionSizePct(String(run.config.positionSizePct ?? ""));
    setInitialCapital(String(run.config.initialCapital ?? ""));
    const params = (run.config.strategyParams ?? {}) as Record<string, number>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(params)) {
      out[k] = String(v);
    }
    setStrategyParams(out);
    setVerdictOverrides({
      minTrades: String(baseRule.minTrades),
      minSharpe: String(baseRule.minSharpe),
      minTotalReturn: String(baseRule.minTotalReturn),
      maxDrawdown: String(baseRule.maxDrawdown),
    });
  }

  // ── Derived state: are there any pending changes? ─────────────────────
  // Used to enable/disable the Apply button and show a "dirty" badge.
  // Computed inline on every render — cheap (no fetches, just diffing the
  // current input state against the original run's config + base rule).
  // Not memoized because the React Compiler's inferred-deps check would
  // require buildPayload in the deps, and that closure changes every render
  // anyway (so memoization buys nothing).
  const pendingPayload = buildPayload();
  const hasChanges =
    Object.keys(pendingPayload.overrides).length > 0 ||
    Object.keys(pendingPayload.verdictOverrides).length > 0;

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="mt-3 border border-border">
      <CollapsibleTrigger asChild>
        <button
          type="button"
          className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px] border-b border-border bg-muted/30 hover:bg-muted/60 transition-colors"
        >
          <span className="flex items-center gap-1.5 text-muted-foreground uppercase tracking-widest">
            <SlidersHorizontal size={12} />
            Tweak &amp; Re-run
          </span>
          <span className="flex items-center gap-2">
            {hasChanges && (
              <span className="text-[10px] text-amber-600 dark:text-amber-400 normal-case tracking-normal">
                unsaved changes
              </span>
            )}
            <ChevronDown
              size={14}
              className={cn(
                "text-muted-foreground transition-transform",
                open && "rotate-180"
              )}
            />
          </span>
        </button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="p-3 space-y-3">
          {/* ── Config inputs ──────────────────────────────────────────── */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            <TweakField label="Symbol">
              <Input
                value={symbol}
                onChange={(e) => setSymbol(e.target.value)}
                placeholder="AAPL"
                className="h-7 text-[11px]"
              />
            </TweakField>
            <TweakField label="Timeframe">
              <Select value={timeframe} onValueChange={setTimeframe}>
                <SelectTrigger className="h-7 text-[11px] w-full">
                  <SelectValue placeholder="1d" />
                </SelectTrigger>
                <SelectContent>
                  {TIMEFRAME_OPTIONS.map((tf) => (
                    <SelectItem key={tf} value={tf}>
                      {tf}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </TweakField>
            <TweakField label="Position size %">
              <Input
                type="number"
                value={positionSizePct}
                onChange={(e) => setPositionSizePct(e.target.value)}
                placeholder="10"
                className="h-7 text-[11px]"
              />
            </TweakField>
            <TweakField label="Start date">
              <Input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="h-7 text-[11px]"
              />
            </TweakField>
            <TweakField label="End date">
              <Input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="h-7 text-[11px]"
              />
            </TweakField>
            <TweakField label="Initial capital">
              <Input
                type="number"
                value={initialCapital}
                onChange={(e) => setInitialCapital(e.target.value)}
                placeholder="10000"
                className="h-7 text-[11px]"
              />
            </TweakField>
          </div>

          {/* ── Strategy params (from registry paramDefs) ──────────────── */}
          {strategyDef && strategyDef.paramDefs.length > 0 && (
            <div className="border border-border p-2">
              <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1.5">
                Strategy params · {strategyDef.name}
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {strategyDef.paramDefs.map((pd) => (
                  <TweakField
                    key={pd.name}
                    label={pd.label}
                    hint={`${pd.min}–${pd.max} · step ${pd.step} · default ${pd.defaultValue}`}
                  >
                    <Input
                      type="number"
                      value={strategyParams[pd.name] ?? ""}
                      onChange={(e) =>
                        setStrategyParams((prev) => ({
                          ...prev,
                          [pd.name]: e.target.value,
                        }))
                      }
                      placeholder={String(pd.defaultValue)}
                      step={pd.step}
                      min={pd.min}
                      max={pd.max}
                      className="h-7 text-[11px]"
                    />
                  </TweakField>
                ))}
              </div>
            </div>
          )}

          {/* ── Verdict threshold overrides (collapsible sub-section) ──── */}
          <Collapsible open={verdictOpen} onOpenChange={setVerdictOpen}>
            <CollapsibleTrigger asChild>
              <button
                type="button"
                className="flex items-center gap-1.5 text-[10px] uppercase tracking-widest text-muted-foreground hover:text-foreground transition-colors"
              >
                <ChevronRight
                  size={11}
                  className={cn("transition-transform", verdictOpen && "rotate-90")}
                />
                Verdict threshold overrides
                <span className="text-muted-foreground/60 normal-case tracking-normal">
                  (category: {strategyDef?.category ?? "default"})
                </span>
              </button>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-2">
                <TweakField label="Min trades" hint={`default ${baseRule.minTrades}`}>
                  <Input
                    type="number"
                    value={verdictOverrides.minTrades}
                    onChange={(e) =>
                      setVerdictOverrides((prev) => ({
                        ...prev,
                        minTrades: e.target.value,
                      }))
                    }
                    className="h-7 text-[11px]"
                  />
                </TweakField>
                <TweakField label="Min Sharpe" hint={`default ${baseRule.minSharpe}`}>
                  <Input
                    type="number"
                    step={0.1}
                    value={verdictOverrides.minSharpe}
                    onChange={(e) =>
                      setVerdictOverrides((prev) => ({
                        ...prev,
                        minSharpe: e.target.value,
                      }))
                    }
                    className="h-7 text-[11px]"
                  />
                </TweakField>
                <TweakField label="Min total return %" hint={`default ${baseRule.minTotalReturn}`}>
                  <Input
                    type="number"
                    step={0.01}
                    value={verdictOverrides.minTotalReturn}
                    onChange={(e) =>
                      setVerdictOverrides((prev) => ({
                        ...prev,
                        minTotalReturn: e.target.value,
                      }))
                    }
                    className="h-7 text-[11px]"
                  />
                </TweakField>
                <TweakField label="Max drawdown (frac)" hint={`default ${baseRule.maxDrawdown}`}>
                  <Input
                    type="number"
                    step={0.05}
                    value={verdictOverrides.maxDrawdown}
                    onChange={(e) =>
                      setVerdictOverrides((prev) => ({
                        ...prev,
                        maxDrawdown: e.target.value,
                      }))
                    }
                    className="h-7 text-[11px]"
                  />
                </TweakField>
              </div>
            </CollapsibleContent>
          </Collapsible>

          {/* ── Actions ────────────────────────────────────────────────── */}
          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={handleReset}
              disabled={loading || !hasChanges}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] border border-border text-muted-foreground hover:border-foreground hover:text-foreground transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <RotateCcw size={12} />
              Reset to defaults
            </button>
            <button
              type="button"
              onClick={handleApply}
              disabled={loading || !hasChanges}
              className={cn(
                "inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] border transition-colors disabled:opacity-50 disabled:cursor-not-allowed",
                hasChanges
                  ? "border-foreground bg-foreground text-background hover:opacity-90"
                  : "border-border text-muted-foreground"
              )}
            >
              {loading ? (
                <>
                  <Loader2 size={12} className="animate-spin" />
                  Running…
                </>
              ) : (
                <>
                  <FlaskConical size={12} />
                  Apply &amp; Re-run
                </>
              )}
            </button>
          </div>

          {!hasChanges && (
            <p className="text-[10px] text-muted-foreground text-right">
              Edit any field above to enable Apply.
            </p>
          )}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** Small labelled wrapper for tweak inputs — keeps the grid aligned. */
function TweakField({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1">
      <Label className="text-[10px] uppercase tracking-widest text-muted-foreground">
        {label}
      </Label>
      {children}
      {hint && (
        <p className="text-[9px] text-muted-foreground/70 font-tabular">{hint}</p>
      )}
    </div>
  );
}

// ─── Portfolio Backtest Panel ───────────────────────────────────────────────
//
// Multi-symbol portfolio backtest panel — runs the SAME translated strategy
// across 1-5 symbols (auto-picked by asset class, editable) and aggregates
// the per-symbol results into a portfolio. Mirrors the BacktestPanel pattern
// but for portfolios.
//
// Flow:
//   • On mount: GET /api/quant-mind/ideas/[id]/portfolio-backtest to load
//     the auto-picked symbols (with labels + rationale) + the latest
//     persisted portfolio run (if any).
//   • Editable symbol list: remove a symbol (X), add a custom symbol
//     (text input + Add). Capped at 5.
//   • Weights selector: "Equal weight" (default) or "Custom" (per-symbol
//     weight % input with live re-normalisation).
//   • "Run portfolio backtest" button — POSTs the symbol list + weights.
//   • Result display: 6 aggregate metric cards, per-symbol breakdown
//     table, portfolio equity curve SVG (600×200), and overlaid per-symbol
//     equity curves (small chart with legend).

interface PickedSymbolEntry {
  symbol: string;
  label: string;
  rationale: string;
}

interface PortfolioSymbolResult {
  symbol: string;
  weight: number;
  ok: boolean;
  error?: string;
  matchedStrategy: string;
  matchConfidence: number;
  metrics: {
    totalReturn: number;
    sharpeRatio: number;
    maxDrawdown: number;
    winRate: number;
    totalTrades: number;
    profitFactor: number;
  } | null;
  equityCurve: { t: number; equity: number }[];
  finalEquity: number;
  totalTrades: number;
  verdict: "passed" | "failed" | "error";
  verdictReason: string;
  dataSource: string;
  engineMs: number;
}

interface PortfolioAggregate {
  totalReturn: number;
  sharpe: number;
  maxDrawdown: number;
  winRate: number;
  totalTrades: number;
  finalEquity: number;
  initialEquity: number;
}

interface PortfolioRun {
  ideaId: string;
  ideaTitle: string;
  symbols: PortfolioSymbolResult[];
  portfolio: PortfolioAggregate;
  equityCurve: { t: number; equity: number }[];
  weights: Record<string, number>;
  durationMs: number;
  ok: boolean;
  error?: string;
  runAt: string;
  persistedId?: string;
}

function PortfolioBacktestPanel({ ideaId }: { ideaId: string }) {
  // ── State ────────────────────────────────────────────────────────────
  const [loading, setLoading] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Auto-picked symbols (loaded once on mount) — used to seed the
  // editable symbol list when the user hasn't customised it yet.
  const [picked, setPicked] = useState<PickedSymbolEntry[]>([]);
  // Editable symbol list (the symbols that will be POSTed).
  const [symbols, setSymbols] = useState<string[]>([]);
  // New-symbol text input.
  const [newSymbol, setNewSymbol] = useState("");

  // Weighting scheme + custom weights.
  const [weightScheme, setWeightScheme] = useState<"equal" | "custom">("equal");
  // Per-symbol weight percentages (user-entered, may not sum to 100).
  const [customWeightsPct, setCustomWeightsPct] = useState<Record<string, string>>({});

  // Latest portfolio run result (from GET on mount, replaced by POST result).
  const [run, setRun] = useState<PortfolioRun | null>(null);

  // ── On mount: load picked symbols + latest run ─────────────────────
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setInitialLoading(true);
      setError(null);
      try {
        const res = await fetch(
          `/api/quant-mind/ideas/${encodeURIComponent(ideaId)}/portfolio-backtest`,
          { cache: "no-store" }
        );
        if (!res.ok) {
          const errBody = await res.json().catch(() => ({}));
          throw new Error(errBody?.error || `API ${res.status}`);
        }
        const data = (await res.json()) as {
          picked?: PickedSymbolEntry[];
          latest?: PortfolioRun | null;
        };
        if (cancelled) return;
        if (Array.isArray(data.picked)) {
          setPicked(data.picked);
          // Seed the editable symbol list with the picked symbols (only
          // on the very first load — don't clobber the user's edits if
          // they re-trigger this effect later).
          if (symbols.length === 0) {
            setSymbols(data.picked.map((p) => p.symbol));
          }
        }
        if (data.latest) {
          setRun(data.latest);
          // If the latest run used custom weights, switch the scheme to
          // "custom" + seed the weight inputs.
          if (data.latest.weights && Object.keys(data.latest.weights).length > 0) {
            const isCustom = !Object.values(data.latest.weights).every(
              (w) => Math.abs(w - 1 / data.latest!.symbols.length) < 0.001
            );
            if (isCustom) {
              setWeightScheme("custom");
              const wts: Record<string, string> = {};
              for (const [sym, w] of Object.entries(data.latest.weights)) {
                wts[sym] = (w * 100).toFixed(1);
              }
              setCustomWeightsPct(wts);
            }
          }
        }
      } catch (e: unknown) {
        if (!cancelled) setError((e instanceof Error ? e.message : String(e)) || "Failed to load portfolio data");
      } finally {
        if (!cancelled) setInitialLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [ideaId]);

  // ── Derived: resolved weights (always normalised to sum to 1) ────────
  // For "equal" → 1/N each. For "custom" → parse the user-entered
  // percentages, drop zero/invalid entries, normalise to sum to 1.
  const resolvedWeights: Record<string, number> = useMemo(() => {
    if (symbols.length === 0) return {};
    if (weightScheme === "equal") {
      const w = 1 / symbols.length;
      const out: Record<string, number> = {};
      for (const s of symbols) out[s] = w;
      return out;
    }
    // Custom — parse percentages.
    const parsed: Record<string, number> = {};
    let sum = 0;
    for (const s of symbols) {
      const v = Number(customWeightsPct[s] ?? "0");
      const n = isFinite(v) && v > 0 ? v : 0;
      parsed[s] = n;
      sum += n;
    }
    if (sum === 0) {
      // All-zero custom weights → fall back to equal weight.
      const w = 1 / symbols.length;
      const out: Record<string, number> = {};
      for (const s of symbols) out[s] = w;
      return out;
    }
    const out: Record<string, number> = {};
    for (const s of symbols) {
      out[s] = parsed[s] / sum;
    }
    return out;
  }, [symbols, weightScheme, customWeightsPct]);

  // Live sum of the user-entered percentages (for the "X% / 100%" hint).
  const customSumPct = useMemo(() => {
    let sum = 0;
    for (const s of symbols) {
      const v = Number(customWeightsPct[s] ?? "0");
      if (isFinite(v)) sum += v;
    }
    return sum;
  }, [symbols, customWeightsPct]);

  // ── Symbol list mutations ───────────────────────────────────────────
  function removeSymbol(sym: string) {
    setSymbols((prev) => prev.filter((s) => s !== sym));
    setCustomWeightsPct((prev) => {
      const next = { ...prev };
      delete next[sym];
      return next;
    });
  }

  function addSymbol() {
    const sym = newSymbol.trim().toUpperCase();
    if (!sym) return;
    if (symbols.includes(sym)) {
      setNewSymbol("");
      return;
    }
    if (symbols.length >= 5) {
      setError("Maximum 5 symbols — remove one before adding another.");
      return;
    }
    setSymbols((prev) => [...prev, sym]);
    setCustomWeightsPct((prev) => ({ ...prev, [sym]: "" }));
    setNewSymbol("");
    setError(null);
  }

  // ── Run portfolio backtest ──────────────────────────────────────────
  async function runPortfolio() {
    setLoading(true);
    setError(null);
    try {
      const body: Record<string, unknown> = {
        symbols,
        weights: weightScheme,
      };
      if (weightScheme === "custom") {
        // Send the raw percentages as fractions — the server normalises.
        const wts: Record<string, number> = {};
        for (const s of symbols) {
          const v = Number(customWeightsPct[s] ?? "0");
          if (isFinite(v) && v > 0) wts[s] = v / 100;
        }
        body.customWeights = wts;
      }
      const res = await fetch(
        `/api/quant-mind/ideas/${encodeURIComponent(ideaId)}/portfolio-backtest`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      );
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody?.error || `API ${res.status}`);
      }
      const data = (await res.json()) as PortfolioRun;
      setRun(data);
    } catch (e: unknown) {
      setError((e instanceof Error ? e.message : String(e)) || "Portfolio backtest failed");
    } finally {
      setLoading(false);
    }
  }

  // ── Render ──────────────────────────────────────────────────────────
  return (
    <div className="mt-3 border border-border bg-muted/30 p-3">
      {/* Header */}
      <div className="flex items-center justify-between mb-2">
        <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
          Portfolio backtest · multi-symbol
        </p>
        <span className="text-[10px] text-muted-foreground font-tabular">
          {symbols.length} symbol{symbols.length === 1 ? "" : "s"} ·{" "}
          {weightScheme === "equal" ? "equal weight" : "custom weight"}
        </span>
      </div>

      {initialLoading && (
        <div className="flex items-center gap-2 text-[11px] text-muted-foreground py-2">
          <Loader2 size={12} className="animate-spin" />
          Loading auto-picked symbols…
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2 text-xs text-rose-600 dark:text-rose-400 mb-2">
          <AlertCircle size={14} className="mt-0.5 shrink-0" />
          <span className="break-words">{error}</span>
        </div>
      )}

      {/* ── Auto-picked symbols with labels + rationale ───────────── */}
      {picked.length > 0 && (
        <div className="mb-2 border border-border bg-background/60 p-2">
          <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1.5">
            Auto-picked symbols
          </p>
          <div className="space-y-1 max-h-40 overflow-y-auto">
            {picked.map((p) => (
              <div key={p.symbol} className="text-[11px] flex gap-2">
                <span className="font-serif text-foreground font-medium shrink-0">
                  {p.symbol}
                </span>
                <span className="text-muted-foreground shrink-0">—</span>
                <span className="text-muted-foreground">{p.label}</span>
                <span className="text-muted-foreground/70 ml-auto truncate">
                  {p.rationale}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── Editable symbol list ──────────────────────────────────── */}
      <div className="mb-2">
        <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1.5">
          Symbols to backtest (max 5)
        </p>
        <div className="flex flex-wrap items-center gap-1.5">
          {symbols.map((sym) => (
            <span
              key={sym}
              className="inline-flex items-center gap-1 border border-border bg-background px-1.5 py-0.5 text-[11px] font-serif"
            >
              {sym}
              <button
                type="button"
                onClick={() => removeSymbol(sym)}
                className="text-muted-foreground hover:text-rose-500 transition-colors"
                aria-label={`Remove ${sym}`}
                title={`Remove ${sym}`}
              >
                <X size={11} />
              </button>
            </span>
          ))}
          {symbols.length < 5 && (
            <div className="inline-flex items-center gap-1">
              <input
                type="text"
                value={newSymbol}
                onChange={(e) => setNewSymbol(e.target.value.toUpperCase())}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addSymbol();
                  }
                }}
                placeholder="ADD"
                maxLength={10}
                className="w-20 border border-border bg-background px-1.5 py-0.5 text-[11px] font-serif text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-foreground"
              />
              <button
                type="button"
                onClick={addSymbol}
                disabled={!newSymbol.trim()}
                className="inline-flex items-center justify-center border border-border text-muted-foreground hover:border-foreground hover:text-foreground transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                style={{ width: 22, height: 22 }}
                aria-label="Add symbol"
                title="Add symbol"
              >
                <Plus size={11} />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* ── Weights selector ──────────────────────────────────────── */}
      <div className="mb-2">
        <div className="flex items-center gap-2 mb-1.5">
          <span className="text-[10px] uppercase tracking-widest text-muted-foreground">
            Weights
          </span>
          <div className="inline-flex border border-border">
            <button
              type="button"
              onClick={() => setWeightScheme("equal")}
              className={cn(
                "px-2 py-0.5 text-[10px] uppercase tracking-wider transition-colors",
                weightScheme === "equal"
                  ? "bg-foreground text-background"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              Equal
            </button>
            <button
              type="button"
              onClick={() => setWeightScheme("custom")}
              className={cn(
                "px-2 py-0.5 text-[10px] uppercase tracking-wider transition-colors border-l border-border",
                weightScheme === "custom"
                  ? "bg-foreground text-background"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              Custom
            </button>
          </div>
          {weightScheme === "custom" && (
            <span
              className={cn(
                "text-[10px] font-tabular",
                Math.abs(customSumPct - 100) < 0.5
                  ? "text-emerald-600 dark:text-emerald-400"
                  : "text-amber-600 dark:text-amber-400"
              )}
              title="Live sum of the entered percentages. The server normalises to 1.0 if it's off."
            >
              Σ {customSumPct.toFixed(1)}%
              {Math.abs(customSumPct - 100) >= 0.5 && " (auto-normalised)"}
            </span>
          )}
        </div>
        {weightScheme === "custom" && symbols.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 border border-border bg-background/60 p-2">
            {symbols.map((sym) => (
              <div key={sym} className="flex items-center gap-1.5">
                <span className="text-[11px] font-serif text-foreground shrink-0 w-16 truncate">
                  {sym}
                </span>
                <input
                  type="number"
                  value={customWeightsPct[sym] ?? ""}
                  onChange={(e) =>
                    setCustomWeightsPct((prev) => ({
                      ...prev,
                      [sym]: e.target.value,
                    }))
                  }
                  placeholder="0"
                  step={0.1}
                  min={0}
                  max={100}
                  className="w-16 border border-border bg-background px-1.5 py-0.5 text-[11px] font-tabular text-foreground focus:outline-none focus:border-foreground"
                />
                <span className="text-[10px] text-muted-foreground">%</span>
                <span className="text-[10px] text-muted-foreground/70 font-tabular ml-auto">
                  →{" "}
                  {(resolvedWeights[sym] * 100).toFixed(1)}%
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ── Run button ────────────────────────────────────────────── */}
      <div className="flex items-center justify-end gap-2 mb-2">
        <button
          type="button"
          onClick={runPortfolio}
          disabled={loading || symbols.length === 0}
          className={cn(
            "inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] border transition-colors",
            loading || symbols.length === 0
              ? "border-border text-muted-foreground cursor-not-allowed"
              : "border-foreground bg-foreground text-background hover:opacity-90"
          )}
        >
          {loading ? (
            <>
              <Loader2 size={12} className="animate-spin" />
              Running…
            </>
          ) : (
            <>
              <Layers size={12} />
              Run portfolio backtest
            </>
          )}
        </button>
      </div>

      {/* ── Result ────────────────────────────────────────────────── */}
      {run && <PortfolioResultView run={run} />}

      {/* ── Footer meta ───────────────────────────────────────────── */}
      {run && (
        <p className="text-[10px] text-muted-foreground mt-2">
          {run.durationMs}ms · Run at {new Date(run.runAt).toLocaleString()}
          {run.persistedId ? ` · Saved (${run.persistedId.slice(-6)})` : ""}
        </p>
      )}
    </div>
  );
}

// ── Portfolio result renderer ───────────────────────────────────────────────
//
// Renders the 6 aggregate metric cards, per-symbol breakdown table,
// portfolio equity curve SVG (600×200), and overlaid per-symbol equity
// curves (small chart with legend).

function PortfolioResultView({ run }: { run: PortfolioRun }) {
  const p = run.portfolio;
  // ── Aggregate metric cards ──────────────────────────────────────────
  const metrics: { label: string; value: string; good?: boolean; bad?: boolean }[] = [
    {
      label: "Sharpe",
      value: p.sharpe.toFixed(2),
      good: p.sharpe >= 0.5,
      bad: p.sharpe < 0,
    },
    {
      label: "Total return",
      value: `${p.totalReturn.toFixed(2)}%`,
      good: p.totalReturn > 0,
      bad: p.totalReturn < 0,
    },
    {
      label: "Max drawdown",
      value: `${(p.maxDrawdown * 100).toFixed(1)}%`,
      bad: p.maxDrawdown > 0.3,
    },
    {
      label: "Win rate",
      value: `${(p.winRate * 100).toFixed(0)}%`,
      good: p.winRate >= 0.5,
      bad: p.winRate < 0.4,
    },
    {
      label: "Trades",
      value: String(p.totalTrades),
    },
    {
      label: "Final equity",
      value: fmtMoney(p.finalEquity),
    },
  ];

  // ── Equity curve SVG (600×200) ─────────────────────────────────────
  const portfolioCurve = run.equityCurve;

  // ── Per-symbol curves (overlaid, small chart with legend) ──────────
  const symbolCurves = run.symbols.filter(
    (s) => s.ok && s.equityCurve.length > 1
  );

  return (
    <div className="space-y-3">
      {/* Verdict banner — ok=green, all-fail=red, mixed=amber */}
      <div
        className={cn(
          "flex items-start gap-2 border p-2",
          run.ok
            ? run.symbols.every((s) => s.verdict === "passed")
              ? "border-emerald-500/40 text-emerald-600 dark:text-emerald-400"
              : "border-amber-500/40 text-amber-600 dark:text-amber-400"
            : "border-rose-500/40 text-rose-600 dark:text-rose-400"
        )}
      >
        {run.ok ? <TrendingUp size={14} className="mt-0.5 shrink-0" /> : <AlertCircle size={14} className="mt-0.5 shrink-0" />}
        <div className="flex-1 min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-wider">
            {run.ok
              ? run.symbols.every((s) => s.verdict === "passed")
                ? "All symbols passed"
                : `${run.symbols.filter((s) => s.verdict === "passed").length}/${run.symbols.filter((s) => s.ok).length} symbols passed`
              : "Portfolio errored"}
          </p>
          {run.error && (
            <p className="text-[11px] opacity-80 break-words mt-0.5">{run.error}</p>
          )}
        </div>
      </div>

      {/* Aggregate metrics — 6 cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
        {metrics.map((m) => (
          <Metric
            key={m.label}
            label={m.label}
            value={m.value}
            good={m.good}
            bad={m.bad}
          />
        ))}
      </div>

      {/* Portfolio equity curve SVG (600×200) */}
      {portfolioCurve.length > 1 && (
        <div className="border border-border p-2">
          <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1">
            Portfolio equity curve · {portfolioCurve.length} points ·{" "}
            initial {fmtMoney(p.initialEquity)} → final {fmtMoney(p.finalEquity)}
          </p>
          <PortfolioEquitySvg curve={portfolioCurve} width={600} height={200} />
        </div>
      )}

      {/* Per-symbol equity curves overlaid (small chart with legend) */}
      {symbolCurves.length > 0 && (
        <div className="border border-border p-2">
          <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1">
            Per-symbol equity curves (overlaid, normalised to start = 100)
          </p>
          <SymbolEquityOverlaySvg curves={symbolCurves} width={600} height={180} />
        </div>
      )}

      {/* Per-symbol breakdown table */}
      <div className="border border-border">
        <p className="text-[10px] uppercase tracking-widest text-muted-foreground p-2 border-b border-border">
          Per-symbol breakdown
        </p>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="h-7 text-[10px] uppercase tracking-widest">Symbol</TableHead>
              <TableHead className="h-7 text-[10px] uppercase tracking-widest text-right">Weight</TableHead>
              <TableHead className="h-7 text-[10px] uppercase tracking-widest text-right">Sharpe</TableHead>
              <TableHead className="h-7 text-[10px] uppercase tracking-widest text-right">Return</TableHead>
              <TableHead className="h-7 text-[10px] uppercase tracking-widest text-right">Trades</TableHead>
              <TableHead className="h-7 text-[10px] uppercase tracking-widest text-right">Final</TableHead>
              <TableHead className="h-7 text-[10px] uppercase tracking-widest text-right">Verdict</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {run.symbols.map((s) => (
              <TableRow key={s.symbol}>
                <TableCell className="py-1.5 text-[11px] font-serif text-foreground">
                  {s.symbol}
                </TableCell>
                <TableCell className="py-1.5 text-[11px] font-tabular text-right text-muted-foreground">
                  {(s.weight * 100).toFixed(1)}%
                </TableCell>
                <TableCell
                  className={cn(
                    "py-1.5 text-[11px] font-tabular text-right",
                    s.metrics
                      ? s.metrics.sharpeRatio >= 0.5
                        ? "text-emerald-600 dark:text-emerald-400"
                        : s.metrics.sharpeRatio < 0
                          ? "text-rose-600 dark:text-rose-400"
                          : "text-foreground"
                      : "text-muted-foreground"
                  )}
                >
                  {s.metrics ? s.metrics.sharpeRatio.toFixed(2) : "—"}
                </TableCell>
                <TableCell
                  className={cn(
                    "py-1.5 text-[11px] font-tabular text-right",
                    s.metrics
                      ? s.metrics.totalReturn > 0
                        ? "text-emerald-600 dark:text-emerald-400"
                        : s.metrics.totalReturn < 0
                          ? "text-rose-600 dark:text-rose-400"
                          : "text-foreground"
                      : "text-muted-foreground"
                  )}
                >
                  {s.metrics ? `${s.metrics.totalReturn.toFixed(2)}%` : "—"}
                </TableCell>
                <TableCell className="py-1.5 text-[11px] font-tabular text-right text-muted-foreground">
                  {s.totalTrades}
                </TableCell>
                <TableCell className="py-1.5 text-[11px] font-tabular text-right text-foreground">
                  {fmtMoney(s.finalEquity)}
                </TableCell>
                <TableCell className="py-1.5 text-[11px] text-right">
                  <span
                    className={cn(
                      "inline-block px-1.5 py-0.5 border text-[10px] uppercase tracking-wider",
                      s.verdict === "passed"
                        ? "border-emerald-500/40 text-emerald-600 dark:text-emerald-400"
                        : s.verdict === "failed"
                          ? "border-rose-500/40 text-rose-600 dark:text-rose-400"
                          : "border-amber-500/40 text-amber-600 dark:text-amber-400"
                    )}
                    title={s.verdictReason}
                  >
                    {s.verdict}
                  </span>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

// ── Portfolio equity curve SVG (600×200) ────────────────────────────────────
//
// Renders the combined portfolio equity curve as an inline SVG. Larger
// than the per-idea sparkline (240×48) so the portfolio-level trend is
// readable. Colored by up/down (final >= initial).

function PortfolioEquitySvg({
  curve,
  width,
  height,
}: {
  curve: { t: number; equity: number }[];
  width: number;
  height: number;
}) {
  if (curve.length < 2) {
    return (
      <p className="text-[11px] text-muted-foreground py-4 text-center">
        Insufficient equity curve data ({curve.length} points).
      </p>
    );
  }
  const equities = curve.map((p) => p.equity);
  const min = Math.min(...equities);
  const max = Math.max(...equities);
  const range = max - min || 1;
  // Pad the y-range by 5% so the curve doesn't touch the top/bottom edges.
  const pad = range * 0.05;
  const yMin = min - pad;
  const yMax = max + pad;
  const yRange = yMax - yMin || 1;
  const stepX = width / (curve.length - 1);
  const path = curve
    .map((p, i) => {
      const x = i * stepX;
      const y = height - ((p.equity - yMin) / yRange) * height;
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  const isUp = equities[equities.length - 1] >= equities[0];
  const stroke = isUp ? "#10b981" : "#f43f5e";
  const areaPath = `${path} L${width},${height} L0,${height} Z`;

  // Zero/initial-equity baseline (dashed) — only render when it falls
  // inside the y-range so it doesn't clutter the chart.
  const initialEquity = equities[0];
  const baselineY =
    initialEquity >= yMin && initialEquity <= yMax
      ? height - ((initialEquity - yMin) / yRange) * height
      : null;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width="100%"
      height={height}
      preserveAspectRatio="none"
      style={{ display: "block" }}
    >
      {/* Horizontal gridlines (4) */}
      {[0.25, 0.5, 0.75].map((f) => (
        <line
          key={f}
          x1={0}
          x2={width}
          y1={height * f}
          y2={height * f}
          stroke="currentColor"
          strokeOpacity={0.08}
          strokeWidth={1}
        />
      ))}
      {baselineY !== null && (
        <line
          x1={0}
          x2={width}
          y1={baselineY}
          y2={baselineY}
          stroke="currentColor"
          strokeOpacity={0.3}
          strokeWidth={1}
          strokeDasharray="3,3"
        />
      )}
      <path d={areaPath} fill={stroke} fillOpacity={0.08} stroke="none" />
      <path
        d={path}
        fill="none"
        stroke={stroke}
        strokeWidth={1.5}
        strokeLinejoin="round"
      />
      {/* Y-axis labels (min + max) */}
      <text
        x={4}
        y={12}
        fontSize={10}
        fill="currentColor"
        fillOpacity={0.6}
        fontFamily="monospace"
      >
        {fmtMoney(max)}
      </text>
      <text
        x={4}
        y={height - 4}
        fontSize={10}
        fill="currentColor"
        fillOpacity={0.6}
        fontFamily="monospace"
      >
        {fmtMoney(min)}
      </text>
    </svg>
  );
}

// ── Symbol equity curve overlay (small chart with legend) ───────────────────
//
// Overlays all per-symbol equity curves on a single axis, normalised to
// start = 100 (so each symbol's RELATIVE performance is comparable, even
// though they have different allocated capitals). 4-5 lines on one chart
// with a legend.

const SYMBOL_CURVE_COLORS = [
  "#10b981", // emerald
  "#f59e0b", // amber
  "#8b5cf6", // violet
  "#0ea5e9", // sky
  "#f43f5e", // rose
];

function SymbolEquityOverlaySvg({
  curves,
  width,
  height,
}: {
  curves: PortfolioSymbolResult[];
  width: number;
  height: number;
}) {
  // Normalise each curve to start = 100. Skip curves with < 2 points.
  const normalised: {
    symbol: string;
    color: string;
    points: { t: number; v: number }[];
    final: number;
  }[] = [];
  for (let i = 0; i < curves.length; i++) {
    const c = curves[i];
    if (c.equityCurve.length < 2) continue;
    const start = c.equityCurve[0].equity || 1;
    const points = c.equityCurve.map((p) => ({
      t: p.t,
      v: (p.equity / start) * 100,
    }));
    normalised.push({
      symbol: c.symbol,
      color: SYMBOL_CURVE_COLORS[i % SYMBOL_CURVE_COLORS.length],
      points,
      final: points[points.length - 1].v,
    });
  }
  if (normalised.length === 0) {
    return (
      <p className="text-[11px] text-muted-foreground py-4 text-center">
        No per-symbol equity curves to overlay.
      </p>
    );
  }
  // Combined y-range across all curves (so they share an axis).
  const allValues = normalised.flatMap((c) => c.points.map((p) => p.v));
  const min = Math.min(...allValues);
  const max = Math.max(...allValues);
  const range = max - min || 1;
  const pad = range * 0.05;
  const yMin = min - pad;
  const yMax = max + pad;
  const yRange = yMax - yMin || 1;
  // Max curve length for x-axis scaling.
  const maxLen = Math.max(...normalised.map((c) => c.points.length));

  return (
    <div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        width="100%"
        height={height}
        preserveAspectRatio="none"
        style={{ display: "block" }}
      >
        {/* Horizontal gridlines */}
        {[0.25, 0.5, 0.75].map((f) => (
          <line
            key={f}
            x1={0}
            x2={width}
            y1={height * f}
            y2={height * f}
            stroke="currentColor"
            strokeOpacity={0.08}
            strokeWidth={1}
          />
        ))}
        {/* Baseline at 100 (start) */}
        {100 >= yMin && 100 <= yMax && (
          <line
            x1={0}
            x2={width}
            y1={height - ((100 - yMin) / yRange) * height}
            y2={height - ((100 - yMin) / yRange) * height}
            stroke="currentColor"
            strokeOpacity={0.3}
            strokeWidth={1}
            strokeDasharray="3,3"
          />
        )}
        {/* Each curve */}
        {normalised.map((c) => {
          const stepX = width / Math.max(1, c.points.length - 1);
          const path = c.points
            .map((p, i) => {
              const x = i * stepX;
              const y = height - ((p.v - yMin) / yRange) * height;
              return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
            })
            .join(" ");
          return (
            <path
              key={c.symbol}
              d={path}
              fill="none"
              stroke={c.color}
              strokeWidth={1.5}
              strokeOpacity={0.85}
              strokeLinejoin="round"
            />
          );
        })}
        {/* Y-axis labels */}
        <text
          x={4}
          y={12}
          fontSize={10}
          fill="currentColor"
          fillOpacity={0.6}
          fontFamily="monospace"
        >
          {max.toFixed(0)}
        </text>
        <text
          x={4}
          y={height - 4}
          fontSize={10}
          fill="currentColor"
          fillOpacity={0.6}
          fontFamily="monospace"
        >
          {min.toFixed(0)}
        </text>
      </svg>
      {/* Legend */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1.5">
        {normalised.map((c) => (
          <div
            key={c.symbol}
            className="inline-flex items-center gap-1.5 text-[10px]"
          >
            <span
              className="inline-block w-3 h-0.5"
              style={{ backgroundColor: c.color }}
            />
            <span className="font-serif text-foreground">{c.symbol}</span>
            <span
              className={cn(
                "font-tabular",
                c.final >= 100
                  ? "text-emerald-600 dark:text-emerald-400"
                  : "text-rose-600 dark:text-rose-400"
              )}
            >
              → {c.final.toFixed(1)}
            </span>
          </div>
        ))}
      </div>
      <p className="text-[9px] text-muted-foreground/70 mt-1">
        Each curve normalised to start = 100 (relative performance). X-axis
        is bar index, max length {maxLen} bars.
      </p>
    </div>
  );
}

// ─── Follow-up chat panel (inline in IdeaCard) ──────────────────────────────
//
// Mirrors the AI Briefing follow-up chat UI in
// src/routes/quantmacro/AiAnalysisPage.tsx. Lets the user ask follow-up
// questions about an idea — "Why did this backtest fail?", "What params should
// I tweak?", "Generate a variant for crypto", "What's the main risk?".
//
// Flow:
//   • On mount: GET /api/quant-mind/ideas/[id]/followup to load prior turns.
//   • On send: optimistic user turn, POST, append assistant reply.
//   • Renders markdown for assistant turns (plain text for user turns).
//   • Suggested-question chips above the input.
//   • Auto-scrolls to bottom on new messages.
//   • Shows a "thinking…" indicator while waiting for the POST.

interface IdeaFollowupTurn {
  role: "user" | "assistant";
  content: string;
  createdAt: number;
  context?: {
    latestBacktestId?: string;
    latestBacktestVerdict?: string;
  };
}

const FOLLOWUP_SUGGESTIONS = [
  "Why did this backtest fail?",
  "What params should I tweak?",
  "Generate a variant for crypto",
  "What's the main risk?",
];

// Markdown component map — mirrors AiAnalysisPage's mdComponents but tuned for
// the tighter IdeaCard panel width (smaller type, tighter spacing).
const followupMdComponents = {
  h1: ({ children }: any) => (
    <h3 className="font-serif text-base text-foreground mt-3 mb-1.5 first:mt-0">{children}</h3>
  ),
  h2: ({ children }: any) => (
    <h3 className="font-serif text-sm text-foreground mt-3 mb-1 first:mt-0">{children}</h3>
  ),
  h3: ({ children }: any) => (
    <h4 className="font-serif text-sm text-foreground mt-2 mb-1 first:mt-0">{children}</h4>
  ),
  p: ({ children }: any) => (
    <p className="text-xs text-foreground leading-relaxed mb-2 last:mb-0">{children}</p>
  ),
  ul: ({ children }: any) => (
    <ul className="text-xs text-foreground space-y-0.5 mb-2 list-disc list-inside">{children}</ul>
  ),
  ol: ({ children }: any) => (
    <ol className="text-xs text-foreground space-y-0.5 mb-2 list-decimal list-inside">{children}</ol>
  ),
  li: ({ children }: any) => <li className="text-foreground leading-relaxed">{children}</li>,
  strong: ({ children }: any) => (
    <strong className="font-semibold text-foreground">{children}</strong>
  ),
  em: ({ children }: any) => <em className="text-muted-foreground">{children}</em>,
  code: ({ children }: any) => (
    <code className="font-serif text-[11px] bg-muted/60 px-1 py-0.5 text-foreground">{children}</code>
  ),
  blockquote: ({ children }: any) => (
    <blockquote className="border-l-2 border-primary pl-2 italic text-muted-foreground mb-2">
      {children}
    </blockquote>
  ),
  hr: () => <hr className="border-border my-2" />,
  a: ({ children, href }: any) => (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="text-primary underline underline-offset-2"
    >
      {children}
    </a>
  ),
};

function FollowupChat({ ideaId }: { ideaId: string }) {
  const [history, setHistory] = useState<IdeaFollowupTurn[]>([]);
  const [loading, setLoading] = useState(true); // loading prior history on mount
  const [chatLoading, setChatLoading] = useState(false);
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  // Load existing followup history on mount.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const res = await fetch(
          `/api/quant-mind/ideas/${encodeURIComponent(ideaId)}/followup`,
          { cache: "no-store" }
        );
        if (res.ok) {
          const json = (await res.json()) as { history?: IdeaFollowupTurn[] };
          if (!cancelled && Array.isArray(json.history)) {
            setHistory(json.history);
          }
        }
      } catch {
        // 404 or similar — fine, just start with empty history.
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [ideaId]);

  // Auto-scroll to bottom on new messages / loading-state change.
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [history, chatLoading]);

  async function send(message?: string) {
    const msg = (message ?? input).trim();
    if (!msg || chatLoading) return;
    setError(null);
    setInput("");

    // Optimistic user turn.
    const userTurn: IdeaFollowupTurn = {
      role: "user",
      content: msg,
      createdAt: Date.now(),
    };
    setHistory((prev) => [...prev, userTurn]);
    setChatLoading(true);
    try {
      const res = await fetch(
        `/api/quant-mind/ideas/${encodeURIComponent(ideaId)}/followup`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message: msg }),
        }
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || `API ${res.status}`);
      // The API returns the full updated history (user turn + assistant reply
      // appended). Replace local state with it — keeps us in sync with what
      // got persisted (incl. context metadata).
      if (Array.isArray(json.history)) {
        setHistory(json.history as IdeaFollowupTurn[]);
      } else if (typeof json.reply === "string") {
        // Defensive fallback: if the API only returned the reply, append the
        // assistant turn manually.
        setHistory((prev) => [
          ...prev,
          {
            role: "assistant",
            content: json.reply,
            createdAt: Date.now(),
          },
        ]);
      }
    } catch (e: unknown) {
      setError((e instanceof Error ? e.message : String(e)) || "Follow-up failed");
      // Roll back the optimistic user turn on failure.
      setHistory((prev) => prev.filter((t) => t !== userTurn));
    } finally {
      setChatLoading(false);
    }
  }

  return (
    <div className="mt-3 border border-border bg-muted/30">
      {/* Header */}
      <div className="px-3 py-2 border-b border-border flex items-center gap-1.5">
        <MessageSquare size={12} className="text-muted-foreground" />
        <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
          Follow-up chat
        </p>
        <span className="text-[10px] text-muted-foreground ml-auto">
          idea + last backtest context
        </span>
      </div>

      {/* Chat log */}
      <div className="max-h-80 overflow-y-auto p-3 space-y-2.5">
        {loading && (
          <div className="flex items-center justify-center gap-2 py-4">
            <Loader2 size={12} className="animate-spin text-muted-foreground" />
            <span className="text-[11px] text-muted-foreground">Loading history…</span>
          </div>
        )}

        {!loading && history.length === 0 && !chatLoading && (
          <p className="text-[11px] text-muted-foreground text-center py-3">
            Ask a follow-up — e.g. &quot;Why did this backtest fail?&quot; or
            &quot;What params should I tweak?&quot;
          </p>
        )}

        {history.map((t, i) => (
          <div
            key={`${i}-${t.createdAt}`}
            className={cn(
              "flex",
              t.role === "user" ? "justify-end" : "justify-start"
            )}
          >
            <div
              className={cn(
                "max-w-[88%] px-2.5 py-1.5",
                t.role === "user"
                  ? "bg-primary text-primary-foreground"
                  : "bg-background border border-border text-foreground"
              )}
            >
              {t.role === "assistant" ? (
                <div className="prose-onspace max-w-none">
                  <ReactMarkdown components={followupMdComponents}>
                    {t.content}
                  </ReactMarkdown>
                </div>
              ) : (
                <p className="text-xs whitespace-pre-wrap">{t.content}</p>
              )}
            </div>
          </div>
        ))}

        {chatLoading && (
          <div className="flex justify-start">
            <div className="bg-background border border-border px-2.5 py-1.5 flex items-center gap-1.5">
              <Loader2 size={11} className="animate-spin text-muted-foreground" />
              <span className="text-[11px] text-muted-foreground">thinking…</span>
            </div>
          </div>
        )}
        <div ref={chatEndRef} />
      </div>

      {/* Suggested-question chips */}
      {!loading && (
        <div className="px-3 pt-2 pb-1 flex flex-wrap gap-1.5 border-t border-border">
          {FOLLOWUP_SUGGESTIONS.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => send(q)}
              disabled={chatLoading}
              className={cn(
                "text-[10px] px-2 py-0.5 border transition-colors",
                chatLoading
                  ? "border-border text-muted-foreground cursor-not-allowed opacity-60"
                  : "border-border text-muted-foreground hover:border-foreground hover:text-foreground"
              )}
            >
              {q}
            </button>
          ))}
        </div>
      )}

      {/* Input */}
      <div className="p-3 pt-2">
        {error && (
          <div className="flex items-start gap-1.5 text-xs text-rose-600 dark:text-rose-400 mb-2">
            <AlertCircle size={12} className="mt-0.5 shrink-0" />
            <span className="break-words">{error}</span>
          </div>
        )}
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
            placeholder="Ask a follow-up…"
            disabled={chatLoading || loading}
            className="flex-1 border border-border bg-background px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary disabled:opacity-60"
          />
          <button
            type="button"
            onClick={() => send()}
            disabled={chatLoading || loading || !input.trim()}
            className={cn(
              "inline-flex items-center gap-1 px-2.5 py-1.5 border text-xs",
              chatLoading || loading || !input.trim()
                ? "border-border text-muted-foreground cursor-not-allowed"
                : "border-primary bg-primary text-primary-foreground hover:opacity-90"
            )}
          >
            <Send size={12} />
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Strategy JSON Panel (inline in IdeaCard) ───────────────────────────────
//
// Calls GET /api/quant-mind/ideas/[id]/strategy-json, renders the portable
// strategy document in a scrollable <pre>, and offers Copy + Download actions.
// The document captures: the idea, the translation match, the strategy
// definition (paramDefs, category, resolvedParams), the backtestConfig, the
// verdict rule, and the last backtest result (if any).
//
// Copy uses the async Clipboard API with a fallback to a hidden textarea +
// execCommand for older browsers / non-secure contexts. Download triggers the
// browser's native download via a Blob URL (the API also supports ?download=1
// but doing it client-side avoids a second round-trip and lets us show the
// JSON immediately).

interface StrategyJsonDoc {
  $schema?: string;
  generatedAt?: string;
  source?: string;
  idea?: Record<string, unknown>;
  translation?: Record<string, unknown>;
  strategy?: Record<string, unknown>;
  backtestConfig?: Record<string, unknown>;
  verdictRule?: Record<string, unknown>;
  backtest?: Record<string, unknown> | null;
}

function StrategyJsonPanel({
  ideaId,
  ideaTitle,
  onImported,
}: {
  ideaId: string;
  ideaTitle: string;
  onImported?: (newIdeaId: string) => void;
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [doc, setDoc] = useState<StrategyJsonDoc | null>(null);
  const [copied, setCopied] = useState(false);
  const [importOpen, setImportOpen] = useState(false);

  // Fetch the strategy JSON on mount. The endpoint is cheap (no engine call —
  // it just translates + optionally reads the latest backtest from the DB).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(
          `/api/quant-mind/ideas/${encodeURIComponent(ideaId)}/strategy-json?pretty=1`,
          { cache: "no-store" }
        );
        if (!res.ok) {
          const errBody = await res.json().catch(() => ({}));
          throw new Error(errBody?.error || `API ${res.status}`);
        }
        const data = (await res.json()) as StrategyJsonDoc;
        if (!cancelled) setDoc(data);
      } catch (e: unknown) {
        if (!cancelled) setError((e instanceof Error ? e.message : String(e)) || "Failed to generate JSON");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [ideaId]);

  const jsonText = useMemo(
    () => (doc ? JSON.stringify(doc, null, 2) : ""),
    [doc]
  );

  async function copyJson() {
    if (!jsonText) return;
    try {
      // Preferred: async Clipboard API (requires secure context).
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(jsonText);
      } else {
        // Fallback: hidden textarea + execCommand (works on http + older browsers).
        const ta = document.createElement("textarea");
        ta.value = jsonText;
        ta.style.position = "fixed";
        ta.style.left = "-9999px";
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (e: unknown) {
      setError((e instanceof Error ? e.message : String(e)) || "Copy failed — try Download instead.");
    }
  }

  function downloadJson() {
    if (!jsonText || !doc) return;
    const blob = new Blob([jsonText], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    // Build a filesystem-safe filename from the idea title.
    const slug = ideaTitle
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60);
    a.download = `${slug || ideaId}.strategy.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    // Revoke the blob URL on the next tick so the download has time to start.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // Derived summary chips for the header.
  const strategyName =
    (doc?.translation?.matchedStrategyName as string) ?? "—";
  const matchPct = doc?.translation?.matchConfidence as number | undefined;
  const verdict = doc?.backtest?.verdict as string | undefined;

  return (
    <div className="mt-3 border border-border bg-muted/30 p-3">
      <div className="flex items-center justify-between mb-2 gap-2">
        <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
          Strategy JSON
        </p>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={copyJson}
            disabled={loading || !jsonText}
            className={cn(
              "inline-flex items-center gap-1.5 px-2 py-1 text-[11px] border transition-colors",
              copied
                ? "border-emerald-500/40 text-emerald-600 dark:text-emerald-400"
                : "border-border text-muted-foreground hover:border-foreground hover:text-foreground",
              (loading || !jsonText) && "opacity-50 cursor-not-allowed"
            )}
            title="Copy JSON to clipboard"
          >
            {copied ? <Check size={12} /> : <Copy size={12} />}
            {copied ? "Copied" : "Copy"}
          </button>
          <button
            type="button"
            onClick={downloadJson}
            disabled={loading || !jsonText}
            className={cn(
              "inline-flex items-center gap-1.5 px-2 py-1 text-[11px] border transition-colors",
              "border-border text-muted-foreground hover:border-foreground hover:text-foreground",
              (loading || !jsonText) && "opacity-50 cursor-not-allowed"
            )}
            title="Download as .json file"
          >
            <Download size={12} />
            Download
          </button>
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className={cn(
              "inline-flex items-center gap-1.5 px-2 py-1 text-[11px] border transition-colors",
              "border-border text-muted-foreground hover:border-foreground hover:text-foreground"
            )}
            title="Import a strategy JSON document as a new idea"
          >
            <Upload size={12} />
            Import JSON
          </button>
        </div>
      </div>

      {/* Summary chips */}
      {doc && (
        <div className="flex flex-wrap items-center gap-1.5 mb-2">
          <span className="text-[10px] uppercase tracking-wider border border-border px-1.5 py-0.5 text-muted-foreground">
            {strategyName}
          </span>
          {typeof matchPct === "number" && (
            <span className="text-[10px] uppercase tracking-wider border border-border px-1.5 py-0.5 text-muted-foreground font-tabular">
              match {(matchPct * 100).toFixed(0)}%
            </span>
          )}
          {verdict && (
            <span
              className={cn(
                "text-[10px] uppercase tracking-wider border px-1.5 py-0.5",
                verdict === "passed"
                  ? "border-emerald-500/40 text-emerald-600 dark:text-emerald-400"
                  : verdict === "failed"
                    ? "border-rose-500/40 text-rose-600 dark:text-rose-400"
                    : "border-amber-500/40 text-amber-600 dark:text-amber-400"
              )}
            >
              {verdict}
            </span>
          )}
          {doc?.$schema && (
            <span className="text-[10px] font-serif text-muted-foreground/70">
              {doc.$schema}
            </span>
          )}
        </div>
      )}

      {loading && (
        <div className="flex items-center gap-2 text-[11px] text-muted-foreground py-2">
          <Loader2 size={12} className="animate-spin" />
          Generating strategy JSON…
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2 text-xs text-rose-600 dark:text-rose-400 mb-2">
          <AlertCircle size={14} className="mt-0.5 shrink-0" />
          <span className="break-words">{error}</span>
        </div>
      )}

      {jsonText && (
        <pre className="max-h-96 overflow-auto border border-border bg-background p-2 text-[10px] leading-relaxed font-serif text-foreground/90 whitespace-pre">
          {jsonText}
        </pre>
      )}

      <p className="text-[10px] text-muted-foreground mt-1.5">
        Portable strategy document — copy or download to share, version-control,
        or re-import. Regenerates from the latest idea + backtest on each open.
      </p>

      <ImportJsonDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        onImported={(newIdeaId) => {
          setImportOpen(false);
          onImported?.(newIdeaId);
        }}
      />
    </div>
  );
}

// ─── Import JSON Dialog ──────────────────────────────────────────────────────
//
// Modal opened from StrategyJsonPanel's "Import JSON" button. Lets the user
// paste a `quantmind.strategy.v1` document, validate it (calls
// /api/quant-mind/strategies/validate), then import it as a new QmIdea
// (calls /api/quant-mind/strategies/import with mode="create").
//
// On success: shows the new idea ID + a "View idea" link that closes the
// dialog and triggers onImported (which refreshes the parent list so the new
// idea appears). Also fires a toast for at-a-glance confirmation.
//
// On failure: lists every validation/import error in a red banner so the user
// knows exactly what to fix.

interface ImportSuccess {
  ideaId: string;
  warnings: string[];
}

function ImportJsonDialog({
  open,
  onOpenChange,
  onImported,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImported: (newIdeaId: string) => void;
}) {
  const { toast } = useToast();
  const [text, setText] = useState("");
  const [validating, setValidating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [errors, setErrors] = useState<string[] | null>(null);
  const [validMsg, setValidMsg] = useState<string | null>(null);
  const [success, setSuccess] = useState<ImportSuccess | null>(null);

  // Reset transient state when the dialog closes (but keep `text` so the user
  // doesn't lose their work if they accidentally close + reopen).
  useEffect(() => {
    if (!open) {
      setErrors(null);
      setValidMsg(null);
      setSuccess(null);
    }
  }, [open]);

  function tryParseJson(input: string): { ok: true; value: unknown } | { ok: false; error: string } {
    const trimmed = input.trim();
    if (!trimmed) {
      return { ok: false, error: "Input is empty." };
    }
    try {
      return { ok: true, value: JSON.parse(trimmed) };
    } catch (e: unknown) {
      return { ok: false, error: (e instanceof Error ? e.message : String(e)) || "Invalid JSON." };
    }
  }

  async function validate() {
    setErrors(null);
    setValidMsg(null);
    setSuccess(null);
    setValidating(true);
    try {
      const parsed = tryParseJson(text);
      if (!parsed.ok) {
        setErrors([`JSON parse error: ${parsed.error}`]);
        return;
      }
      const res = await fetch("/api/quant-mind/strategies/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ document: parsed.value }),
      });
      if (!res.ok) {
        setErrors([`Validate request failed: HTTP ${res.status}`]);
        return;
      }
      const data = (await res.json()) as {
        valid: boolean;
        errors: string[];
        schema: string;
      };
      if (data.valid) {
        setValidMsg(`Valid ${data.schema}. Ready to import.`);
      } else {
        setErrors(data.errors?.length ? data.errors : ["Document is invalid."]);
      }
    } catch (e: unknown) {
      setErrors([(e instanceof Error ? e.message : String(e)) || "Validate request failed."]);
    } finally {
      setValidating(false);
    }
  }

  async function importAsNew() {
    setErrors(null);
    setValidMsg(null);
    setSuccess(null);
    setImporting(true);
    try {
      const parsed = tryParseJson(text);
      if (!parsed.ok) {
        setErrors([`JSON parse error: ${parsed.error}`]);
        return;
      }
      const res = await fetch("/api/quant-mind/strategies/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ document: parsed.value, mode: "create" }),
      });
      const data = (await res.json()) as
        | { success: true; ideaId: string; warnings: string[] }
        | { success: false; errors: string[] };
      if (data.success) {
        setSuccess({ ideaId: data.ideaId, warnings: data.warnings || [] });
        toast({
          title: "Strategy imported",
          description: `New idea: ${data.ideaId}${
            data.warnings?.length ? ` (${data.warnings.length} warning${data.warnings.length === 1 ? "" : "s"})` : ""
          }`,
          duration: 4000,
        });
      } else {
        setErrors(data.errors?.length ? data.errors : ["Import failed."]);
      }
    } catch (e: unknown) {
      setErrors([(e instanceof Error ? e.message : String(e)) || "Import request failed."]);
    } finally {
      setImporting(false);
    }
  }

  function viewIdea() {
    if (!success) return;
    onImported(success.ideaId);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Upload size={16} className="text-muted-foreground" />
            Import strategy JSON
          </DialogTitle>
          <DialogDescription>
            Paste a{" "}
            <code className="font-serif text-[11px] bg-muted px-1 py-0.5">
              quantmind.strategy.v1
            </code>{" "}
            document below. Validate first to check the schema, then import it as
            a new trading idea.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          <label className="text-[10px] uppercase tracking-widest text-muted-foreground">
            Strategy JSON document
          </label>
          <textarea
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              // Reset transient validation state when the user edits.
              if (errors || validMsg || success) {
                setErrors(null);
                setValidMsg(null);
                setSuccess(null);
              }
            }}
            placeholder='{ "$schema": "quantmind.strategy.v1", "idea": { ... }, ... }'
            spellCheck={false}
            className="w-full h-64 font-serif text-[11px] leading-relaxed p-2 border border-border bg-background text-foreground resize-y focus:outline-none focus:ring-1 focus:ring-ring"
          />
        </div>

        {/* Errors banner */}
        {errors && errors.length > 0 && (
          <div className="border border-rose-500/40 bg-rose-500/5 p-2 text-xs text-rose-600 dark:text-rose-400">
            <div className="flex items-start gap-2">
              <AlertCircle size={14} className="mt-0.5 shrink-0" />
              <ul className="space-y-0.5 list-disc list-inside break-words">
                {errors.map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {/* Valid banner */}
        {validMsg && !errors && !success && (
          <div className="border border-emerald-500/40 bg-emerald-500/5 p-2 text-xs text-emerald-600 dark:text-emerald-400 flex items-center gap-2">
            <FileCheck size={14} className="shrink-0" />
            {validMsg}
          </div>
        )}

        {/* Success banner */}
        {success && (
          <div className="border border-emerald-500/40 bg-emerald-500/5 p-3 text-xs text-emerald-700 dark:text-emerald-300 space-y-2">
            <p className="flex items-center gap-2 font-medium">
              <Check size={14} className="shrink-0" />
              Imported as new idea:{" "}
              <code className="font-serif bg-emerald-500/10 px-1 py-0.5 rounded-sm">
                {success.ideaId}
              </code>
            </p>
            {success.warnings.length > 0 && (
              <div className="mt-1">
                <p className="text-[10px] uppercase tracking-widest opacity-70 mb-1">
                  Warnings ({success.warnings.length})
                </p>
                <ul className="list-disc list-inside text-[11px] opacity-80 space-y-0.5">
                  {success.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </div>
            )}
            <button
              type="button"
              onClick={viewIdea}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] border border-emerald-500/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10 transition-colors mt-1"
            >
              <ExternalLink size={12} />
              View idea in list
            </button>
          </div>
        )}

        <DialogFooter className="gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={validate}
            disabled={validating || importing || !text.trim()}
          >
            {validating ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <FileCheck size={14} />
            )}
            Validate
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={importAsNew}
            disabled={importing || validating || !text.trim()}
          >
            {importing ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <PlusCircle size={14} />
            )}
            Import as new idea
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Backtest result renderer ───────────────────────────────────────────────

function BacktestResultView({
  run,
  strategyDef,
}: {
  run: BacktestRun;
  /** The matched strategy definition (used to derive the category slug for
   *  the verdict rule label). Null when the strategy list hasn't loaded
   *  yet — the rule line is hidden in that case. */
  strategyDef: StrategyDefLite | null;
}) {
  const verdictColor =
    run.verdict === "passed"
      ? "border-emerald-500/40 text-emerald-600 dark:text-emerald-400"
      : run.verdict === "failed"
        ? "border-rose-500/40 text-rose-600 dark:text-rose-400"
        : "border-amber-500/40 text-amber-600 dark:text-amber-400";
  const VerdictIcon = run.verdict === "passed" ? TrendingUp : run.verdict === "failed" ? TrendingDown : AlertCircle;

  const m = run.metrics;
  const confPct = Math.round(run.matchConfidence * 100);

  // Build a tiny SVG sparkline of the equity curve (guard against missing/empty).
  const sparkline = run.equityCurve && run.equityCurve.length > 1 ? buildSparkline(run.equityCurve, 240, 48) : "";

  // ── Verdict rule label ────────────────────────────────────────────────
  // Show the per-strategy category rule actually used, e.g.
  //   "Rule: mean_reversion (Sharpe≥0.8, DD≤20%, trades≥15)"
  // If verdictOverrides were applied, show "(custom)" with a tooltip of
  // the overrides. Hidden when we don't have the rule + strategy def
  // (legacy rows + still-loading strategy list).
  const verdictRule = run.verdictRule ?? null;
  const verdictRuleCustomized = !!run.verdictRuleCustomized;
  const categorySlug = strategyDef?.category
    ? strategyDef.category.toLowerCase().replace(/\s+/g, "_")
    : "default";
  const ruleLabel = verdictRule
    ? `Rule: ${categorySlug}${verdictRuleCustomized ? " (custom)" : ""} ` +
      `(Sharpe≥${verdictRule.minSharpe}, DD≤${(verdictRule.maxDrawdown * 100).toFixed(0)}%, trades≥${verdictRule.minTrades})`
    : null;
  const ruleTooltip = verdictRule
    ? `minTrades=${verdictRule.minTrades}, minSharpe=${verdictRule.minSharpe}, ` +
      `minTotalReturn=${verdictRule.minTotalReturn}, maxDrawdown=${verdictRule.maxDrawdown}` +
      (verdictRuleCustomized ? " (overrides applied)" : "")
    : null;

  return (
    <div className="space-y-3">
      {/* Verdict banner */}
      <div className={cn("flex items-start gap-2 border p-2", verdictColor)}>
        <VerdictIcon size={14} className="mt-0.5 shrink-0" />
        <div className="flex-1 min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-wider">
            {run.verdict === "passed" ? "Passed" : run.verdict === "failed" ? "Failed" : "Error"}
          </p>
          <p className="text-[11px] opacity-80 break-words mt-0.5">
            {run.verdictReason}
          </p>
          {ruleLabel && (
            <div className="text-[10px] opacity-70 mt-1 font-tabular">
              {verdictRuleCustomized && ruleTooltip ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="underline decoration-dotted cursor-help">
                      {ruleLabel}
                    </span>
                  </TooltipTrigger>
                  <TooltipContent className="max-w-[280px] whitespace-pre-wrap">
                    {ruleTooltip}
                  </TooltipContent>
                </Tooltip>
              ) : (
                <span>{ruleLabel}</span>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Translator match info */}
      <div className="grid grid-cols-2 gap-2">
        <div className="border border-border p-2">
          <p className="text-[10px] uppercase tracking-widest text-muted-foreground">Matched strategy</p>
          <p className="text-xs text-foreground mt-0.5 font-medium">{run.matchedStrategy}</p>
        </div>
        <div className="border border-border p-2">
          <p className="text-[10px] uppercase tracking-widest text-muted-foreground">Match confidence</p>
          <p className="text-xs text-foreground mt-0.5 font-tabular">
            {confPct}%
            {confPct < 25 && (
              <span className="ml-1.5 text-[10px] text-amber-600 dark:text-amber-400">low</span>
            )}
          </p>
        </div>
      </div>

      {/* Config summary */}
      <div className="border border-border p-2">
        <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1">Translated config</p>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-2 gap-y-1 text-[11px] font-tabular">
          <ConfigRow label="Symbol" value={String(run.config.symbol ?? "—")} />
          <ConfigRow label="Timeframe" value={String(run.config.timeframe ?? "—")} />
          <ConfigRow label="Start" value={String(run.config.startDate ?? "—")} />
          <ConfigRow label="End" value={String(run.config.endDate ?? "—")} />
          <ConfigRow label="Capital" value={fmtMoney(Number(run.config.initialCapital) || 0)} />
          <ConfigRow label="Position %" value={`${run.config.positionSizePct ?? "—"}%`} />
          <ConfigRow label="Commission" value={fmtMoney(Number(run.config.commissionPerTrade) || 0)} />
          <ConfigRow label="Slippage" value={`${run.config.slippagePct ?? "—"}%`} />
        </div>

        {/* Data source row — colored badge + bars count + fallback tooltip.
            Prefers dataProvenance (newer rows) and falls back to the legacy
            dataSource field for rows persisted before this column existed. */}
        <DataSourceRow run={run} />

        {(run.config.strategyParams as Record<string, unknown> | undefined) && Object.keys(run.config.strategyParams as Record<string, unknown>).length > 0 ? (
          <div className="mt-1.5 pt-1.5 border-t border-border">
            <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1">Strategy params</p>
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(run.config.strategyParams as Record<string, number>).map(([k, v]) => (
                <span key={k} className="text-[10px] border border-border px-1.5 py-0.5 text-muted-foreground font-tabular">
                  {k}: {typeof v === "number" ? v : String(v)}
                </span>
              ))}
            </div>
          </div>
        ) : null}
      </div>

      {/* Headline metrics */}
      {m ? (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <Metric label="Total return" value={`${m.totalReturn.toFixed(2)}%`} good={m.totalReturn > 0} bad={m.totalReturn < 0} />
          <Metric label="Sharpe" value={m.sharpeRatio.toFixed(2)} good={m.sharpeRatio >= 0.5} bad={m.sharpeRatio < 0} />
          <Metric label="Max drawdown" value={`${(m.maxDrawdown * 100).toFixed(1)}%`} bad={m.maxDrawdown > 0.3} />
          <Metric label="Win rate" value={`${(m.winRate * 100).toFixed(0)}%`} good={m.winRate >= 0.5} bad={m.winRate < 0.4} />
          <Metric label="Profit factor" value={m.profitFactor.toFixed(2)} good={m.profitFactor >= 1.3} bad={m.profitFactor < 1} />
          <Metric label="Trades" value={String(m.totalTrades)} />
          <Metric label="Expectancy" value={fmtMoney(m.expectancy)} good={m.expectancy > 0} bad={m.expectancy < 0} />
          <Metric label="Final equity" value={fmtMoney(run.finalEquity ?? 0)} />
        </div>
      ) : (
        <p className="text-[11px] text-muted-foreground">No metrics (engine error).</p>
      )}

      {/* Equity curve sparkline */}
      {run.equityCurve && run.equityCurve.length > 1 && (
        <div className="border border-border p-2">
          <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1">
            Equity curve · {run.equityCurve.length} bars · {run.dataSource} data
          </p>
          <div className="w-full" dangerouslySetInnerHTML={{ __html: sparkline }} />
        </div>
      )}

      {/* Translator notes */}
      {run.matchNotes && (
        <div className="border border-border p-2">
          <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1">Translator notes</p>
          <p className="text-[11px] text-foreground leading-relaxed">{run.matchNotes}</p>
        </div>
      )}

      {/* Footer meta */}
      <p className="text-[10px] text-muted-foreground">
        Engine: {run.engineMs}ms · Run at {new Date(run.runAt).toLocaleString()}
        {run.persistedId ? ` · Saved (${run.persistedId.slice(-6)})` : ""}
      </p>
    </div>
  );
}

function ConfigRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-2">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-foreground truncate">{value}</span>
    </div>
  );
}

// ── Data source badge + row ──────────────────────────────────────────────────
//
// Reads run.dataProvenance when present (newer persisted rows) and falls back
// to run.dataSource for legacy rows. The badge colour depends on the source:
//
//   mt5                              → blue   "MT5"
//   alpaca                           → green  "Alpaca"
//   yfinance                         → amber  "Yahoo"
//   synthetic                        → gray   "Synthetic"
//   "synthetic (fallback: <error>)"  → red    "Synthetic ⚠" with tooltip
//
// When real bars were used, the bar count is shown next to the badge
// (e.g. "1,247 bars"). When the synthetic fallback fired, the tooltip on the
// ⚠ badge shows the underlying error so the user can see WHY real data
// wasn't used (e.g. "Alpaca failed: 401").

interface DataSourceBadgeProps {
  source: string;
  fallbackReason?: string;
  attemptedSources?: string[];
}

function DataSourceBadge({ source, fallbackReason, attemptedSources }: DataSourceBadgeProps) {
  // Detect unavailable data — all real sources failed
  const isUnavailable = source === "unavailable" || source.startsWith("unavailable");

  let label: string;
  let cls: string;
  if (isUnavailable) {
    label = "Unavailable";
    cls = "border-rose-500/50 text-rose-600 dark:text-rose-400 bg-rose-500/10";
  } else {
    switch (source) {
      case "mt5":
        label = "MT5";
        cls = "border-sky-500/50 text-sky-600 dark:text-sky-400 bg-sky-500/10";
        break;
      case "alpaca":
        label = "Alpaca";
        cls = "border-emerald-500/50 text-emerald-600 dark:text-emerald-400 bg-emerald-500/10";
        break;
      case "yfinance":
        label = "Yahoo Finance";
        cls = "border-amber-500/50 text-amber-600 dark:text-amber-400 bg-amber-500/10";
        break;
      case "synthetic":
        label = "Unavailable";
        cls = "border-rose-500/50 text-rose-600 dark:text-rose-400 bg-rose-500/10";
        break;
      default:
        // Unknown source label — render it verbatim in a neutral badge.
        label = source;
        cls = "border-border text-muted-foreground bg-muted/30";
    }
  }

  // Build the tooltip text for unavailable data: show the reason + attempted sources.
  const tooltip = isUnavailable
    ? `Data unavailable — all real data sources failed.${fallbackReason ? `\nReason: ${fallbackReason}` : ""}${attemptedSources && attemptedSources.length > 0 ? `\nAttempted: ${attemptedSources.join(" → ")}` : ""}`
    : undefined;

  return (
    <span
      title={tooltip}
      className={cn(
        "inline-flex items-center gap-1 border px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider cursor-help",
        cls
      )}
    >
      {label}
    </span>
  );
}

function DataSourceRow({ run }: { run: BacktestRun }) {
  // Prefer dataProvenance (newer); fall back to legacy dataSource string.
  const provenance = run.dataProvenance;
  const source = provenance?.source ?? run.dataSource ?? "synthetic";
  const barsFetched = provenance?.barsFetched;
  const fallbackReason = provenance?.fallbackReason;
  const attemptedSources = provenance?.attemptedSources;

  // Only show a bars count when we have a real number (>0 for real data,
  // 0 for synthetic fallback — the latter we hide since the badge already
  // says "Synthetic ⚠").
  const showBarsCount =
    provenance &&
    typeof barsFetched === "number" &&
    barsFetched > 0 &&
    !source.startsWith("synthetic (fallback");

  return (
    <div className="mt-1.5 pt-1.5 border-t border-border flex items-center gap-2 flex-wrap">
      <span className="text-[10px] uppercase tracking-widest text-muted-foreground">Data source</span>
      <DataSourceBadge
        source={source}
        fallbackReason={fallbackReason}
        attemptedSources={attemptedSources}
      />
      {showBarsCount && (
        <span className="text-[10px] text-muted-foreground font-tabular">
          {barsFetched!.toLocaleString()} bars
        </span>
      )}
      {/* When attempted sources are known, show the chain (collapsed). */}
      {attemptedSources && attemptedSources.length > 0 && (
        <span className="text-[10px] text-muted-foreground/70 font-tabular truncate">
          (tried: {attemptedSources.join(" → ")})
        </span>
      )}
    </div>
  );
}

function Metric({
  label,
  value,
  good,
  bad,
}: {
  label: string;
  value: string;
  good?: boolean;
  bad?: boolean;
}) {
  return (
    <div className="border border-border p-2">
      <p className="text-[10px] uppercase tracking-widest text-muted-foreground">{label}</p>
      <p
        className={cn(
          "text-sm font-tabular mt-0.5",
          good ? "text-emerald-600 dark:text-emerald-400" : bad ? "text-rose-600 dark:text-rose-400" : "text-foreground"
        )}
      >
        {value}
      </p>
    </div>
  );
}

function fmtMoney(n: number): string {
  if (!isFinite(n)) return "—";
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(n);
  return `${sign}$${abs.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

// Build a tiny inline-SVG sparkline. Returns an HTML string (small enough that
// dangerouslySetInnerHTML is fine here).
function buildSparkline(
  points: { date: string; equity: number; drawdownPct?: number }[],
  width: number,
  height: number
): string {
  if (points.length < 2) return "";
  const equities = points.map((p) => p.equity);
  const min = Math.min(...equities);
  const max = Math.max(...equities);
  const range = max - min || 1;
  const stepX = width / (points.length - 1);
  const path = points
    .map((p, i) => {
      const x = i * stepX;
      const y = height - ((p.equity - min) / range) * height;
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  const isUp = equities[equities.length - 1] >= equities[0];
  const stroke = isUp ? "#10b981" : "#f43f5e";
  // Fill area under the curve
  const areaPath = `${path} L${width},${height} L0,${height} Z`;
  return `<svg viewBox="0 0 ${width} ${height}" width="100%" height="${height}" preserveAspectRatio="none" style="display:block">
    <path d="${areaPath}" fill="${stroke}" fill-opacity="0.08" stroke="none"/>
    <path d="${path}" fill="none" stroke="${stroke}" stroke-width="1.5" stroke-linejoin="round"/>
  </svg>`;
}

function DetailList({ label, items }: { label: string; items: string[] }) {
  if (!items || items.length === 0) return null;
  return (
    <div>
      <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1.5">
        {label}
      </p>
      <ul className="space-y-1">
        {items.map((s, i) => (
          <li key={i} className="text-xs text-foreground leading-relaxed flex gap-1.5">
            <span className="text-muted-foreground mt-0.5">·</span>
            <span>{s}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ─── Inline Extract Panel ───────────────────────────────────────────────────
// IMPROVE-2 (Task 2): exported so the slim IdeasPage.tsx can reuse the same
// extract-from-URL/clipboard flow without duplicating 170+ lines of code.
export function ExtractPanel({
  onClose,
  onExtracted,
}: {
  onClose: () => void;
  onExtracted: (ideas: ExtractedIdeaLLM[]) => void;
}) {
  const [title, setTitle] = useState("");
  const [sourceName, setSourceName] = useState("");
  const [contentText, setContentText] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ExtractedIdeaLLM[] | null>(null);

  async function run() {
    if (contentText.trim().length < 50) {
      setError("content_text must be at least 50 characters");
      return;
    }
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const res = await fetch("/api/quant-mind/extract-ideas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          source_name: sourceName.trim(),
          content_text: contentText,
        }),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody?.error || `API ${res.status}`);
      }
      const data = await res.json();
      const ideas: ExtractedIdeaLLM[] = Array.isArray(data.ideas) ? data.ideas : [];
      setResult(ideas);
      onExtracted(ideas);
    } catch (e: unknown) {
      setError((e instanceof Error ? e.message : String(e)) || "Failed to extract ideas");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="border border-border bg-card p-4 mb-4">
      <div className="flex items-center justify-between mb-3">
        <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
          Large Language Model Idea Extraction
        </p>
        <button
          onClick={onClose}
          className="text-[11px] text-muted-foreground hover:text-foreground transition-colors"
        >
          Close
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
        <div>
          <label className="block text-[10px] uppercase tracking-widest text-muted-foreground mb-1">
            Title
          </label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Article title"
            className="w-full border border-border bg-background px-2 py-1.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-foreground"
            disabled={loading}
          />
        </div>
        <div>
          <label className="block text-[10px] uppercase tracking-widest text-muted-foreground mb-1">
            Source name
          </label>
          <input
            type="text"
            value={sourceName}
            onChange={(e) => setSourceName(e.target.value)}
            placeholder="e.g. Concretum Group"
            className="w-full border border-border bg-background px-2 py-1.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-foreground"
            disabled={loading}
          />
        </div>
      </div>

      <div className="mb-3">
        <label className="block text-[10px] uppercase tracking-widest text-muted-foreground mb-1">
          Content text
        </label>
        <textarea
          value={contentText}
          onChange={(e) => setContentText(e.target.value)}
          rows={5}
          placeholder="Paste article content here (min 50 chars)…"
          className="w-full border border-border bg-background px-2 py-1.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-foreground resize-y font-serif"
          disabled={loading}
        />
        <p className="text-[10px] text-muted-foreground mt-1 font-tabular">
          {contentText.length} chars
        </p>
      </div>

      <div className="flex items-center gap-3 flex-wrap">
        <button
          onClick={run}
          disabled={loading}
          className={cn(
            "inline-flex items-center gap-2 px-4 py-1.5 border text-sm font-medium transition-colors",
            loading
              ? "border-border text-muted-foreground cursor-wait"
              : "border-foreground bg-foreground text-background hover:opacity-90"
          )}
        >
          {loading ? (
            <>
              <Loader2 size={14} className="animate-spin" />
              Extracting…
            </>
          ) : (
            <>
              <Sparkles size={14} />
              Run Large Language Model Extraction
            </>
          )}
        </button>
        <span className="text-[11px] text-muted-foreground">
          Powered by z-ai-web-dev-sdk (backend only)
        </span>
      </div>

      {error && (
        <div className="mt-3 border border-destructive/40 bg-destructive/5 p-3">
          <p className="text-xs text-foreground">Extraction failed</p>
          <p className="text-xs text-muted-foreground mt-1 break-words">{error}</p>
        </div>
      )}

      {result && !error && (
        <div className="mt-4 border-t border-border pt-3">
          <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-2">
            Extracted ideas · <span className="font-tabular">{result.length}</span>
          </p>
          {result.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No backtestable ideas found in the provided content.
            </p>
          ) : (
            <div className="border border-border bg-background">
              {result.map((idea, i) => (
                <IdeaCard
                  key={`llm-${i}`}
                  idea={{ ...idea, _origin: "llm" } as UnifiedIdea}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Page ───────────────────────────────────────────────────────────────────
export interface IdeasResponse {
  ideas: QmTradingIdea[];
  total: number;
  _source: "sample";
}

export function confidenceBucket(c: number): "high" | "med" | "low" {
  if (c > 0.7) return "high";
  if (c >= 0.4) return "med";
  return "low";
}

// IMPROVE-2 (Task 2): renamed from `IdeasPage` to `IdeasPageImpl` so the slim
// compose file IdeasPage.tsx can re-export a different (slim) `IdeasPage`
// component that uses the new IdeaFilters sidebar. The implementation here
// is unchanged.
export function IdeasPageImpl() {
  const [ideas, setIdeas] = useState<QmTradingIdea[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dataSource, setDataSource] = useState<"sample" | "live" | null>(null);

  const [ideaType, setIdeaType] = useState<"all" | IdeaType>("all");
  const [confidence, setConfidence] = useState<ConfidenceFilter>("all");
  const [backtest, setBacktest] = useState<BacktestFilter>("all");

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

  const filtered = useMemo(() => {
    return ideas.filter((i) => {
      if (ideaType !== "all" && i.idea_type !== ideaType) return false;
      if (confidence !== "all" && confidenceBucket(i.confidence ?? 0) !== confidence) return false;
      if (backtest !== "all" && i.backtest_status !== backtest) return false;
      return true;
    });
  }, [ideas, ideaType, confidence, backtest]);

  return (
    <div className="p-6 max-w-4xl">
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

      {/* Filter row + extract toggle */}
      <div className="flex flex-col gap-2 mb-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1">
            {IDEA_TYPE_FILTERS.map((chip) => (
              <Chip
                key={chip.id}
                active={ideaType === chip.id}
                onClick={() => setIdeaType(chip.id)}
              >
                {chip.label}
              </Chip>
            ))}
          </div>
          <div className="flex items-center gap-2">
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
                {
                  label: "Ideas as CSV",
                  format: "csv",
                  type: "ideas",
                },
                {
                  label: "Ideas as JSON",
                  format: "json",
                  type: "ideas",
                },
                {
                  label: "Backtests as CSV",
                  format: "csv",
                  type: "backtests",
                },
              ]}
            />
            <button
              onClick={() => setShowExtract((v) => !v)}
              className={cn(
                "inline-flex items-center gap-1.5 text-xs px-3 py-1.5 border transition-colors",
                showExtract
                  ? "border-foreground bg-foreground text-background"
                  : "border-border text-muted-foreground hover:text-foreground hover:border-foreground"
              )}
            >
              <Sparkles size={12} />
              {showExtract ? "Hide Extract" : "Extract Ideas"}
            </button>
          </div>
        </div>

        {/* Confidence row */}
        <div className="flex flex-wrap items-center gap-1">
          <span className="text-[10px] uppercase tracking-widest text-muted-foreground mr-1">
            Confidence
          </span>
          {CONFIDENCE_FILTERS.map((chip) => (
            <Chip
              key={chip.id}
              active={confidence === chip.id}
              onClick={() => setConfidence(chip.id)}
            >
              {chip.label}
            </Chip>
          ))}
        </div>

        {/* Backtest status row */}
        <div className="flex flex-wrap items-center gap-1">
          <span className="text-[10px] uppercase tracking-widest text-muted-foreground mr-1">
            Backtest
          </span>
          {BACKTEST_FILTERS.map((chip) => (
            <Chip
              key={chip.id}
              active={backtest === chip.id}
              onClick={() => setBacktest(chip.id)}
            >
              {chip.label}
            </Chip>
          ))}
        </div>
      </div>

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
        <div className="mb-4">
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
                            : it
                        )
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
  );
}

export default IdeasPageImpl;
