// ─────────────────────────────────────────────────────────────────────────────
// scheduler-persist.ts — DB persistence for scheduler job execution history.
//
// Every scheduler job execution (whether triggered by cron, by the API, or
// by runAll) appends a row to `QmSchedulerRun` via this module.
//
// Public API:
//   • startSchedulerRun(jobId, triggeredBy) → inserts a "running" row,
//     returns its id.
//   • finishSchedulerRun(id, status, summary, error?, durationMs?) → patches
//     the row with the final outcome (status "success" or "failed",
//     finishedAt = now, plus the summary/error/durationMs).
//   • getSchedulerRunHistory(limit?) → newest-first list across all jobs.
//   • getSchedulerRunsForJob(jobId, limit?) → newest-first list for one job.
//
// Graceful degradation: if the QmSchedulerRun table doesn't exist yet (e.g.
// before `bun run db:push` has been run after a schema change) — or if the
// Prisma client doesn't know the model — every function in this module
// catches the error, logs a warning, and returns a no-op value. The caller
// (scheduler.ts runJob) MUST continue to work even when persistence is
// unavailable; the job's outcome is still tracked in the in-memory registry.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db";

export type SchedulerRunStatus = "running" | "success" | "failed";
export type SchedulerTriggerSource = "cron" | "manual" | "runAll";

/**
 * Insert a "running" row for a scheduler job execution.
 *
 * @param jobId       The job id (e.g. "crawl_sources").
 * @param triggeredBy How the run was kicked off — "cron", "manual", or
 *                    "runAll". Defaults to "manual".
 * @returns           The new row's id (cuid). Returns the string
 *                    "no-persistence" if the DB write failed, so callers can
 *                    pass the value through to finishSchedulerRun without
 *                    caring whether persistence is actually wired up.
 */
export async function startSchedulerRun(
  jobId: string,
  triggeredBy: SchedulerTriggerSource = "manual"
): Promise<string> {
  try {
    const row = await db.qmSchedulerRun.create({
      data: {
        jobId,
        triggeredBy,
        status: "running",
        startedAt: new Date(),
        summary: "",
      },
    });
    return row.id;
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.warn(
      `[scheduler-persist] startSchedulerRun failed for ${jobId} — ${msg}. ` +
        `Run will continue without DB history.`
    );
    return "no-persistence";
  }
}

/**
 * Patch a scheduler run row with the final outcome.
 *
 * If `id === "no-persistence"` (returned by startSchedulerRun when the DB
 * write failed), this function is a no-op — it does NOT re-attempt the
 * write, because the row never got inserted in the first place.
 *
 * @param id         The row id returned by startSchedulerRun.
 * @param status     "success" or "failed".
 * @param summary    Human-readable outcome summary.
 * @param error      Optional error message (for failed runs).
 * @param durationMs Wall-time of the run in milliseconds.
 */
export async function finishSchedulerRun(
  id: string,
  status: "success" | "failed",
  summary: string,
  error?: string,
  durationMs?: number
): Promise<void> {
  if (!id || id === "no-persistence") return;
  try {
    await db.qmSchedulerRun.update({
      where: { id },
      data: {
        status,
        finishedAt: new Date(),
        durationMs: durationMs ?? null,
        summary: summary ?? "",
        error: error ?? null,
      },
    });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.warn(
      `[scheduler-persist] finishSchedulerRun failed for ${id} — ${msg}. ` +
        `In-memory registry is still updated; only the DB history row is stale.`
    );
  }
}

/**
 * Get the most recent scheduler runs across all jobs, newest first.
 *
 * @param limit  Max rows to return. Default 50, hard-capped at 500.
 */
export async function getSchedulerRunHistory(limit = 50) {
  try {
    const cap = Math.max(1, Math.min(limit, 500));
    return await db.qmSchedulerRun.findMany({
      orderBy: { startedAt: "desc" },
      take: cap,
    });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.warn(
      `[scheduler-persist] getSchedulerRunHistory failed — ${msg}. Returning [].`
    );
    return [];
  }
}

/**
 * Get the most recent scheduler runs for one job, newest first.
 *
 * @param jobId  The job id to filter by.
 * @param limit  Max rows to return. Default 50, hard-capped at 500.
 */
export async function getSchedulerRunsForJob(
  jobId: string,
  limit = 50
) {
  try {
    const cap = Math.max(1, Math.min(limit, 500));
    return await db.qmSchedulerRun.findMany({
      where: { jobId },
      orderBy: { startedAt: "desc" },
      take: cap,
    });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.warn(
      `[scheduler-persist] getSchedulerRunsForJob failed for ${jobId} — ${msg}. Returning [].`
    );
    return [];
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// BATCH-TIER5: QmSchedulerJob persistence — durable scheduler state.
//
// The scheduler's enabled / lastRunAt / lastRunStatus / lastRunError /
// lastRunDurationMs fields previously lived in globalThis (in-memory only).
// Server restart reset all jobs to enabled=true and lost all run history.
// The functions below persist + load those fields to the QmSchedulerJob
// table. The in-memory registry in scheduler.ts is now a cache of these
// rows.
//
// All functions are best-effort: a DB failure logs a warning and returns a
// safe default (empty array / no-op). The scheduler's in-memory registry
// is always updated first, so a DB write failure can't block a job from
// running.
// ─────────────────────────────────────────────────────────────────────────────

export interface PersistedJobState {
  id: string;
  enabled: boolean;
  lastRunAt: Date | null;
  lastRunStatus: string | null;
  lastRunError: string | null;
  lastRunDurationMs: number | null;
  lastMissedRecoveryAt: Date | null;
}

/**
 * Load all persisted scheduler job states from the DB.
 *
 * Returns an array of `PersistedJobState` (one per row in QmSchedulerJob).
 * If the table doesn't exist yet (pre-`db push`) or the Prisma client
 * doesn't know the model, returns `[]` — the caller should treat this as
 * "no persisted state, use defaults".
 */
export async function loadPersistedJobStates(): Promise<PersistedJobState[]> {
  try {
    const rows = await (db as any).qmSchedulerJob.findMany();
    return rows.map((r: any) => ({
      id: r.id,
      enabled: r.enabled,
      lastRunAt: r.lastRunAt ?? null,
      lastRunStatus: r.lastRunStatus ?? null,
      lastRunError: r.lastRunError ?? null,
      lastRunDurationMs: r.lastRunDurationMs ?? null,
      lastMissedRecoveryAt: r.lastMissedRecoveryAt ?? null,
    }));
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.warn(
      `[scheduler-persist] loadPersistedJobStates failed — ${msg}. ` +
        `Scheduler will use in-memory defaults (all jobs enabled).`
    );
    return [];
  }
}

/**
 * Upsert one job's persisted state. Used by `setEnabled()` (to persist the
 * `enabled` toggle) and by `runJob()` (to persist `lastRunAt` /
 * `lastRunStatus` / `lastRunError` / `lastRunDurationMs`).
 *
 * Best-effort: logs a warning on failure but does NOT throw — the in-memory
 * registry is the source of truth for the current process; the DB row is
 * for cross-process / cross-restart durability.
 */
export async function persistJobState(
  id: string,
  fields: Partial<Omit<PersistedJobState, "id">>
): Promise<void> {
  try {
    const data: Record<string, unknown> = {};
    if (fields.enabled !== undefined) data.enabled = fields.enabled;
    if (fields.lastRunAt !== undefined) data.lastRunAt = fields.lastRunAt;
    if (fields.lastRunStatus !== undefined) data.lastRunStatus = fields.lastRunStatus;
    if (fields.lastRunError !== undefined) data.lastRunError = fields.lastRunError;
    if (fields.lastRunDurationMs !== undefined) data.lastRunDurationMs = fields.lastRunDurationMs;
    if (fields.lastMissedRecoveryAt !== undefined) data.lastMissedRecoveryAt = fields.lastMissedRecoveryAt;

    await (db as any).qmSchedulerJob.upsert({
      where: { id },
      create: { id, ...data },
      update: data,
    });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.warn(
      `[scheduler-persist] persistJobState failed for ${id} — ${msg}. ` +
        `In-memory registry is still updated; only the DB row is stale.`
    );
  }
}

/**
 * Ensure every job in `DEFAULT_JOB_IDS` has a row in QmSchedulerJob. Jobs
 * without a row are created with `enabled=true` (the default). Called by
 * `hydrateSchedulerFromDb()` on startup so the DB matches the code-defined
 * job list.
 *
 * Idempotent — existing rows are left untouched.
 */
export async function ensureJobRowsExist(
  defaultJobIds: string[]
): Promise<void> {
  try {
    const existing = await (db as any).qmSchedulerJob.findMany({
      select: { id: true },
    });
    const existingIds = new Set(existing.map((r: any) => r.id));
    const missing = defaultJobIds.filter((id) => !existingIds.has(id));
    if (missing.length === 0) return;

    await (db as any).qmSchedulerJob.createMany({
      data: missing.map((id) => ({ id, enabled: true })),
    });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.warn(
      `[scheduler-persist] ensureJobRowsExist failed — ${msg}. ` +
        `Existing rows will still load; missing rows will use defaults.`
    );
  }
}

/**
 * Read one job's persisted state. Returns `null` if the row doesn't exist
 * or the DB is unreachable. Used by the missed-job recovery logic to
 * decide whether a job's last run is older than its expected last fire
 * time.
 */
export async function getPersistedJobState(
  id: string
): Promise<PersistedJobState | null> {
  try {
    const row = await (db as any).qmSchedulerJob.findUnique({
      where: { id },
    });
    if (!row) return null;
    return {
      id: row.id,
      enabled: row.enabled,
      lastRunAt: row.lastRunAt ?? null,
      lastRunStatus: row.lastRunStatus ?? null,
      lastRunError: row.lastRunError ?? null,
      lastRunDurationMs: row.lastRunDurationMs ?? null,
      lastMissedRecoveryAt: row.lastMissedRecoveryAt ?? null,
    };
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.warn(
      `[scheduler-persist] getPersistedJobState failed for ${id} — ${msg}.`
    );
    return null;
  }
}
