"use client";

// ═══════════════════════════════════════════════════════════════════════════
// RunConsole — RUN ALL control + individual pipeline buttons
// ═══════════════════════════════════════════════════════════════════════════
// Refactored to consume the global useRunConsoleStore (src/lib/run-console-store.ts)
// so the RUN ALL SSE stream + per-step progress survives navigation away from
// the Hub page. The store owns the AbortController + the fetch reader loop;
// this component just subscribes + renders. When the user navigates away
// mid-run, the fetch keeps streaming into the store; when they come back,
// the component re-mounts and sees the live progress.
// ═══════════════════════════════════════════════════════════════════════════

import { useEffect } from "react";
import {
  Activity,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Loader2,
  Play,
  XCircle,
  Zap,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useToast } from "@/hooks/use-toast";
import type { ProjectId } from "@/types";
import {
  useRunConsoleStore,
  registerToast,
  registerOnDone,
  RUN_STEP_ORDER,
  RUN_STEP_TARGETS,
  fmtDuration,
  type WorkspaceId,
  type StepStatus,
} from "@/lib/run-console-store";

// ─── Constants (local to the component) ────────────────────────────────────

const INDIVIDUAL_RUNS: Array<{
  id: WorkspaceId;
  label: string;
  durationLabel: string;
  endpoint: string;
  body: Record<string, unknown>;
}> = [
  { id: "quantmacro", label: "Run Macro", durationLabel: "~5s", endpoint: "/api/quant-macro/run-macro", body: {} },
  { id: "quantmind", label: "Run Mind", durationLabel: "~3–6m", endpoint: "/api/quant-mind/run-pipeline", body: {} },
  { id: "quantloop", label: "Run Loop", durationLabel: "~20s", endpoint: "/api/quant-loop/cycle", body: { dryRun: false } },
];

// ─── Status pill (pepy-tag-* styled) ────────────────────────────────────────

function StatusPill({ status }: { status: StepStatus }) {
  switch (status) {
    case "queued":
      return (
        <span className="pepy-tag">
          <Clock size={11} />
          Queued
        </span>
      );
    case "running":
      return (
        <span className="pepy-tag-orange">
          <Loader2 size={11} className="animate-spin" />
          Running
        </span>
      );
    case "done":
      return (
        <span className="pepy-tag-green">
          <CheckCircle2 size={11} />
          Done
        </span>
      );
    case "failed":
      return (
        <span className="pepy-tag-red">
          <XCircle size={11} />
          Failed
        </span>
      );
  }
}

// ─── Component ─────────────────────────────────────────────────────────────

interface RunConsoleProps {
  onDone: () => void;
  onNavigate: (project: ProjectId, section?: string) => void;
}

export function RunConsole({ onDone, onNavigate }: RunConsoleProps) {
  const { toast } = useToast();

  // Register the toast fn + onDone fn with the store so the SSE reader loop
  // (which lives in the store, not this component) can fire toasts + trigger
  // cache invalidation even when this component is unmounted.
  useEffect(() => {
    registerToast(toast);
    return () => registerToast(null);
  }, [toast]);

  useEffect(() => {
    registerOnDone(onDone);
    return () => registerOnDone(null);
  }, [onDone]);

  // Drain any pendingDone (a run that completed while we were unmounted).
  useEffect(() => {
    useRunConsoleStore.getState().drainPendingDone();
  }, []);

  // Subscribe to store state.
  const running = useRunConsoleStore((s) => s.running);
  const expanded = useRunConsoleStore((s) => s.expanded);
  const steps = useRunConsoleStore((s) => s.steps);
  const summary = useRunConsoleStore((s) => s.summary);
  const runAllError = useRunConsoleStore((s) => s.runAllError);
  const individual = useRunConsoleStore((s) => s.individual);
  const startRunAll = useRunConsoleStore((s) => s.startRunAll);
  const cancelRunAll = useRunConsoleStore((s) => s.cancelRunAll);
  const runIndividual = useRunConsoleStore((s) => s.runIndividual);
  const setExpanded = useRunConsoleStore((s) => s.setExpanded);

  const doneCount = RUN_STEP_ORDER.filter((id) => steps[id].status === "done").length;
  const failedCount = RUN_STEP_ORDER.filter((id) => steps[id].status === "failed").length;
  const hasResults = summary !== null || doneCount > 0 || failedCount > 0;
  const anyIndividualRunning = Object.values(individual).some((s) => s.running);

  // ── Render ──────────────────────────────────────────────────────────────
  return (
    <div className="space-y-2">
      {/* 2×2 grid: RUN ALL | RUN MACRO / RUN MIND | RUN LOOP */}
      <div className="grid grid-cols-2 gap-2">
        <button onClick={startRunAll} disabled={running || anyIndividualRunning} className={cn("pepy-btn-primary", (running || anyIndividualRunning) && "opacity-60 cursor-not-allowed")} style={{ height: "2.5rem" }} title="Run QuantMacro + QuantMind + QuantLoop pipelines">
          {running ? <Loader2 size={12} className="animate-spin" /> : <Zap size={12} />}
          <span>Run All</span>
          <span className="pepy-label opacity-70 ml-1">~3–8 MIN</span>
        </button>
        {(() => { const run = INDIVIDUAL_RUNS[0]; const state = individual[run.id]; const isRunning = state.running; return (
        <button onClick={() => runIndividual(run)} disabled={running || anyIndividualRunning} className={cn("pepy-btn-outline", isRunning && "border-[var(--stem)] text-[var(--stem)]", state.status === "done" && "border-[var(--stem)]", state.status === "failed" && "border-[var(--loss)] text-[var(--loss)]", (running || (anyIndividualRunning && !isRunning)) && "opacity-60 cursor-not-allowed")} style={{ height: "2.5rem" }} title={`${run.label} — ${run.durationLabel}`}>
          {isRunning ? <Loader2 size={11} className="animate-spin" /> : state.status === "done" ? <CheckCircle2 size={11} /> : state.status === "failed" ? <XCircle size={11} /> : <Play size={11} />}
          <span>{run.label}</span><span className="pepy-label opacity-70 ml-1">{run.durationLabel}</span>
        </button>); })()}
        {(() => { const run = INDIVIDUAL_RUNS[1]; const state = individual[run.id]; const isRunning = state.running; return (
        <button onClick={() => runIndividual(run)} disabled={running || anyIndividualRunning} className={cn("pepy-btn-outline", isRunning && "border-[var(--stem)] text-[var(--stem)]", state.status === "done" && "border-[var(--stem)]", state.status === "failed" && "border-[var(--loss)] text-[var(--loss)]", (running || (anyIndividualRunning && !isRunning)) && "opacity-60 cursor-not-allowed")} style={{ height: "2.5rem" }} title={`${run.label} — ${run.durationLabel}`}>
          {isRunning ? <Loader2 size={11} className="animate-spin" /> : state.status === "done" ? <CheckCircle2 size={11} /> : state.status === "failed" ? <XCircle size={11} /> : <Play size={11} />}
          <span>{run.label}</span><span className="pepy-label opacity-70 ml-1">{run.durationLabel}</span>
        </button>); })()}
        {(() => { const run = INDIVIDUAL_RUNS[2]; const state = individual[run.id]; const isRunning = state.running; return (
        <button onClick={() => runIndividual(run)} disabled={running || anyIndividualRunning} className={cn("pepy-btn-outline", isRunning && "border-[var(--stem)] text-[var(--stem)]", state.status === "done" && "border-[var(--stem)]", state.status === "failed" && "border-[var(--loss)] text-[var(--loss)]", (running || (anyIndividualRunning && !isRunning)) && "opacity-60 cursor-not-allowed")} style={{ height: "2.5rem" }} title={`${run.label} — ${run.durationLabel}`}>
          {isRunning ? <Loader2 size={11} className="animate-spin" /> : state.status === "done" ? <CheckCircle2 size={11} /> : state.status === "failed" ? <XCircle size={11} /> : <Play size={11} />}
          <span>{run.label}</span><span className="pepy-label opacity-70 ml-1">{run.durationLabel}</span>
        </button>); })()}
      </div>
      <button onClick={() => runIndividual({ id: "quantmacro" as WorkspaceId, label: "AI Brief", durationLabel: "~15s", endpoint: "/api/quant-macro/ai-brief", body: {} })} disabled={running || anyIndividualRunning} className={cn("pepy-btn-outline w-full", (running || anyIndividualRunning) && "opacity-60 cursor-not-allowed")} style={{ height: "2.5rem" }} title="Generate AI Briefing — ~15s">
        <Zap size={11} /><span>AI Brief</span><span className="pepy-label opacity-70 ml-1">~15s</span>
      </button>
      {running && (<button onClick={cancelRunAll} className="pepy-btn-ghost w-full" style={{ height: "2rem" }}>Cancel</button>)}
      {hasResults && !running && (<button onClick={() => setExpanded(!expanded)} className="pepy-btn-ghost w-full" style={{ height: "2rem" }}>{summary ? <span className="pepy-value tabular-nums">{summary.okCount}/{RUN_STEP_ORDER.length}</span> : null}{expanded ? <ChevronUp size={11} /> : <ChevronDown size={11} />}</button>)}

{/* Expanded RUN ALL run log */}
      {expanded && (
        <div className="rounded-lg border border-[var(--rule)] bg-[var(--paper)] overflow-hidden">
          <div className="flex items-center justify-between px-3 py-2 border-b border-[var(--rule)] bg-[var(--paper-2)]">
            <div className="flex items-center gap-2 pepy-label">
              <Activity size={12} />
              Pipeline Run Log
            </div>
            {summary && (
              <div className="flex items-center gap-3 pepy-value tabular-nums text-[11px]">
                <span className="text-[var(--ink-2)]">{summary.message}</span>
                <span className="text-[var(--ink-2)]">·</span>
                <span className="text-[var(--ink-2)]">{fmtDuration(summary.totalMs)}</span>
              </div>
            )}
          </div>

          <ul className="divide-y divide-[var(--rule)]">
            {RUN_STEP_ORDER.map((id) => {
              const step = steps[id];
              const target = RUN_STEP_TARGETS[id];
              return (
                <li
                  key={id}
                  className="flex items-start gap-3 px-3 py-2.5 hover:bg-[var(--paper-2)] transition-colors"
                >
                  <div className="pt-0.5">
                    <StatusPill status={step.status} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="pepy-value" style={{ fontSize: "13px", fontWeight: 600 }}>
                        {step.label}
                      </span>
                      {step.durationMs != null && (
                        <span className="pepy-label tabular-nums">
                          {fmtDuration(step.durationMs)}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 text-[12px] text-[var(--ink-2)] font-serif break-words">
                      {step.status === "queued"
                        ? "Waiting for previous workspace…"
                        : step.status === "running"
                        ? "Running pipeline…"
                        : step.status === "failed"
                        ? step.error ?? "Pipeline failed"
                        : step.summary?.message ?? "Completed"}
                    </div>
                  </div>
                  {step.status === "done" && (
                    <button
                      onClick={() => onNavigate(target.project, target.section)}
                      className="pepy-btn-ghost shrink-0"
                      style={{ height: "1.75rem", padding: "0 0.75rem", fontSize: "10px" }}
                    >
                      View →
                    </button>
                  )}
                </li>
              );
            })}
          </ul>

          {runAllError && (
            <div className="px-3 py-2 border-t border-[var(--rule)] bg-[var(--loss-bg)] text-[12px] text-[var(--loss)] font-serif">
              {runAllError}
            </div>
          )}

          {summary && !running && (
            <div className="px-3 py-2 border-t border-[var(--rule)] bg-[var(--paper-2)] flex items-center justify-between">
              <span
                className={cn(
                  "pepy-label",
                  summary.failCount > 0 ? "text-[var(--copper)]" : "text-[var(--stem)]"
                )}
                style={{ fontSize: "11px" }}
              >
                {summary.failCount > 0 ? "Partial" : "Success"}
              </span>
              <button
                onClick={startRunAll}
                className="pepy-btn-outline"
                style={{ height: "1.75rem", padding: "0 0.75rem", fontSize: "10px" }}
              >
                <Play size={10} />
                Run Again
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default RunConsole;
