// ═══════════════════════════════════════════════════════════════════════════
// runConsoleStore — global store for the Hub RUN ALL + individual pipeline runs
// ═══════════════════════════════════════════════════════════════════════════
//
// PROBLEM: RunConsole previously held all run state in component-level
// useState + the SSE fetch loop inside a useCallback. When the user navigated
// away from the Hub page (any workspace switch), the RunConsole unmounted →
// the state was lost + the SSE reader's setSteps()/setRunning() calls hit an
// unmounted component. Even though the underlying fetch kept streaming in the
// JS background, the user lost the progress view + saw nothing when they
// navigated back (fresh mount → initialSteps()).
//
// FIX: Move the run state + the SSE fetch loop into this module-level Zustand
// store. The store owns the AbortController + the fetch reader. The
// RunConsole component just subscribes to the store + calls the actions. When
// the component unmounts, the fetch keeps running in the store. When the user
// navigates back, the component re-subscribes and sees the current live state.
//
// The fetch + SSE reader loop lives entirely inside `startRunAll()` — it
// calls `set(...)` (the store's setter) instead of React's setSteps. This
// means the store updates fire on the store, not on a component, so they
// can't be lost to an unmount.
// ═══════════════════════════════════════════════════════════════════════════

import { create } from "zustand";
import type { ProjectId } from "@/types";

// ─── Types ─────────────────────────────────────────────────────────────────

type WorkspaceId = "quantmacro" | "quantmind" | "quantloop";
export type StepStatus = "queued" | "running" | "done" | "failed";

interface StepState {
  status: StepStatus;
  label: string;
  durationMs?: number;
  summary?: { message?: string; [k: string]: unknown };
  error?: string;
}

interface SSEStep {
  workspace: WorkspaceId;
  label?: string;
  status: "running" | "done" | "failed";
  durationMs?: number;
  summary?: { message?: string; [k: string]: unknown };
  error?: string;
}

interface SSEComplete {
  totalMs: number;
  okCount: number;
  failCount: number;
  message: string;
}

interface IndividualRunState {
  running: boolean;
  status: "idle" | "running" | "done" | "failed";
  message?: string;
  durationMs?: number;
}

// ─── Constants ─────────────────────────────────────────────────────────────

const STEP_ORDER: WorkspaceId[] = ["quantmacro", "quantmind", "quantloop"];

const DEFAULT_LABELS: Record<WorkspaceId, string> = {
  quantmacro: "QuantMacro",
  quantmind: "QuantMind",
  quantloop: "QuantLoop",
};

export const RUN_STEP_TARGETS: Record<WorkspaceId, { project: ProjectId; section: string }> = {
  quantmacro: { project: "quantmacro", section: "regime" },
  quantmind: { project: "quantmind", section: "ideas" },
  quantloop: { project: "quantloop", section: "cycle-history" },
};

export const RUN_STEP_ORDER = STEP_ORDER;
export type { WorkspaceId, StepState, IndividualRunState };

function initialSteps(): Record<WorkspaceId, StepState> {
  return {
    quantmacro: { status: "queued", label: DEFAULT_LABELS.quantmacro },
    quantmind: { status: "queued", label: DEFAULT_LABELS.quantmind },
    quantloop: { status: "queued", label: DEFAULT_LABELS.quantloop },
  };
}

// ─── Toast interface (decoupled so the store doesn't import React) ──────────
// The component passes a `toast` function into startRunAll/individual runs.
// This keeps the store framework-agnostic + lets the toast still fire even
// when no RunConsole is mounted (the store keeps a reference to the latest
// toast fn registered via `registerToast`).

type ToastFn = (t: { title: string; description?: string; variant?: "default" | "destructive" }) => void;
let _toast: ToastFn | null = null;
export function registerToast(fn: ToastFn | null) {
  _toast = fn;
}
function toast(t: Parameters<ToastFn>[0]) {
  if (_toast) _toast(t);
}

// ─── Done callback (so the Hub can invalidate react-query) ─────────────────
// Registered by the HubPage; called when any run completes. Lives in the store
// so a run that completes while the user is on another page still triggers
// the cache invalidation when they come back (via a pending-done flag).

type DoneFn = () => void;
let _onDone: DoneFn | null = null;
export function registerOnDone(fn: DoneFn | null) {
  _onDone = fn;
}
function fireOnDone() {
  if (_onDone) _onDone();
}

// ─── Store shape ───────────────────────────────────────────────────────────

interface RunConsoleState {
  // RUN ALL state
  running: boolean;
  expanded: boolean;
  steps: Record<WorkspaceId, StepState>;
  summary: SSEComplete | null;
  runAllError: string | null;
  /** True when a run completed while no RunConsole was mounted — the next
   *  mount should fire onDone() to invalidate the cache. */
  pendingDone: boolean;

  // Individual run state
  individual: Record<WorkspaceId, IndividualRunState>;

  // Actions
  startRunAll: () => Promise<void>;
  cancelRunAll: () => void;
  runIndividual: (run: {
    id: WorkspaceId;
    label: string;
    durationLabel: string;
    endpoint: string;
    body: Record<string, unknown>;
  }) => Promise<void>;
  setExpanded: (e: boolean) => void;
  clearError: () => void;
  /** Called by a freshly-mounted RunConsole to drain any pendingDone. */
  drainPendingDone: () => boolean;
}

// Module-level AbortController — owned by the store, not any component.
let _abort: AbortController | null = null;

export const useRunConsoleStore = create<RunConsoleState>((set, get) => ({
  running: false,
  expanded: false,
  steps: initialSteps(),
  summary: null,
  runAllError: null,
  pendingDone: false,
  individual: {
    quantmacro: { running: false, status: "idle" },
    quantmind: { running: false, status: "idle" },
    quantloop: { running: false, status: "idle" },
  },

  setExpanded: (e) => set({ expanded: e }),
  clearError: () => set({ runAllError: null }),

  drainPendingDone: () => {
    const pd = get().pendingDone;
    if (pd) {
      set({ pendingDone: false });
      fireOnDone();
    }
    return pd;
  },

  startRunAll: async () => {
    if (get().running) return;
    set({
      running: true,
      expanded: true,
      summary: null,
      runAllError: null,
      steps: initialSteps(),
    });

    const ctrl = new AbortController();
    _abort = ctrl;

    try {
      const res = await fetch("/api/hub/run-all", {
        method: "POST",
        signal: ctrl.signal,
        headers: { Accept: "text/event-stream" },
      });

      if (!res.ok || !res.body) {
        let msg = `Request failed (HTTP ${res.status})`;
        try {
          const j = (await res.json()) as { error?: string };
          if (j?.error) msg = j.error;
        } catch {
          /* ignore parse error */
        }
        set({ runAllError: msg, running: false });
        toast({ title: "RUN ALL blocked", description: msg, variant: "destructive" });
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      // The SSE reader loop lives in the store. setSteps → set(...) on the
      // store. This survives any component unmount — the store is module-
      // level singleton state.
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let sep: number;
        while ((sep = buffer.indexOf("\n\n")) !== -1) {
          const rawEvent = buffer.slice(0, sep);
          buffer = buffer.slice(sep + 2);

          let eventName = "message";
          let dataLine = "";
          for (const line of rawEvent.split("\n")) {
            if (line.startsWith("event:")) {
              eventName = line.slice(6).trim();
            } else if (line.startsWith("data:")) {
              dataLine += line.slice(5).trim();
            }
          }
          if (!dataLine) continue;

          try {
            const data = JSON.parse(dataLine);
            if (eventName === "step") {
              const step = data as SSEStep;
              set((s) => ({
                steps: {
                  ...s.steps,
                  [step.workspace]: {
                    status: step.status,
                    label: step.label ?? DEFAULT_LABELS[step.workspace],
                    durationMs: step.durationMs,
                    summary: step.summary,
                    error: step.error,
                  },
                },
              }));
            } else if (eventName === "complete") {
              const c = data as SSEComplete;
              set({ summary: c, running: false });
              toast({
                title: c.failCount > 0 ? "RUN ALL partial" : "RUN ALL complete",
                description: c.message,
                variant: c.failCount > 0 ? "destructive" : "default",
              });
              // If a RunConsole is mounted, it'll fire onDone via the
              // useEffect that calls drainPendingDone. Otherwise mark
              // pendingDone so the next mount drains it.
              if (_onDone) {
                fireOnDone();
              } else {
                set({ pendingDone: true });
              }
            }
          } catch {
            /* skip malformed event */
          }
        }
      }
    } catch (e: unknown) {
      if (e instanceof DOMException && e.name === "AbortError") {
        // user cancelled — keep partial steps visible
      } else {
        const msg = e instanceof Error ? e.message : "Stream failed";
        set({ runAllError: msg, running: false });
        toast({ title: "RUN ALL failed", description: msg, variant: "destructive" });
      }
      set({ running: false });
    } finally {
      _abort = null;
    }
  },

  cancelRunAll: () => {
    _abort?.abort();
    set({ running: false });
  },

  runIndividual: async (run) => {
    set((s) => ({
      individual: {
        ...s.individual,
        [run.id]: { running: true, status: "running" },
      },
    }));
    const startedAt = Date.now();
    try {
      const res = await fetch(run.endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(run.body),
      });
      const durationMs = Date.now() - startedAt;
      if (!res.ok) {
        let msg = `HTTP ${res.status}`;
        try {
          const j = (await res.json()) as { error?: string; detail?: string };
          msg = j?.error ?? j?.detail ?? msg;
        } catch {
          /* ignore */
        }
        set((s) => ({
          individual: {
            ...s.individual,
            [run.id]: { running: false, status: "failed", message: msg, durationMs },
          },
        }));
        toast({ title: `${run.label} failed`, description: msg, variant: "destructive" });
        return;
      }
      const data = (await res.json().catch(() => ({}))) as { message?: string };
      set((s) => ({
        individual: {
          ...s.individual,
          [run.id]: {
            running: false,
            status: "done",
            message: data.message ?? "completed",
            durationMs,
          },
        },
      }));
      toast({
        title: `${run.label} complete`,
        description: `${fmtDuration(durationMs)}${data.message ? ` · ${data.message}` : ""}`,
      });
      fireOnDone();
    } catch (e: unknown) {
      const durationMs = Date.now() - startedAt;
      const msg = e instanceof Error ? e.message : "Request failed";
      set((s) => ({
        individual: {
          ...s.individual,
          [run.id]: { running: false, status: "failed", message: msg, durationMs },
        },
      }));
      toast({ title: `${run.label} failed`, description: msg, variant: "destructive" });
    }
  },
}));

// ─── Helpers ───────────────────────────────────────────────────────────────

function fmtDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const m = Math.floor(ms / 60_000);
  const s = Math.round((ms % 60_000) / 1000);
  return `${m}m${s}s`;
}

export { fmtDuration };
