// ─────────────────────────────────────────────────────────────────────────────
// scheduler-driver.ts — real node-cron driver for the Quant Mind scheduler.
//
// Before this file existed, the scheduler's `schedule` field ("every 6
// hours", "every Sunday 9am", etc.) was a UI-only hint — jobs only fired
// when a human clicked "Run" via the API. This driver starts a node-cron
// task per job and actually fires them on schedule.
//
// Schedule mapping (from the job.schedule human-readable strings):
//   crawl_sources      "every 6 hours"      → "0 */6 * * *"
//   extract_ideas      "every 12 hours"     → "0 */12 * * *"
//   refresh_macro      "every 4 hours"      → "0 */4 * * *"
//   sunday_backtest    "every Sunday 9am"   → "0 9 * * 0"
//   cleanup_old_logs   "every day at 3am"   → "0 3 * * *"
//
// All schedules are in UTC — node-cron's `timezone: "UTC"` option makes
// this explicit (the server's local TZ is irrelevant).
//
// BATCH-TIER5: `startScheduler()` is now ASYNC — it hydrates the in-memory
// registry from the QmSchedulerJob table (so enabled/lastRunAt/lastRunStatus
// survive server restart) and then runs `runMissedJobs()` (so jobs that
// should have fired while the server was down are caught up).
//
// Idempotent: `startScheduler()` checks a `started` flag and no-ops on the
// second call. This matters because the driver is started via a module-scope
// side-effect in `src/app/api/quant-mind/scheduler/route.ts` — Turbopack
// HMR can re-evaluate that module, but globalThis survives, so we don't
// double-register the cron tasks.
//
// Hot-reload safety: the driver state is attached to `globalThis` (same
// pattern as `src/lib/db.ts` and `src/lib/quant-mind/scheduler.ts`).
// ─────────────────────────────────────────────────────────────────────────────

import cron, { type ScheduledTask } from "node-cron";
import {
  runJob,
  getJobStatus,
  hydrateSchedulerFromDb,
} from "./scheduler";
import { getPersistedJobState, persistJobState } from "./scheduler-persist";

const SCHEDULES: Record<string, string> = {
  crawl_sources: "0 */6 * * *",
  extract_ideas: "0 */12 * * *",
  refresh_macro: "0 */4 * * *",
  sunday_backtest: "0 9 * * 0",
  cleanup_old_logs: "0 3 * * *",
};

interface DriverState {
  started: boolean;
  tasks: Map<string, ScheduledTask>;
}

function getDriverState(): DriverState {
  const g = globalThis as unknown as { __schedulerDriver?: DriverState };
  if (!g.__schedulerDriver) {
    g.__schedulerDriver = { started: false, tasks: new Map() };
  }
  return g.__schedulerDriver;
}

// ─── BATCH-TIER5: missed-job recovery helpers ───────────────────────────────
//
// If the server was down during a cron tick, the job didn't run until the
// NEXT scheduled tick. runMissedJobs() runs on startup (after hydrate) and
// fires any job whose lastRunAt is null (never ran) OR older than the
// expected last fire time computed from the cron expression.
//
// computePrevFireTime() parses the 5 cron patterns used by this scheduler:
//   "0 */N * * *"   → every N hours, anchored at UTC midnight
//   "0 H * * *"     → daily at H UTC
//   "0 H * * D"     → weekly at H UTC on day-of-week D (0=Sun, 6=Sat)
//
// For anything else, returns null (no missed-job recovery — the job runs on
// its next cron tick as usual).

function computePrevFireTime(cronExpr: string, now: Date): Date | null {
  // Parse the 5-field cron expression. We only support the 3 patterns
  // above — anything else returns null.
  const parts = cronExpr.split(/\s+/);
  if (parts.length !== 5) return null;
  const [minute, hour, dom, month, dow] = parts;

  // All our patterns have minute=0.
  if (minute !== "0") return null;

  // Pattern 1: "0 */N * * *" — every N hours, anchored at UTC midnight.
  // The most recent fire time is the largest multiple of N hours that is
  // ≤ now.
  const everyNMatch = hour.match(/^\*\/(\d+)$/);
  if (everyNMatch && dom === "*" && month === "*" && dow === "*") {
    const n = parseInt(everyNMatch[1], 10);
    if (!Number.isFinite(n) || n <= 0) return null;
    const ms = n * 60 * 60 * 1000;
    // Anchor at UTC midnight of the current day.
    const midnight = Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate()
    );
    const elapsed = now.getTime() - midnight;
    const intervalsSoFar = Math.floor(elapsed / ms);
    const lastFire = midnight + intervalsSoFar * ms;
    return new Date(lastFire);
  }

  // Pattern 2: "0 H * * *" — daily at H UTC.
  if (/^\d+$/.test(hour) && dom === "*" && month === "*" && dow === "*") {
    const h = parseInt(hour, 10);
    if (!Number.isFinite(h) || h < 0 || h > 23) return null;
    const todayFire = Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate(),
      h
    );
    if (todayFire <= now.getTime()) return new Date(todayFire);
    // Today's fire hasn't happened yet — the previous fire was yesterday.
    const yesterdayFire = todayFire - 24 * 60 * 60 * 1000;
    return new Date(yesterdayFire);
  }

  // Pattern 3: "0 H * * D" — weekly at H UTC on day-of-week D.
  if (/^\d+$/.test(hour) && dom === "*" && month === "*" && /^\d+$/.test(dow)) {
    const h = parseInt(hour, 10);
    const targetDow = parseInt(dow, 10); // 0=Sun … 6=Sat (matches Date.getUTCDay)
    if (
      !Number.isFinite(h) || h < 0 || h > 23 ||
      !Number.isFinite(targetDow) || targetDow < 0 || targetDow > 6
    ) {
      return null;
    }
    // Walk back up to 7 days to find the most recent matching weekday.
    for (let i = 0; i < 8; i++) {
      const candidate = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
      const candidateFire = Date.UTC(
        candidate.getUTCFullYear(),
        candidate.getUTCMonth(),
        candidate.getUTCDate(),
        h
      );
      if (
        candidateFire <= now.getTime() &&
        new Date(candidateFire).getUTCDay() === targetDow
      ) {
        return new Date(candidateFire);
      }
    }
    return null;
  }

  // Unknown pattern — no missed-job recovery.
  return null;
}

/**
 * BATCH-TIER5: run any jobs that were missed while the server was down.
 *
 * For each ENABLED job with a known cron expression, compute the expected
 * last fire time. If `lastRunAt` is null (never ran) OR older than the
 * expected last fire time, the job was missed — run it now.
 *
 * Guards against double-recovery: a `lastMissedRecoveryAt` field on
 * QmSchedulerJob is stamped after recovery runs. If the server restarts
 * twice in quick succession (within the same cron interval), the second
 * startup sees `lastMissedRecoveryAt` newer than the expected last fire
 * time and skips re-running the missed job.
 *
 * Best-effort: a DB failure here is logged + skipped — the scheduler
 * still starts normally, just without missed-job recovery for this boot.
 */
async function runMissedJobs(): Promise<void> {
  const now = new Date();
  const recoveryStamp = now;

  for (const [jobId, cronExpr] of Object.entries(SCHEDULES)) {
    const job = getJobStatus().find((j) => j.id === jobId);
    if (!job || !job.enabled) continue;

    const expectedLastFire = computePrevFireTime(cronExpr, now);
    if (!expectedLastFire) continue; // unknown cron pattern — skip

    const persisted = await getPersistedJobState(jobId);
    if (!persisted) continue; // no row yet — first run, will fire on next cron tick

    // Double-recovery guard: if we already recovered within this cron
    // interval, skip.
    if (persisted.lastMissedRecoveryAt) {
      const recoveryAgeMs = now.getTime() - persisted.lastMissedRecoveryAt.getTime();
      const intervalMs = estimateCronIntervalMs(cronExpr);
      if (intervalMs > 0 && recoveryAgeMs < intervalMs) {
        // Already recovered recently — skip.
        continue;
      }
    }

    // Missed detection: never ran, OR last run is older than expected fire.
    const lastRunAtMs = persisted.lastRunAt
      ? persisted.lastRunAt.getTime()
      : 0;
    if (lastRunAtMs >= expectedLastFire.getTime()) {
      // Not missed — last run is newer than the expected fire time.
      continue;
    }

    console.log(
      `[scheduler-driver] missed-job recovery: firing ${jobId} ` +
        `(lastRunAt=${persisted.lastRunAt?.toISOString() ?? "never"}, ` +
        `expectedLastFire=${expectedLastFire.toISOString()})`
    );
    try {
      await runJob(jobId, "cron");
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error(
        `[scheduler-driver] missed-job recovery failed for ${jobId}: ${msg}`
      );
    }

    // Stamp the recovery so we don't re-run on the next restart.
    await persistJobState(jobId, { lastMissedRecoveryAt: recoveryStamp });
  }
}

/**
 * Rough interval estimate for a cron expression, in milliseconds. Used by
 * the double-recovery guard to decide whether `lastMissedRecoveryAt` is
 * "recent enough" to skip re-running. Returns 0 for unknown patterns.
 */
function estimateCronIntervalMs(cronExpr: string): number {
  const parts = cronExpr.split(/\s+/);
  if (parts.length !== 5) return 0;
  const [, hour, , , dow] = parts;

  const everyNMatch = hour.match(/^\*\/(\d+)$/);
  if (everyNMatch) {
    const n = parseInt(everyNMatch[1], 10);
    return n * 60 * 60 * 1000;
  }
  if (/^\d+$/.test(hour) && dow === "*") {
    return 24 * 60 * 60 * 1000; // daily
  }
  if (/^\d+$/.test(hour) && /^\d+$/.test(dow)) {
    return 7 * 24 * 60 * 60 * 1000; // weekly
  }
  return 0;
}

/**
 * Start the cron driver — hydrates from DB, runs missed jobs, then registers
 * one node-cron task per job in `SCHEDULES`. Idempotent: subsequent calls
 * no-op (the `started` flag on the global driver state guards against
 * double-registration on HMR).
 *
 * BATCH-TIER5: now async. The hydration + missed-job recovery must complete
 * before cron tasks start firing, so callers should `await startScheduler()`
 * (or fire-and-forget with `.catch()` if they don't want to block).
 *
 * Each task looks up the current job state at fire time and skips disabled
 * jobs — so toggling `enabled=false` via the PATCH /scheduler/[jobId] API
 * takes effect on the NEXT cron tick without needing to restart the driver.
 */
export async function startScheduler(): Promise<void> {
  const state = getDriverState();
  if (state.started) return; // idempotent
  state.started = true;

  // BATCH-TIER5: hydrate the in-memory registry from the DB so
  // enabled/lastRunAt/lastRunStatus survive server restart. Best-effort —
  // if the DB is unreachable, the in-memory defaults are used.
  try {
    await hydrateSchedulerFromDb();
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.warn(
      `[scheduler-driver] hydrateSchedulerFromDb failed — ${msg}. ` +
        `Using in-memory defaults (all jobs enabled).`
    );
  }

  // BATCH-TIER5: run any jobs that were missed while the server was down.
  // Best-effort — failures here don't block scheduler startup.
  try {
    await runMissedJobs();
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.warn(
      `[scheduler-driver] runMissedJobs failed — ${msg}. ` +
        `Scheduler will still start; missed jobs (if any) will run on the next cron tick.`
    );
  }

  for (const [jobId, cronExpr] of Object.entries(SCHEDULES)) {
    if (!cron.validate(cronExpr)) {
      console.warn(
        `[scheduler-driver] invalid cron expr for ${jobId}: ${cronExpr}`
      );
      continue;
    }
    const task = cron.schedule(
      cronExpr,
      async () => {
        // Re-read the live registry state at fire time so disabled jobs
        // are skipped without restarting the driver.
        const job = getJobStatus().find((j) => j.id === jobId);
        if (!job || !job.enabled) return; // skip disabled / unknown jobs
        // Refuse to fire if a previous run is still in-flight — the
        // scheduler's own per-job "running" guard inside runJob() would
        // also short-circuit this, but checking here first avoids creating
        // a spurious "skipped" QmSchedulerRun row.
        if (job.lastRunStatus === "running") {
          console.log(
            `[scheduler-driver] ${jobId} still running — skipping cron tick`
          );
          return;
        }
        console.log(
          `[scheduler-driver] cron firing ${jobId} (${cronExpr})`
        );
        try {
          await runJob(jobId, "cron");
        } catch (e: unknown) {
          const msg = e instanceof Error ? e.message : String(e);
          console.error(`[scheduler-driver] ${jobId} failed:`, msg);
        }
      },
      {
        timezone: "UTC", // explicit — the schedule strings above are UTC-based
      }
    );
    state.tasks.set(jobId, task);
    console.log(
      `[scheduler-driver] scheduled ${jobId} with "${cronExpr}" (UTC)`
    );
  }
}

/**
 * Stop the cron driver — stops + clears every registered task and resets
 * the `started` flag so the driver can be restarted later. Useful in tests
 * and in long-running scripts that want a clean shutdown.
 */
export function stopScheduler(): void {
  const state = getDriverState();
  for (const task of state.tasks.values()) {
    task.stop();
  }
  state.tasks.clear();
  state.started = false;
}

/**
 * Returns true if the driver has been started (i.e. cron tasks are
 * registered and firing on schedule). Useful for the UI to show a "cron
 * driver: running" badge.
 */
export function isSchedulerRunning(): boolean {
  return getDriverState().started;
}

/**
 * Returns a snapshot of the registered schedules for debugging / UI display.
 * Each entry is `{ jobId, cronExpr, valid }`.
 */
export function getScheduledJobs(): Array<{
  jobId: string;
  cronExpr: string;
  valid: boolean;
}> {
  return Object.entries(SCHEDULES).map(([jobId, cronExpr]) => ({
    jobId,
    cronExpr,
    valid: cron.validate(cronExpr),
  }));
}
