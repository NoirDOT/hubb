// ─────────────────────────────────────────────────────────────────────────────
// scheduler.ts — in-app cron scheduler for the Quant Mind + Quant Macro stack.
//
// Goal: until now, sources were crawled, ideas extracted, and macros refreshed
// ONLY when a human clicked a button. This module gives the app a programmatic
// entrypoint — an external cron (or the new "Scheduler" UI page) can hit
// `POST /api/quant-mind/scheduler` and have the full housekeeping pipeline
// run end-to-end.
//
// Design:
//   • In-memory registry of 5 jobs (crawl_sources, extract_ideas,
//     refresh_macro, sunday_backtest, cleanup_old_logs). Each job has a
//     `run()` function that calls the existing logic in the codebase —
//     we do NOT re-implement anything here.
//   • `runJob(jobId)` runs ONE job, updates the registry (lastRunAt,
//     lastRunStatus, lastRunError, lastRunDurationMs), and persists the
//     outcome to QmNotificationLog via the `notify()` helper in
//     `./notifications.ts`. If the import fails, falls back to console.log.
//   • `runAll(enabledOnly)` runs enabled jobs SEQUENTIALLY — never in
//     parallel. Reason: Gemini free-tier has tight RPM limits and Alpaca has
//     rate limits; parallel runs would 429 themselves immediately.
//   • `getJobStatus()` returns the registry state for the UI/API.
//   • `setEnabled(jobId, enabled)` toggles a job at runtime (no restart
//     needed). State lives in module memory only — server restart resets it.
//
// Concurrency: the registry uses a per-job "running" flag to refuse a second
// concurrent run of the same job. Two POSTs to the same /scheduler/[jobId]
// route while a job is in-flight both return immediately — the second one
// short-circuits with an "already running" result.
//
// Hot-reload safety: the registry is attached to `globalThis` (same pattern
// as `src/lib/db.ts` for the Prisma client) so Turbopack HMR doesn't reset
// `lastRunAt` / `enabled` state on every code change.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db";
import { crawlSources, extractAllIdeas } from "@/lib/quant-mind/engine";
import { getAllArticles, getAllIdeas } from "@/lib/quant-mind/persist";
import { runMacroPipeline } from "@/lib/quant-macro/engine";
import {
  runIdeaBacktest,
  type IdeaBacktestRun,
} from "@/lib/quant-mind/idea-backtest";
import {
  getLatestBacktest,
  saveBacktestRun,
} from "@/lib/quant-mind/idea-backtest-persist";
import type { QmTradingIdea } from "@/types/quant-mind";
import {
  startSchedulerRun,
  finishSchedulerRun,
  loadPersistedJobStates,
  persistJobState,
  ensureJobRowsExist,
  type SchedulerTriggerSource,
} from "@/lib/quant-mind/scheduler-persist";

// ─── Public types ───────────────────────────────────────────────────────────

export interface SchedulerJob {
  id: string;
  name: string;
  description: string;
  /** Human-readable schedule hint — used by the UI; not parsed. */
  schedule: string;
  /** Unix ms when the job last started running (set immediately on dispatch). */
  lastRunAt?: number;
  /** Outcome of the most recent run. "running" means a run is in-flight. */
  lastRunStatus?: "success" | "failed" | "running";
  /** Error message (truncated) if the last run failed. */
  lastRunError?: string;
  /** Wall-time of the most recent run in milliseconds. */
  lastRunDurationMs?: number;
  /** Whether the job is enabled (considered by `runAll(true)`). */
  enabled: boolean;
}

export interface JobRunResult {
  jobId: string;
  ok: boolean;
  summary: string;
  error?: string;
  durationMs: number;
  startedAt: number;
  finishedAt: number;
}

interface JobRunOutcome {
  ok: boolean;
  summary: string;
  error?: string;
}

interface JobDefinition extends SchedulerJob {
  /** The actual work. Must NEVER throw — wrap internals in try/catch. */
  run: () => Promise<JobRunOutcome>;
}

// ─── Job implementations ────────────────────────────────────────────────────
//
// Each function below calls the existing entrypoint in the codebase. None of
// them re-implements crawl / extract / backtest logic — they are thin
// adapters that return a `{ ok, summary, error? }` shape the scheduler can
// store and notify about.
// ────────────────────────────────────────────────────────────────────────────

/**
 * JOB: crawl_sources
 *
 * Crawls every configured RSS / HTTP source in `DEFAULT_SOURCES` (currently
 * 56 sources across 13 categories — see `lib/quant-mind/sources.ts`), dedupes
 * against the seen-urls table, persists new articles to `QmArticle`.
 *
 * Delegates to `crawlSources()` from `lib/quant-mind/engine.ts` — the same
 * function that powers `POST /api/quant-mind/crawl`. Rate-limited (2s between
 * sources) inside the engine; the full sweep takes ~2 min on a warm cache.
 */
async function runCrawlSourcesJob(): Promise<JobRunOutcome> {
  const result = await crawlSources();
  return {
    ok: true,
    summary: `Crawled ${result.sourcesCrawled} sources, found ${result.newCount} new articles (${result.articles.length} total in DB).`,
  };
}

/**
 * JOB: extract_ideas
 *
 * For every `QmArticle` with `extractedIdeasCount = 0` (i.e. not yet
 * processed by the LLM), call `extractAllIdeas()` from the engine. This
 * iterates the unprocessed articles, calls `llmExtractIdeas` (with regex
 * fallback) per article, dedupes, persists to `QmIdea`, and updates
 * `extractedIdeasCount` on each parent article.
 *
 * Skipping already-processed articles is critical: re-extracting every
 * article on every scheduler tick would burn the Gemini daily RPD budget in
 * minutes for zero new signal.
 */
async function runExtractIdeasJob(): Promise<JobRunOutcome> {
  const allArticles = await getAllArticles();
  if (allArticles.length === 0) {
    return {
      ok: true,
      summary: "No articles in DB — run `crawl_sources` first.",
    };
  }
  const unprocessed = allArticles.filter(
    (a) => (a.extracted_ideas_count ?? 0) === 0
  );
  if (unprocessed.length === 0) {
    return {
      ok: true,
      summary: `All ${allArticles.length} articles already processed — nothing to extract.`,
    };
  }
  const result = await extractAllIdeas(unprocessed);
  return {
    ok: true,
    summary: `Extracted ${result.extractedCount} ideas from ${unprocessed.length} unprocessed articles (${allArticles.length} total articles in DB).`,
  };
}

/**
 * JOB: refresh_macro
 *
 * Runs the full Quant Macro pipeline: FRED data, COT, momentum (Yahoo 120d),
 * commodities, central-bank bias, best-pairs, intermarket correlations,
 * regime classification, fear & greed, news (4 RSS feeds), economic calendar
 * (ForexFactory). Persists a new `QmMacroSnapshot` and a `QmMacroRun` audit
 * row. Same function that powers `POST /api/quant-macro/run-macro` and the
 * `bun run scripts/run-engines.ts macro` standalone script.
 *
 * External calls: FRED API (if key set), Yahoo Finance, ForexFactory RSS,
 * and 4 news RSS feeds. Degrades gracefully — missing FRED key → empty
 * FRED data but the rest of the pipeline still runs.
 */
async function runRefreshMacroJob(): Promise<JobRunOutcome> {
  const r = await runMacroPipeline();
  const regime = r.payload?.regime?.regime_label ?? "?";
  const newsCount = r.payload?.news?.length ?? 0;
  const calCount = r.payload?.calendar?.length ?? 0;
  const topPair = r.payload?.best_pairs?.[0];
  return {
    ok: true,
    summary: `Macro pipeline OK — regime=${regime}, news=${newsCount}, calendar=${calCount}${
      topPair ? `, top setup=${topPair.pair}` : ""
    } (runId=${r.runId}).`,
  };
}

/**
 * JOB: sunday_backtest
 *
 * Re-runs the idea-backtest bridge for every `QmIdea` whose
 * `backtestStatus = "not_tested"` OR whose latest `QmIdeaBacktest` row is
 * older than 7 days. This is the in-app equivalent of
 * `scripts/run-sunday-backtest.ts` but operating on the per-idea translator
 * (idea-backtest.ts) rather than the macro feature-edge/combo backtest.
 *
 * Pass/fail thresholds are baked into `runIdeaBacktest` (see VERDICT_RULE in
 * idea-backtest.ts): minTrades=10, minSharpe=0.5, minTotalReturn=0,
 * maxDrawdown=0.5. Tighten there once a baseline exists.
 *
 * Runs the engine SYNCHRONOUSLY per idea (no Promise.all) — same rate-limit
 * reasoning as `runAll`. ~50ms per idea on synthetic data, so even 100 ideas
 * finishes in ~5s.
 */
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

async function runSundayBacktestJob(): Promise<JobRunOutcome> {
  const ideas = await getAllIdeas();
  if (ideas.length === 0) {
    return {
      ok: true,
      summary: "No ideas in DB — run `extract_ideas` first.",
    };
  }

  const cutoff = new Date(Date.now() - SEVEN_DAYS_MS);
  const toRetest: QmTradingIdea[] = [];

  for (const idea of ideas) {
    // Always re-test un-tested ideas.
    if (!idea.backtest_status || idea.backtest_status === "not_tested") {
      toRetest.push(idea);
      continue;
    }
    // For tested ideas, check the latest backtest's age.
    try {
      const latest = await getLatestBacktest(idea.id);
      if (!latest) {
        // Status says tested but no row exists — re-test to reconcile.
        toRetest.push(idea);
        continue;
      }
      const latestAt = new Date(latest.createdAt);
      if (latestAt < cutoff) {
        toRetest.push(idea);
      }
    } catch {
      // If the latest-backtest lookup fails, err on the side of re-testing.
      toRetest.push(idea);
    }
  }

  if (toRetest.length === 0) {
    return {
      ok: true,
      summary: `All ${ideas.length} ideas have a backtest newer than 7 days — nothing to re-test.`,
    };
  }

  let passed = 0;
  let failed = 0;
  let errored = 0;
  let persisted = 0;
  const errors: string[] = [];

  for (const idea of toRetest) {
    try {
      const run: IdeaBacktestRun = runIdeaBacktest(idea);
      try {
        await saveBacktestRun(run);
        persisted++;
      } catch (persistErr: unknown) {
        const m =
          persistErr instanceof Error ? persistErr.message : String(persistErr);
        errors.push(`persist(${idea.id}): ${m}`);
      }
      if (run.verdict === "passed") passed++;
      else if (run.verdict === "failed") failed++;
      else errored++;
    } catch (e: unknown) {
      const m = e instanceof Error ? e.message : String(e);
      errored++;
      errors.push(`${idea.id}: ${m}`);
    }
  }

  const summary =
    `Re-ran backtest on ${toRetest.length}/${ideas.length} ideas ` +
    `(${passed} passed, ${failed} failed, ${errored} errored, ${persisted} persisted)` +
    (errors.length > 0
      ? `. First error: ${errors[0].slice(0, 160)}`
      : "");

  // If at least one idea errored at the engine level, we still mark the job
  // "ok" (true) — engine errors are per-idea, not a job-level failure. We
  // surface them in the summary so the user can investigate.
  return { ok: true, summary };
}

/**
 * JOB: cleanup_old_logs
 *
 * Deletes `QmNotificationLog` rows older than 30 days. Keeps the table from
 * growing unbounded as the scheduler runs every few hours. Both legacy
 * Discord/Telegram rows (channel non-null) and in-app rows (channel null)
 * are eligible — the cutoff is `createdAt`.
 */
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

async function runCleanupOldLogsJob(): Promise<JobRunOutcome> {
  const cutoff = new Date(Date.now() - THIRTY_DAYS_MS);
  const result = await db.qmNotificationLog.deleteMany({
    where: { createdAt: { lt: cutoff } },
  });
  return {
    ok: true,
    summary: `Deleted ${result.count} notification log rows older than 30 days (cutoff ${cutoff.toISOString()}).`,
  };
}

// ─── Registry ───────────────────────────────────────────────────────────────
//
// Stored on `globalThis` so Turbopack HMR doesn't wipe `lastRunAt` / `enabled`
// state every time a file in `src/` changes. Same pattern as the Prisma
// client in `src/lib/db.ts`.

const DEFAULT_JOBS: JobDefinition[] = [
  {
    id: "crawl_sources",
    name: "Crawl Sources",
    description:
      "Crawl every configured RSS / HTTP source for new articles. Persists new rows to QmArticle and updates QmSeenUrl for cross-run dedup.",
    schedule: "every 6 hours",
    enabled: true,
    run: runCrawlSourcesJob,
  },
  {
    id: "extract_ideas",
    name: "Extract Ideas",
    description:
      "For each QmArticle with extractedIdeasCount = 0, run llmExtractIdeas (with regex fallback), dedupe, persist to QmIdea, and update article counts.",
    schedule: "every 6 hours (after crawl_sources)",
    enabled: true,
    run: runExtractIdeasJob,
  },
  {
    id: "refresh_macro",
    name: "Refresh Macro",
    description:
      "Run the full Quant Macro pipeline: FRED, COT, momentum, commodities, central-bank bias, best-pairs, intermarket, regime, news, calendar. Persists a fresh QmMacroSnapshot.",
    schedule: "every 4 hours",
    enabled: true,
    run: runRefreshMacroJob,
  },
  {
    id: "sunday_backtest",
    name: "Sunday Backtest",
    description:
      "Re-run the idea-backtest bridge for every QmIdea whose backtestStatus = 'not_tested' OR whose latest backtest is older than 7 days. Persists verdicts to QmIdeaBacktest.",
    schedule: "weekly (Sunday 06:00 UTC) — or run on demand",
    enabled: true,
    run: runSundayBacktestJob,
  },
  {
    id: "cleanup_old_logs",
    name: "Cleanup Old Logs",
    description:
      "Delete QmNotificationLog rows older than 30 days. Keeps the audit table from growing unbounded as the scheduler runs.",
    schedule: "daily at 00:00 UTC",
    enabled: true,
    run: runCleanupOldLogsJob,
  },
];

interface SchedulerGlobalState {
  jobs: Map<string, JobDefinition>;
  /** True after hydrateSchedulerFromDb() has run at least once. */
  hydrated: boolean;
}

const g = globalThis as unknown as {
  __qmScheduler?: SchedulerGlobalState;
};

if (!g.__qmScheduler) {
  const jobs = new Map<string, JobDefinition>();
  for (const def of DEFAULT_JOBS) {
    // Clone so callers can't mutate the defaults via the exported array.
    jobs.set(def.id, { ...def });
  }
  g.__qmScheduler = { jobs, hydrated: false };
}

const registry: Map<string, JobDefinition> = g.__qmScheduler.jobs;

/**
 * List of default job ids — exported for the driver + tests so they don't
 * hardcode the ids. The hydrate function uses this to ensure every default
 * job has a row in QmSchedulerJob.
 */
export const DEFAULT_JOB_IDS: string[] = DEFAULT_JOBS.map((j) => j.id);

/**
 * BATCH-TIER5: hydrate the in-memory registry from the DB.
 *
 * Loads every row in QmSchedulerJob and patches the in-memory registry's
 * `enabled` / `lastRunAt` / `lastRunStatus` / `lastRunError` /
 * `lastRunDurationMs` fields with the persisted values. Also creates rows
 * for any default job that doesn't have one yet (so the DB matches the
 * code-defined job list).
 *
 * Called once on scheduler startup (scheduler-driver.ts → startScheduler).
 * Safe to call multiple times — the `hydrated` flag short-circuits the
 * second call.
 *
 * Best-effort: if the DB is unreachable (e.g. QmSchedulerJob table doesn't
 * exist yet because `bun run db:push` hasn't been run), the function logs
 * a warning and leaves the in-memory defaults in place (all jobs enabled,
 * no lastRunAt).
 */
export async function hydrateSchedulerFromDb(): Promise<void> {
  if (g.__qmScheduler!.hydrated) return; // idempotent

  // Ensure every default job has a row, so the DB matches the code list.
  await ensureJobRowsExist(DEFAULT_JOB_IDS);

  const persisted = await loadPersistedJobStates();
  if (persisted.length === 0) {
    // Either the DB is unreachable or the table is empty. Either way, we
    // leave the in-memory defaults in place and mark hydrated so we don't
    // retry on every API call.
    g.__qmScheduler!.hydrated = true;
    console.log(
      "[scheduler] hydrate: no persisted state — using in-memory defaults."
    );
    return;
  }

  for (const p of persisted) {
    const def = registry.get(p.id);
    if (!def) continue; // row exists for a job no longer in DEFAULT_JOBS — ignore
    def.enabled = p.enabled;
    if (p.lastRunAt) {
      def.lastRunAt = p.lastRunAt.getTime();
    } else {
      def.lastRunAt = undefined;
    }
    if (p.lastRunStatus) {
      // Don't restore "running" — if the server crashed mid-run, the job
      // is no longer running. Treat it as "failed" with a stale-state note.
      def.lastRunStatus =
        p.lastRunStatus === "running"
          ? "failed"
          : (p.lastRunStatus as "success" | "failed");
      if (p.lastRunStatus === "running") {
        def.lastRunError = "Previous run did not complete (server restart).";
      } else {
        def.lastRunError = p.lastRunError ?? undefined;
      }
    }
    def.lastRunDurationMs = p.lastRunDurationMs ?? undefined;
  }

  g.__qmScheduler!.hydrated = true;
  console.log(
    `[scheduler] hydrate: loaded ${persisted.length} job state(s) from DB.`
  );
}

// ─── notify() loader (lazy, defensive) ──────────────────────────────────────
//
// The task spec says notify() lives in `./notifications.ts`. We do create that
// file (so the import normally succeeds and we persist run outcomes to DB).
// But the scheduler must NEVER crash because notify() is missing — if the
// import fails for any reason (file moved, named-export renamed, etc.), we
// fall back to console.log so the job itself still completes.

type NotifyFn = (args: {
  type?: "info" | "success" | "warning" | "error" | "idea" | "backtest" | "macro" | "alert";
  title?: string;
  message?: string;
  severity?: "low" | "medium" | "high";
  entityType?: string;
  entityId?: string;
  payload?: unknown;
}) => Promise<string>;

let cachedNotify: NotifyFn | null | undefined = undefined;

async function loadNotify(): Promise<NotifyFn | null> {
  if (cachedNotify !== undefined) return cachedNotify;
  try {
    const mod = await import("@/lib/quant-mind/notifications");
    cachedNotify = (mod.notify as unknown as NotifyFn) ?? null;
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.warn(
      `[SCHEDULER] notify() unavailable — falling back to console.log (${msg}).`
    );
    cachedNotify = null;
  }
  return cachedNotify;
}

async function persistRunOutcome(
  job: JobDefinition,
  result: JobRunResult
): Promise<void> {
  const notifyFn = await loadNotify();
  const type =
    result.ok
      ? "success"
      : "error";
  const severity = result.ok ? "low" : "high";
  const title = `Scheduler: ${job.name} ${result.ok ? "succeeded" : "failed"}`;

  if (notifyFn) {
    try {
      await notifyFn({
        type,
        title,
        message: result.summary,
        severity,
        entityType: "scheduler",
        entityId: job.id,
        payload: {
          jobId: job.id,
          ok: result.ok,
          summary: result.summary,
          error: result.error,
          durationMs: result.durationMs,
          startedAt: result.startedAt,
          finishedAt: result.finishedAt,
        },
      });
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error(
        `[SCHEDULER] notify() threw for ${job.id} — falling back to console.log: ${msg}`
      );
      console.log(`[SCHEDULER] ${job.name} → ${result.summary}`);
    }
  } else {
    // Fallback: at least leave a breadcrumb in the server log.
    console.log(`[SCHEDULER] ${job.name} → ${result.summary}`);
  }
}

// ─── Public API ─────────────────────────────────────────────────────────────

/**
 * Returns a snapshot of the registry state for the UI / GET /scheduler.
 *
 * Returns plain `SchedulerJob` objects (no `run` function) so the result is
 * safe to JSON.stringify in an API response.
 */
export function getJobStatus(): SchedulerJob[] {
  const out: SchedulerJob[] = [];
  for (const def of registry.values()) {
    const { run: _run, ...rest } = def;
    out.push(rest);
  }
  return out;
}

/**
 * Returns one job's status (or undefined if the id is unknown).
 */
export function getJob(jobId: string): SchedulerJob | undefined {
  const def = registry.get(jobId);
  if (!def) return undefined;
  const { run: _run, ...rest } = def;
  return rest;
}

/**
 * Toggle a job's `enabled` flag at runtime.
 *
 * BATCH-TIER5: now persists to QmSchedulerJob so the toggle survives
 * server restart. The in-memory registry is updated first (synchronous),
 * then the DB write is fire-and-forget (best-effort) so a DB failure can't
 * block the API response.
 *
 * Returns the updated job state, or undefined if the id is unknown.
 */
export async function setEnabled(
  jobId: string,
  enabled: boolean
): Promise<SchedulerJob | undefined> {
  const def = registry.get(jobId);
  if (!def) return undefined;
  def.enabled = enabled;
  // Best-effort persist — don't await, don't throw on failure.
  void persistJobState(jobId, { enabled }).catch(() => {
    // persistJobState already logs a warning internally.
  });
  const { run: _run, ...rest } = def;
  return rest;
}

/**
 * Run a single job by id.
 *
 * Updates the registry's `lastRunAt` / `lastRunStatus` / `lastRunError` /
 * `lastRunDurationMs` fields, and persists the outcome to QmNotificationLog
 * via `notify()` (with a console.log fallback if notify() is unavailable).
 * Also appends a row to `QmSchedulerRun` via `scheduler-persist.ts` so the
 * UI can show a run-history log — failures here are caught + logged and do
 * NOT break the run itself.
 *
 * If the job is already in `running` state, returns immediately with an
 * "already running" result (ok=true, since the job IS making progress —
 * just not on this call). The skipped call does NOT create a history row.
 *
 * @param jobId       The job id (e.g. "crawl_sources").
 * @param triggeredBy How this run was kicked off — "cron" (cron driver),
 *                    "runAll" (runAll orchestration), or "manual" (default;
 *                    the user clicked Run in the UI / POSTed the API).
 *
 * Never throws — wraps every step in try/catch.
 */
export async function runJob(
  jobId: string,
  triggeredBy: SchedulerTriggerSource = "manual"
): Promise<JobRunResult> {
  const def = registry.get(jobId);
  if (!def) {
    return {
      jobId,
      ok: false,
      summary: `Unknown job: ${jobId}`,
      error: `Unknown job: ${jobId}`,
      durationMs: 0,
      startedAt: Date.now(),
      finishedAt: Date.now(),
    };
  }

  // Concurrency guard — refuse a second concurrent run of the same job.
  // We deliberately do NOT create a QmSchedulerRun row for the skipped call,
  // because no work actually happened.
  if (def.lastRunStatus === "running") {
    const result: JobRunResult = {
      jobId,
      ok: true,
      summary: `${def.name} is already running — skipping this trigger.`,
      durationMs: 0,
      startedAt: Date.now(),
      finishedAt: Date.now(),
    };
    return result;
  }

  const startedAt = Date.now();
  def.lastRunAt = startedAt;
  def.lastRunStatus = "running";
  def.lastRunError = undefined;

  // BATCH-TIER5: persist the "running" state to DB so a server crash mid-run
  // is visible in the UI (the hydrate function will downgrade "running" →
  // "failed" on the next startup). Best-effort — fire-and-forget.
  void persistJobState(jobId, {
    lastRunAt: new Date(startedAt),
    lastRunStatus: "running",
    lastRunError: null,
  }).catch(() => {});

  // Append a "running" row to QmSchedulerRun so the UI can show in-flight
  // jobs. `runId` is `"no-persistence"` if the DB write failed — in that
  // case finishSchedulerRun() is a no-op.
  const runId = await startSchedulerRun(jobId, triggeredBy);

  let outcome: JobRunOutcome;
  try {
    outcome = await def.run();
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    outcome = {
      ok: false,
      summary: `${def.name} threw: ${msg.slice(0, 400)}`,
      error: msg,
    };
  }

  const finishedAt = Date.now();
  const durationMs = finishedAt - startedAt;

  def.lastRunStatus = outcome.ok ? "success" : "failed";
  def.lastRunError = outcome.ok ? undefined : (outcome.error ?? outcome.summary);
  def.lastRunDurationMs = durationMs;

  // BATCH-TIER5: persist the final state to DB so it survives server restart.
  // Best-effort — fire-and-forget so a DB failure can't block the API response.
  void persistJobState(jobId, {
    lastRunAt: new Date(startedAt),
    lastRunStatus: outcome.ok ? "success" : "failed",
    lastRunError: outcome.ok ? null : (outcome.error ?? outcome.summary ?? null),
    lastRunDurationMs: durationMs,
  }).catch(() => {});

  const result: JobRunResult = {
    jobId,
    ok: outcome.ok,
    summary: outcome.summary,
    error: outcome.error,
    durationMs,
    startedAt,
    finishedAt,
  };

  // Patch the QmSchedulerRun row with the final outcome (best-effort).
  await finishSchedulerRun(
    runId,
    outcome.ok ? "success" : "failed",
    outcome.summary,
    outcome.error,
    durationMs
  );

  // Persist the outcome to QmNotificationLog (best-effort — never blocks the
  // response). We await it so the API response includes the persisted
  // notification id when notify() is available; if it throws, the catch
  // inside handles it.
  await persistRunOutcome(def, result);

  return result;
}

/**
 * Run all enabled jobs sequentially (NOT in parallel — Gemini/Alpaca rate
 * limits would 429 immediately).
 *
 * If `enabledOnly` is false, runs every job in the registry regardless of
 * the `enabled` flag.
 *
 * Each child runJob() call is tagged `triggeredBy="runAll"` so the
 * QmSchedulerRun history rows for batch-triggered runs are distinguishable
 * from cron / manual ones.
 *
 * Returns the array of results, in registry order. A single job's failure
 * does NOT cascade — each is wrapped in its own try/catch inside `runJob`.
 */
export async function runAll(
  enabledOnly = true
): Promise<JobRunResult[]> {
  const ids: string[] = [];
  for (const def of registry.values()) {
    if (!enabledOnly || def.enabled) ids.push(def.id);
  }
  const results: JobRunResult[] = [];
  for (const id of ids) {
    const r = await runJob(id, "runAll");
    results.push(r);
  }
  return results;
}
