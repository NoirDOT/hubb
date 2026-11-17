"use client";

import { useEffect, useState, type ReactNode } from "react";
import {
  Clock,
  CheckCircle,
  XCircle,
  AlertCircle,
  RefreshCw,
  Loader2,
  Info,
} from "lucide-react";

// BATCH-QMIND: interface realigned to the API response shape from
// `GET /api/quant-mind/scheduler` (see `src/lib/quant-mind/scheduler.ts`
// SchedulerJob + the GET route's enrich step).
interface ScheduledJob {
  id: string;
  name: string;
  description: string;
  /** Human-readable schedule hint (e.g. "every 6 hours"). NOT a cron expression. */
  schedule: string;
  enabled: boolean;
  /** Unix ms when the job last started running. Undefined when never run. */
  lastRunAt?: number;
  /** Outcome of the most recent run. "running" means a run is in-flight. */
  lastRunStatus?: "success" | "failed" | "running";
  /** Error message (truncated) if the last run failed. */
  lastRunError?: string;
  /** Wall-time of the most recent run in milliseconds. */
  lastRunDurationMs?: number;
  /** Enriched by the GET route — the cron expression actually being used. */
  cronExpr?: string;
  /** Enriched by the GET route — Unix ms of the next scheduled fire. */
  nextRunAt?: number;
}

interface SchedulerStatus {
  jobs: ScheduledJob[];
  /** True when the node-cron driver has been started (jobs are armed). */
  driverRunning: boolean;
}

const statusIcon: Record<string, ReactNode> = {
  success: <CheckCircle className="h-4 w-4 text-emerald-500 dark:text-emerald-400" />,
  failed: <XCircle className="h-4 w-4 text-red-500 dark:text-red-400" />,
  running: <Loader2 className="h-4 w-4 text-blue-500 dark:text-blue-400 animate-spin" />,
  never: <AlertCircle className="h-4 w-4 text-muted-foreground" />,
};

const statusLabel: Record<string, string> = {
  success: "Success",
  failed: "Failed",
  running: "Running…",
  never: "Never run",
};

function fmtDuration(ms?: number): string | null {
  if (ms == null) return null;
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const m = Math.floor(ms / 60_000);
  const s = Math.round((ms % 60_000) / 1000);
  return `${m}m ${s}s`;
}

function fmtNextRun(nextRunAt?: number): string | null {
  if (!nextRunAt) return null;
  const deltaMs = nextRunAt - Date.now();
  if (deltaMs <= 0) return "due";
  const mins = Math.round(deltaMs / 60_000);
  if (mins < 60) return `in ${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remMin = mins % 60;
  return remMin ? `in ${hrs}h ${remMin}m` : `in ${hrs}h`;
}

export function SchedulerPage() {
  const [status, setStatus] = useState<SchedulerStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/quant-mind/scheduler");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setStatus({
        jobs: Array.isArray(data?.jobs) ? data.jobs : [],
        driverRunning: !!data?.driverRunning,
      });
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to load scheduler status");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // Refresh every 30s — the scheduler can fire at any time and the UI should
    // reflect the latest run status without manual refresh.
    const id = setInterval(load, 30_000);
    return () => clearInterval(id);
  }, []);

  return (
    <div className="mx-auto max-w-4xl p-6">
      <div className="mb-6 flex items-center justify-between">
        <div className="flex items-center gap-2 text-foreground">
          <Clock className="h-6 w-6 text-primary" />
          <h1 className="text-2xl font-bold">Task Scheduler</h1>
          {status && (
            <span className="ml-2 text-xs text-muted-foreground font-serif">
              {status.jobs.length} jobs · driver {status.driverRunning ? "running" : "stopped"}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={load}
            disabled={loading}
            className="flex items-center gap-1 rounded-lg border border-border px-3 py-2 text-sm font-medium text-foreground hover:bg-muted transition-colors disabled:opacity-50"
            title="Refresh"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          </button>
          {/* BATCH-QMIND: "Add Task" alert(...) stub replaced with an info
              panel below — jobs are configured in code (DEFAULT_JOBS) and
              toggled at runtime via PATCH /api/quant-mind/scheduler/[jobId]. */}
        </div>
      </div>

      {error && (
        <div className="mb-4 rounded-xl border border-destructive/30 p-4 text-sm text-destructive">
          {error}
        </div>
      )}

      {/* Info panel: explains how to add / disable jobs (replaces the old
          "Add Task" alert stub). */}
      <div className="mb-6 rounded-xl border border-border bg-muted/30 p-4 text-sm text-muted-foreground">
        <div className="flex items-start gap-3">
          <Info className="h-5 w-5 mt-0.5 shrink-0 text-primary" />
          <div className="space-y-1">
            <p className="font-medium text-foreground">How are jobs configured?</p>
            <p>
              Scheduled jobs are defined in code at{" "}
              <code className="rounded bg-muted px-1 py-0.5 text-xs">
                src/lib/quant-mind/scheduler.ts
              </code>{" "}
              (the <code className="rounded bg-muted px-1 py-0.5 text-xs">DEFAULT_JOBS</code>{" "}
              array). Editing that list changes which jobs run on the next deploy.
            </p>
            <p>
              Runtime toggling (enable / disable an individual job without a code change)
              is available via{" "}
              <code className="rounded bg-muted px-1 py-0.5 text-xs">
                PATCH /api/quant-mind/scheduler/[jobId]
              </code>
              . To trigger a run on demand, POST to{" "}
              <code className="rounded bg-muted px-1 py-0.5 text-xs">
                /api/quant-mind/scheduler
              </code>{" "}
              with <code className="rounded bg-muted px-1 py-0.5 text-xs">{`{ jobId }`}</code> or{" "}
              <code className="rounded bg-muted px-1 py-0.5 text-xs">{`{ all: true }`}</code>.
            </p>
          </div>
        </div>
      </div>

      <div className="space-y-3">
        {loading && !status && (
          <div className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
            Loading scheduler status…
          </div>
        )}

        {status && status.jobs.length === 0 && (
          <div className="rounded-xl border border-border bg-card p-6 text-center">
            <AlertCircle className="h-8 w-8 text-muted-foreground/40 mx-auto mb-2" />
            <p className="text-sm text-muted-foreground">
              No scheduled jobs registered. The scheduler driver starts on the
              first request to <code className="text-foreground">/api/quant-mind/scheduler</code>
              {" "}— refresh once to arm it.
            </p>
          </div>
        )}

        {status && status.jobs.map((t) => {
          const statusKey = t.lastRunStatus ?? "never";
          const nextLabel = fmtNextRun(t.nextRunAt);
          const durLabel = fmtDuration(t.lastRunDurationMs);
          return (
            <div
              key={t.id}
              className="rounded-xl border border-border bg-card p-4 flex items-start justify-between gap-4"
            >
              <div className="min-w-0 flex-1">
                <h3 className="font-semibold text-card-foreground flex items-center gap-2 flex-wrap">
                  <span>{t.name}</span>
                  {!t.enabled && (
                    <span className="text-[10px] uppercase px-1.5 py-0.5 rounded border border-muted-foreground/40 text-muted-foreground">
                      disabled
                    </span>
                  )}
                  {t.lastRunStatus === "running" && (
                    <span className="text-[10px] uppercase px-1.5 py-0.5 rounded border border-blue-500/40 text-blue-500 dark:text-blue-400">
                      in flight
                    </span>
                  )}
                </h3>
                {t.description && (
                  <p className="text-xs text-muted-foreground mt-0.5">{t.description}</p>
                )}
                <p className="text-sm text-muted-foreground font-serif mt-1">
                  Schedule: <code className="text-foreground">{t.schedule}</code>
                  {t.cronExpr && (
                    <>
                      {" "}· cron{" "}
                      <code className="text-foreground">{t.cronExpr}</code>
                    </>
                  )}
                  {nextLabel && (
                    <> · next: <span className="text-foreground">{nextLabel}</span></>
                  )}
                </p>
                {t.lastRunAt != null && (
                  <p className="text-xs text-muted-foreground mt-1">
                    Last run: {new Date(t.lastRunAt).toLocaleString()}
                    {durLabel && <> · took {durLabel}</>}
                  </p>
                )}
                {/* BATCH-QMIND: field renamed to lastRunError to match the API. */}
                {t.lastRunError && (
                  <p className="text-xs text-destructive mt-1 break-words">
                    {t.lastRunError}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2 text-sm shrink-0">
                {statusIcon[statusKey]}
                <span
                  className={
                    t.lastRunStatus === "success"
                      ? "text-emerald-500 dark:text-emerald-400"
                      : t.lastRunStatus === "failed"
                      ? "text-red-500 dark:text-red-400"
                      : t.lastRunStatus === "running"
                      ? "text-blue-500 dark:text-blue-400"
                      : "text-muted-foreground"
                  }
                >
                  {statusLabel[statusKey]}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default SchedulerPage;
