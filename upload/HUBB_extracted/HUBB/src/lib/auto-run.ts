// auto-run.ts - Fire-and-forget pipeline auto-run on stale/missing data
//
// Problem:
//   The Hub shows "sample data" everywhere because the macro pipeline + AI
//   briefing only run when someone manually clicks a button. First-time
//   users see an empty dashboard.
//
// Solution:
//   When the Hub's GET endpoints are called and the DB has no snapshot
//   (or the snapshot is stale), this module fire-and-forgets the pipeline
//   run in the background. The GET returns whatever's available immediately
//   (sample data on very first load), and the frontend's auto-refresh
//   picks up the live data once the pipeline completes.
//
// Concurrency guard:
//   In-memory Set + Map tracks which pipelines are currently running,
//   when they last started, and when they last completed (success/fail).
//   The /api/platform/pipeline-status endpoint surfaces this so the Hub
//   UI can render real timestamps instead of hardcoded "2h ago" strings.
//
// Staleness thresholds:
//   Macro pipeline: re-run if snapshot is >4h old (or missing)
//   AI briefing: re-run if latest briefing is >24h old (or missing)
//   (Both are also run on a cron schedule by the scheduler, but this module
//   ensures they run on-demand when the Hub is actually being viewed.)

export type PipelineId =
  | "macro"
  | "ai-brief"
  | "ict-scanner"
  | "mind-pipeline"
  | "feature-edge"
  | "feature-combo";

/**
 * One row in the in-memory pipeline-status tracker.
 * Surfaced via GET /api/platform/pipeline-status so the Hub can render
 * real last-run timestamps instead of hardcoded "2h ago" strings.
 */
export interface PipelineStatusEntry {
  id: PipelineId;
  label: string;
  running: boolean;
  lastStartedAt: string | null; // ISO
  lastFinishedAt: string | null; // ISO
  lastStatus: "success" | "failed" | "unknown";
  lastError: string | null;
  /** Best-effort: an external string the caller can attach (e.g. "live"|"sample"). */
  lastDataSource: string | null;
}

const _running = new Set<PipelineId>();

const _status: Record<PipelineId, PipelineStatusEntry> = {
  macro: {
    id: "macro",
    label: "Macro Pipeline",
    running: false,
    lastStartedAt: null,
    lastFinishedAt: null,
    lastStatus: "unknown",
    lastError: null,
    lastDataSource: null,
  },
  "ai-brief": {
    id: "ai-brief",
    label: "AI Briefing",
    running: false,
    lastStartedAt: null,
    lastFinishedAt: null,
    lastStatus: "unknown",
    lastError: null,
    lastDataSource: null,
  },
  "ict-scanner": {
    id: "ict-scanner",
    label: "ICT Scanner",
    running: false,
    lastStartedAt: null,
    lastFinishedAt: null,
    lastStatus: "unknown",
    lastError: null,
    lastDataSource: null,
  },
  "mind-pipeline": {
    id: "mind-pipeline",
    label: "Mind Pipeline",
    running: false,
    lastStartedAt: null,
    lastFinishedAt: null,
    lastStatus: "unknown",
    lastError: null,
    lastDataSource: null,
  },
  "feature-edge": {
    id: "feature-edge",
    label: "Feature Edge",
    running: false,
    lastStartedAt: null,
    lastFinishedAt: null,
    lastStatus: "unknown",
    lastError: null,
    lastDataSource: null,
  },
  "feature-combo": {
    id: "feature-combo",
    label: "Feature Combo",
    running: false,
    lastStartedAt: null,
    lastFinishedAt: null,
    lastStatus: "unknown",
    lastError: null,
    lastDataSource: null,
  },
};

/**
 * Fire-and-forget: trigger a pipeline run if it's not already running.
 *
 * Returns true if the pipeline was triggered (or already running),
 * false if it was skipped (e.g. due to an error in the trigger itself).
 *
 * The actual pipeline run happens in the background - this function returns
 * immediately. The caller should return whatever data is currently in the DB
 * (which may be sample/stale) and let the frontend auto-refresh pick up the
 * fresh data later.
 *
 * Optional `meta` attaches a free-form dataSource tag (e.g. "live"|"sample")
 * to the status entry on success, so the Hub UI can surface it.
 */
export function triggerIfStale(
  pipeline: PipelineId,
  runFn: () => Promise<void>,
  meta?: { dataSource?: string }
): boolean {
  if (_running.has(pipeline)) {
    return false; // already in-flight - don't start a duplicate
  }

  _running.add(pipeline);
  _status[pipeline].running = true;
  _status[pipeline].lastStartedAt = new Date().toISOString();
  _status[pipeline].lastError = null;

  // Fire-and-forget - don't await, don't block the caller
  runFn()
    .then(() => {
      _status[pipeline].lastStatus = "success";
      _status[pipeline].lastDataSource = meta?.dataSource ?? _status[pipeline].lastDataSource;
      console.log(`[auto-run] ${pipeline} completed successfully`);
    })
    .catch((err) => {
      _status[pipeline].lastStatus = "failed";
      _status[pipeline].lastError = err?.message ?? String(err);
      console.error(`[auto-run] ${pipeline} failed:`, err?.message ?? err);
    })
    .finally(() => {
      _status[pipeline].running = false;
      _status[pipeline].lastFinishedAt = new Date().toISOString();
      _running.delete(pipeline);
    });

  return true;
}

/**
 * Check if a pipeline is currently running.
 */
export function isRunning(pipeline: PipelineId): boolean {
  return _running.has(pipeline);
}

/**
 * Snapshot the current pipeline-status tracker for the Hub UI.
 * Returns a deep-ish copy so callers can't mutate internal state.
 */
export function getPipelineStatus(): PipelineStatusEntry[] {
  return Object.values(_status).map((s) => ({ ...s }));
}

/**
 * Mark a pipeline as having just produced a live snapshot - useful for
 * endpoints that refresh data outside the auto-run flow (e.g. when a user
 * clicks "Run Macro" manually). The next call to /api/platform/pipeline-status
 * will reflect the new timestamp.
 */
export function markCompleted(
  pipeline: PipelineId,
  meta?: { dataSource?: string; status?: "success" | "failed"; error?: string }
): void {
  const now = new Date().toISOString();
  _status[pipeline].lastFinishedAt = now;
  _status[pipeline].lastStartedAt = _status[pipeline].lastStartedAt ?? now;
  _status[pipeline].lastStatus = meta?.status ?? "success";
  _status[pipeline].lastError = meta?.error ?? null;
  _status[pipeline].lastDataSource = meta?.dataSource ?? _status[pipeline].lastDataSource;
  _status[pipeline].running = false;
}

/**
 * Check if a macro snapshot is stale (older than 4 hours) or missing.
 */
export function isMacroStale(generatedAt: Date | null): boolean {
  if (!generatedAt) return true;
  const ageMs = Date.now() - generatedAt.getTime();
  return ageMs > 4 * 60 * 60 * 1000; // 4 hours
}

/**
 * Check if an AI briefing is stale (older than 24 hours) or missing.
 */
export function isBriefingStale(createdAt: Date | null): boolean {
  if (!createdAt) return true;
  const ageMs = Date.now() - createdAt.getTime();
  return ageMs > 24 * 60 * 60 * 1000; // 24 hours
}
