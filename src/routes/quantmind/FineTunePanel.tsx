"use client";

// ─────────────────────────────────────────────────────────────────────────────
// FineTunePanel — the "Fine-tune & Re-run" piece of the self-improving quant
// loop. Lives inside the BacktestPanel on the IdeasPage, right after
// <AdvancedAnalysisPanel />. Only renders when the latest backtest verdict is
// "failed" or "error" — passed backtests don't need post-mortem.
//
// Flow:
//   1. User clicks "🧠 Fine-tune & Re-run" header → panel expands.
//   2. User clicks "Run fine-tune analysis" → POST /api/quant-mind/ideas/[id]/fine-tune
//      (with x-qm-client-id so the realtime-svc streams fine-tune:* progress).
//   3. Server: resolves idea + latest backtest, categorizes failure mode,
//      finds similar past hypotheses (the "memory"), calls Gemini for a
//      structured FineTuneSuggestion, persists the lesson.
//   4. UI renders 4 sections: Diagnosis / Suggested changes / Similar past
//      hypotheses / Recommendation + action.
//   5. User clicks "Apply & Re-run" → POST /api/quant-mind/ideas/[id]/fine-tune/apply
//      with the suggestion object. Server applies the suggestion to the
//      config, re-runs the backtest, persists the new run, records a
//      structural lesson for the re-run.
//   6. UI calls onApplied(newRun) so the parent BacktestPanel refreshes its
//      run state — the new verdict + metrics + equity curve render in place.
//
// Wire shape mirrors the API contracts in:
//   src/app/api/quant-mind/ideas/[id]/fine-tune/route.ts
//   src/app/api/quant-mind/ideas/[id]/fine-tune/apply/route.ts
//   src/lib/quant-mind/fine-tune-engine.ts
//   src/lib/quant-mind/hypothesis-graph.ts
// ─────────────────────────────────────────────────────────────────────────────

import { useEffect, useMemo, useState } from "react";
import {
  Brain,
  Loader2,
  ChevronDown,
  AlertCircle,
  Info,
  CheckCircle2,
  Sparkles,
  ArrowRight,
  AlertTriangle,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useRealtimeClient } from "@/hooks/useRealtimeClient";
import {
  useRealtimeProgress,
  type RealtimeEvent,
} from "@/hooks/useRealtimeProgress";
import type { BacktestRun } from "@/routes/quantmind/IdeasPage";

// ── Wire types (mirror the server-side FineTuneSuggestion + helpers) ────────

interface ParamTweak {
  param: string;
  from: number;
  to: number;
  reason: string;
}
interface RegimeFilter {
  onlyTradeIn: string[];
  reason: string;
}
interface AlternativeStrategy {
  strategyId: string;
  reason: string;
}
type FineTuneRecommendation =
  | "tweak_and_retry"
  | "try_alternative"
  | "regime_filter"
  | "abandon";

interface FineTuneSuggestion {
  diagnosis: string;
  paramTweaks: ParamTweak[];
  regimeFilter?: RegimeFilter | null;
  alternativeStrategy?: AlternativeStrategy | null;
  recommendation: FineTuneRecommendation;
  similarPastCount: number;
  similarPastVerdicts: string[];
  confidence: number;
  lessonText?: string;
}

type FailureMode =
  | "too_few_trades"
  | "low_sharpe"
  | "high_drawdown"
  | "negative_return"
  | "low_winrate"
  | "insufficient_data"
  | "engine_error"
  | "passed"
  | string;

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

interface FineTuneResponse {
  ideaId: string;
  backtestId: string;
  lessonId: string;
  lessonText: string;
  suggestion: FineTuneSuggestion;
  similarHistory: SimilarHypothesis[];
  failureMode: FailureMode;
  failureModeDetail: string;
  fingerprint: string;
  modelUsed: string;
}

interface ApplyResponse extends BacktestRun {
  appliedNotes: string[];
  previousVerdict: "passed" | "failed" | "error";
  improved: boolean;
}

// ── Color maps ──────────────────────────────────────────────────────────────
// Border-only badges matching the existing IdeasPage visual language.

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

const RECOMMENDATION_COLOR: Record<FineTuneRecommendation, string> = {
  tweak_and_retry:
    "border-emerald-500/40 text-emerald-600 dark:text-emerald-400 bg-emerald-500/5",
  try_alternative:
    "border-sky-500/40 text-sky-600 dark:text-sky-400 bg-sky-500/5",
  regime_filter:
    "border-amber-500/40 text-amber-600 dark:text-amber-400 bg-amber-500/5",
  abandon: "border-rose-500/40 text-rose-600 dark:text-rose-400 bg-rose-500/5",
};

const RECOMMENDATION_LABEL: Record<FineTuneRecommendation, string> = {
  tweak_and_retry: "Tweak & Retry",
  try_alternative: "Try Alternative",
  regime_filter: "Regime Filter (advisory)",
  abandon: "⚠ Abandon",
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

// ── Small badge components ───────────────────────────────────────────────────

function FailureModeBadge({ mode }: { mode: FailureMode }) {
  const cls = FAILURE_MODE_COLOR[mode] ?? "border-border text-muted-foreground";
  const label = FAILURE_MODE_LABEL[mode] ?? String(mode);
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

function RecommendationBadge({
  recommendation,
}: {
  recommendation: FineTuneRecommendation;
}) {
  const cls = RECOMMENDATION_COLOR[recommendation];
  const label = RECOMMENDATION_LABEL[recommendation];
  return (
    <span
      className={cn(
        "inline-flex items-center px-2 py-0.5 text-[10px] uppercase tracking-wider border",
        cls
      )}
    >
      {label}
    </span>
  );
}

function ConfidenceBar({ value }: { value: number }) {
  const pct = Math.max(0, Math.min(1, value)) * 100;
  const colorCls =
    pct >= 70
      ? "bg-emerald-500/80"
      : pct >= 40
        ? "bg-amber-500/80"
        : "bg-rose-500/80";
  return (
    <div className="flex items-center gap-2 mt-1.5">
      <span className="text-[10px] uppercase tracking-widest text-muted-foreground shrink-0">
        Confidence
      </span>
      <div className="flex-1 h-1.5 border border-border bg-background relative overflow-hidden">
        <div
          className={cn("h-full transition-all", colorCls)}
          style={{ width: `${Math.max(pct, 2)}%` }}
        />
      </div>
      <span className="text-[10px] font-tabular text-muted-foreground w-8 text-right">
        {pct.toFixed(0)}%
      </span>
    </div>
  );
}

// ── Similar hypothesis row (used in Section C) ──────────────────────────────

function SimilarHypothesisRow({ h }: { h: SimilarHypothesis }) {
  return (
    <div className="flex items-start gap-2 py-1.5 border-b border-border/60 last:border-b-0">
      <VerdictBadge verdict={h.verdict} />
      <div className="flex-1 min-w-0">
        <p className="text-[11px] text-foreground truncate" title={h.ideaTitle}>
          {h.ideaTitle || "(untitled)"}
        </p>
        <div className="flex items-center gap-1.5 flex-wrap mt-0.5 text-[10px] text-muted-foreground">
          <FailureModeBadge mode={h.failureMode} />
          <span className="font-tabular">
            Sharpe {h.sharpeRatio.toFixed(2)}
          </span>
          <span className="font-tabular">
            DD {(h.maxDrawdown * 100).toFixed(1)}%
          </span>
          <span className="font-tabular">{h.totalTrades} trades</span>
        </div>
        {h.lessonText && (
          <p className="text-[10px] text-muted-foreground italic mt-1 line-clamp-2 break-words">
            “{h.lessonText}”
          </p>
        )}
      </div>
    </div>
  );
}

// ── Main panel ──────────────────────────────────────────────────────────────

interface FineTunePanelProps {
  ideaId: string;
  run: BacktestRun;
  onApplied?: (newRun: BacktestRun) => void;
}

export function FineTunePanel({ ideaId, run, onApplied }: FineTunePanelProps) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<FineTuneResponse | null>(null);

  // Apply state — separate from the analysis loading so the user can see the
  // suggestion while the re-run is in flight.
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [applied, setApplied] = useState<ApplyResponse | null>(null);

  // ── Realtime progress (socket.io via gateway → port 3030) ───────────────
  // Subscribe to fine-tune:* events. We filter to events whose payload.ideaId
  // matches THIS panel's ideaId so multiple panels open at once don't cross-
  // pollinate.
  const { clientId } = useRealtimeClient();
  const allEvents = useRealtimeProgress(clientId, [
    "fine-tune:start",
    "fine-tune:analyzing",
    "fine-tune:llm-call",
    "fine-tune:complete",
    "fine-tune:error",
    "fine-tune:apply-start",
    "fine-tune:rerun",
    "fine-tune:apply-complete",
  ]);

  const myEvents = useMemo(() => {
    return allEvents.filter((ev) => {
      const payload = ev.data as { ideaId?: string } | null;
      return payload?.ideaId === ideaId;
    });
  }, [allEvents, ideaId]);

  // Surface realtime errors immediately (they arrive before the HTTP 5xx).
  useEffect(() => {
    if (myEvents.length === 0) return;
    const last = myEvents[myEvents.length - 1];
    if (last.event === "fine-tune:error") {
      const errMsg =
        (last.data as { error?: string } | null)?.error ||
        "Fine-tune analysis failed";
      setError(errMsg);
      setLoading(false);
    }
  }, [myEvents]);

  // Reset state when the underlying run changes (e.g. parent re-rendered
  // after a different backtest was loaded, or after a successful apply that
  // produced a new run — the old suggestion no longer applies).
  const runKey = run.persistedId ?? run.runAt;
  useEffect(() => {
    setResult(null);
    setError(null);
    setApplied(null);
    setApplyError(null);
  }, [runKey]);

  // ── Run analysis ────────────────────────────────────────────────────────
  async function runAnalysis() {
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const res = await fetch(
        `/api/quant-mind/ideas/${encodeURIComponent(ideaId)}/fine-tune`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(clientId ? { "x-qm-client-id": clientId } : {}),
          },
        }
      );
      const body = (await res.json().catch(() => ({}))) as
        | FineTuneResponse
        | { error?: string };
      if (!res.ok) {
        const msg =
          (body as { error?: string }).error ?? `API ${res.status}`;
        // 502 = LLM call failed (commonly GEMINI_API_KEY missing in sandbox).
        // Surface a more actionable message.
        if (res.status === 502) {
          throw new Error(
            `LLM call failed: ${msg}. Ensure GEMINI_API_KEY is set in your .env`
          );
        }
        throw new Error(msg);
      }
      setResult(body as FineTuneResponse);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg);
    } finally {
      setLoading(false);
    }
  }

  // ── Apply suggestion ────────────────────────────────────────────────────
  async function applySuggestion() {
    if (!result?.suggestion) return;
    setApplying(true);
    setApplyError(null);
    try {
      const res = await fetch(
        `/api/quant-mind/ideas/${encodeURIComponent(ideaId)}/fine-tune/apply`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(clientId ? { "x-qm-client-id": clientId } : {}),
          },
          body: JSON.stringify({ suggestion: result.suggestion }),
        }
      );
      const body = (await res.json().catch(() => ({}))) as
        | ApplyResponse
        | { error?: string };
      if (!res.ok) {
        const msg =
          (body as { error?: string }).error ?? `API ${res.status}`;
        // 409 = abandon — the engine refuses to re-run. Surface the message
        // but don't blow away the suggestion view.
        if (res.status === 409) {
          setApplyError(
            "The engine recommends abandoning this hypothesis. Config returned unchanged."
          );
          setApplying(false);
          return;
        }
        throw new Error(msg);
      }
      const r = body as ApplyResponse;
      setApplied(r);
      // Notify the parent so its BacktestResultView refreshes with the new
      // run (verdict, metrics, equity curve).
      onApplied?.(r);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      setApplyError(msg);
    } finally {
      setApplying(false);
    }
  }

  // ── Render ──────────────────────────────────────────────────────────────

  const suggestion = result?.suggestion;
  const isAbandon = suggestion?.recommendation === "abandon";

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="mt-3 border border-border">
      <CollapsibleTrigger asChild>
        <button
          type="button"
          className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px] border-b border-border bg-muted/30 hover:bg-muted/60 transition-colors"
        >
          <span className="flex items-center gap-1.5 text-muted-foreground uppercase tracking-widest">
            <Brain size={12} />
            🧠 Fine-tune &amp; Re-run
          </span>
          <span className="flex items-center gap-2">
            {result && !loading && (
              <RecommendationBadge recommendation={result.suggestion.recommendation} />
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
          {/* ── Action row: Run / Re-run analysis ─────────────────────────── */}
          {!result && !loading && !error && (
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <p className="text-[11px] text-muted-foreground max-w-[28rem]">
                Have a large language model read the autopsy, diagnose why it failed, and
                propose concrete parameter tweaks (or an alternative strategy,
                regime filter, or “abandon”). The lesson persists so the next
                idea doesn&apos;t repeat the same mistake.
              </p>
              <button
                type="button"
                onClick={() => void runAnalysis()}
                className={cn(
                  "inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] border transition-colors shrink-0",
                  "border-foreground bg-foreground text-background hover:opacity-90"
                )}
              >
                <Sparkles size={12} />
                Run fine-tune analysis
              </button>
            </div>
          )}

          {/* ── Loading state ─────────────────────────────────────────────── */}
          {loading && (
            <div className="flex items-center gap-2 text-[11px] text-muted-foreground py-3">
              <Loader2 size={14} className="animate-spin" />
              <span>Analyzing autopsy…</span>
              {myEvents.length > 0 && (
                <span className="text-[10px] text-muted-foreground/70 ml-1">
                  ({describeLatestEvent(myEvents[myEvents.length - 1])})
                </span>
              )}
            </div>
          )}

          {/* ── Error state ───────────────────────────────────────────────── */}
          {error && !loading && (
            <div className="flex items-start gap-2 text-[11px] text-rose-600 dark:text-rose-400 border border-rose-500/30 bg-rose-500/5 p-2">
              <AlertCircle size={14} className="mt-0.5 shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="break-words">{error}</p>
                <button
                  type="button"
                  onClick={() => void runAnalysis()}
                  className="mt-1.5 text-[10px] underline decoration-dotted hover:text-rose-700 dark:hover:text-rose-300"
                >
                  Retry analysis
                </button>
              </div>
            </div>
          )}

          {/* ── Result sections ───────────────────────────────────────────── */}
          {result && !loading && suggestion && (
            <>
              {/* Section A — Diagnosis */}
              <section className="border-l-2 border-amber-500 pl-3 py-1">
                <div className="flex items-center gap-2 flex-wrap mb-1">
                  <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
                    Diagnosis
                  </p>
                  <FailureModeBadge mode={result.failureMode} />
                  <span className="text-[10px] text-muted-foreground font-serif">
                    {result.fingerprint}
                  </span>
                  {result.modelUsed && (
                    <span className="text-[10px] text-muted-foreground/70">
                      · {result.modelUsed}
                    </span>
                  )}
                </div>
                {result.failureModeDetail && (
                  <p className="text-[11px] text-muted-foreground mb-1.5">
                    {result.failureModeDetail}
                  </p>
                )}
                <p className="text-xs text-foreground leading-relaxed">
                  {suggestion.diagnosis}
                </p>
                {result.lessonText && (
                  <blockquote className="mt-2 pl-2 border-l border-border text-[11px] text-muted-foreground italic">
                    {result.lessonText}
                  </blockquote>
                )}
                <ConfidenceBar value={suggestion.confidence} />
              </section>

              {/* Section B — Suggested changes */}
              {(suggestion.paramTweaks.length > 0 ||
                suggestion.alternativeStrategy) && (
                <section>
                  <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1.5">
                    Suggested changes
                  </p>

                  {/* Alternative strategy swap */}
                  {suggestion.alternativeStrategy && (
                    <div className="border border-sky-500/40 bg-sky-500/5 p-2 mb-2">
                      <div className="flex items-center gap-1.5 text-[11px] text-sky-700 dark:text-sky-300">
                        <ArrowRight size={12} className="shrink-0" />
                        <span className="font-medium">
                          Swap strategy → {suggestion.alternativeStrategy.strategyId}
                        </span>
                      </div>
                      <p className="text-[11px] text-muted-foreground mt-1 break-words">
                        {suggestion.alternativeStrategy.reason}
                      </p>
                    </div>
                  )}

                  {/* Param tweaks table */}
                  {suggestion.paramTweaks.length > 0 && (
                    <div className="border border-border">
                      <Table>
                        <TableHeader>
                          <TableRow className="bg-muted/30 hover:bg-muted/30">
                            <TableHead className="h-7 text-[10px] uppercase tracking-widest text-muted-foreground">
                              Param
                            </TableHead>
                            <TableHead className="h-7 text-right text-[10px] uppercase tracking-widest text-muted-foreground">
                              From
                            </TableHead>
                            <TableHead className="h-7 text-right text-[10px] uppercase tracking-widest text-muted-foreground">
                              To
                            </TableHead>
                            <TableHead className="h-7 text-[10px] uppercase tracking-widest text-muted-foreground">
                              Reason
                            </TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {suggestion.paramTweaks.map((t, i) => (
                            <TableRow key={`${t.param}-${i}`}>
                              <TableCell className="py-1.5 text-[11px] font-serif text-foreground">
                                {t.param}
                              </TableCell>
                              <TableCell className="py-1.5 text-[11px] font-tabular text-muted-foreground text-right">
                                {formatTweakValue(t.from)}
                              </TableCell>
                              <TableCell className="py-1.5 text-[11px] font-tabular text-foreground text-right">
                                {formatTweakValue(t.to)}
                              </TableCell>
                              <TableCell className="py-1.5 text-[11px] text-muted-foreground">
                                {t.reason}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )}

                  {/* Regime filter (advisory) */}
                  {suggestion.regimeFilter && (
                    <div className="flex items-start gap-1.5 mt-2 text-[11px] text-muted-foreground">
                      <Info size={12} className="mt-0.5 shrink-0 text-amber-500" />
                      <p className="break-words">
                        Advisory regime filter: only trade in{" "}
                        <span className="font-medium text-foreground">
                          {suggestion.regimeFilter.onlyTradeIn.join(", ")}
                        </span>
                        . {suggestion.regimeFilter.reason}
                      </p>
                    </div>
                  )}
                </section>
              )}

              {/* Section C — Similar past hypotheses */}
              {result.similarHistory.length > 0 && (
                <section>
                  <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1.5">
                    Similar past hypotheses ({result.similarHistory.length})
                  </p>
                  <div className="border border-border bg-muted/20 px-2 max-h-48 overflow-y-auto">
                    {result.similarHistory.map((h) => (
                      <SimilarHypothesisRow key={h.id} h={h} />
                    ))}
                  </div>
                  {suggestion.similarPastVerdicts.length > 0 && (
                    <p className="text-[10px] text-muted-foreground/70 mt-1">
                      Past verdicts:{" "}
                      <span className="font-serif">
                        {suggestion.similarPastVerdicts.join(", ")}
                      </span>
                    </p>
                  )}
                </section>
              )}

              {/* Section D — Recommendation + action */}
              <section className="border-t border-border pt-3 space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] uppercase tracking-widest text-muted-foreground">
                      Recommendation
                    </span>
                    <RecommendationBadge
                      recommendation={suggestion.recommendation}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => void applySuggestion()}
                    disabled={isAbandon || applying}
                    className={cn(
                      "inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] border transition-colors",
                      isAbandon
                        ? "border-border text-muted-foreground cursor-not-allowed opacity-60"
                        : applying
                          ? "border-border text-muted-foreground cursor-wait"
                          : "border-foreground bg-foreground text-background hover:opacity-90"
                    )}
                  >
                    {applying ? (
                      <>
                        <Loader2 size={12} className="animate-spin" />
                        Re-running with fine-tuned config…
                      </>
                    ) : (
                      <>
                        <Sparkles size={12} />
                        Apply &amp; Re-run
                      </>
                    )}
                  </button>
                </div>

                {/* Apply error (e.g. 409 abandon) */}
                {applyError && (
                  <div className="flex items-start gap-2 text-[11px] text-rose-600 dark:text-rose-400 border border-rose-500/30 bg-rose-500/5 p-2">
                    <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                    <span className="break-words">{applyError}</span>
                  </div>
                )}

                {/* Applied result */}
                {applied && (
                  <div className="border border-border bg-muted/30 p-2 space-y-1.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <CheckCircle2 size={12} className="text-emerald-500 shrink-0" />
                      <span className="text-[10px] uppercase tracking-widest text-muted-foreground">
                        Re-run complete
                      </span>
                      <VerdictBadge verdict={applied.verdict} />
                      {applied.improved && (
                        <span className="inline-flex items-center px-1.5 py-0.5 text-[10px] uppercase tracking-wider border border-emerald-500/40 text-emerald-600 dark:text-emerald-400 bg-emerald-500/10">
                          ↑ Improved
                        </span>
                      )}
                      <span className="text-[10px] text-muted-foreground">
                        previous:{" "}
                        <VerdictBadge verdict={applied.previousVerdict} />
                      </span>
                    </div>
                    {applied.appliedNotes.length > 0 && (
                      <ul className="text-[11px] text-muted-foreground space-y-0.5 mt-1">
                        {applied.appliedNotes.map((n, i) => (
                          <li key={i} className="flex items-start gap-1.5">
                            <span className="text-muted-foreground/50 mt-0.5">
                              •
                            </span>
                            <span className="break-words">{n}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function formatTweakValue(v: number): string {
  if (Number.isInteger(v)) return String(v);
  // Up to 4 decimal places, strip trailing zeros.
  return v.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
}

function describeLatestEvent(ev: RealtimeEvent): string {
  switch (ev.event) {
    case "fine-tune:start":
      return "starting…";
    case "fine-tune:analyzing":
      return "reading autopsy…";
    case "fine-tune:llm-call":
      return "calling large language model…";
    case "fine-tune:complete":
      return "done";
    case "fine-tune:error":
      return "error";
    case "fine-tune:apply-start":
      return "applying…";
    case "fine-tune:rerun":
      return "re-running engine…";
    case "fine-tune:apply-complete":
      return "re-run complete";
    default:
      return ev.event.replace(/^fine-tune:/, "");
  }
}
