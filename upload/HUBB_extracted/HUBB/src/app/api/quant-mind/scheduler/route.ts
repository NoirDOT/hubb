import { NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { CronExpressionParser } from "cron-parser";
import {
  getJobStatus,
  runAll,
  runJob,
  type JobRunResult,
  type SchedulerJob,
} from "@/lib/quant-mind/scheduler";
import {
  startScheduler,
  isSchedulerRunning,
  getScheduledJobs,
} from "@/lib/quant-mind/scheduler-driver";

// Start the cron driver on first request (idempotent — module-scope side
// effect). The driver attaches its state to globalThis, so Turbopack HMR
// re-evaluating this module won't double-register the cron tasks.
//
// We prefer this over instrumentation.ts because Next 16 instrumentation
// can run in the edge runtime where node-cron (which uses timers + Date)
// isn't reliable. A module-scope side-effect in a Node route handler is
// the most reliable place to start long-lived timers.
//
// BATCH-TIER5: startScheduler() is now async (it hydrates from DB + runs
// missed jobs before registering cron tasks). Fire-and-forget — the
// .catch() ensures a rejection never becomes an unhandled promise warning.
// The cron tasks will still register once the async work completes; until
// then, manual POST /scheduler/[jobId] still works because the in-memory
// registry is already initialized.
//
// FIX: guard with DATABASE_URL check so this doesn't run during `next build`
// (when env vars aren't set → Prisma throws noisy errors during static page
// generation). At runtime in Docker, DATABASE_URL is always set via the
// compose `environment:` section.
if (process.env.DATABASE_URL) {
  startScheduler().catch((e) => {
    console.warn("[scheduler-route] startScheduler() failed:", e);
  });
}

// Always run dynamically — these jobs invoke external HTTP / LLM calls and
// can mutate the DB. Never cache.
export const dynamic = "force-dynamic";

// The scheduler can run crawl + extract + macro + backtest in one POST.
// Each step has its own internal rate-limiting, but the whole sweep can
// legitimately take several minutes — 300s (5 min) matches the existing
// /api/quant-mind/run-pipeline route and is the Vercel hobby-plan ceiling.
export const maxDuration = 300;

/**
 * GET /api/quant-mind/scheduler
 *
 * Returns the in-memory job registry state — one row per scheduled job with
 * its `enabled`, `lastRunAt`, `lastRunStatus`, `lastRunError`, and
 * `lastRunDurationMs` fields. Safe to poll every few seconds when a job is
 * in `running` state.
 *
 * Also returns `driverRunning` (true when the node-cron driver has been
 * started via the module-scope `startScheduler()` call above) so the UI
 * can badge whether scheduled runs are actually armed.
 *
 * Each job is enriched with `cronExpr` and `nextRunAt` (Unix ms) computed
 * from the driver's cron expression via cron-parser — so the UI can show a
 * "next run in 2h 14m" countdown without needing its own cron parser.
 *
 * Response: { jobs: (SchedulerJob & { cronExpr?: string; nextRunAt?: number })[], driverRunning: boolean }
 */
export async function GET() {
  try {
    const jobs = getJobStatus();
    const scheduledJobs = getScheduledJobs();
    const cronExprByJob = new Map(
      scheduledJobs.map((sj) => [sj.jobId, sj.cronExpr])
    );

    // Enrich each job with its cron expression + next fire time.
    const now = Date.now();
    const enriched: Array<
      SchedulerJob & { cronExpr?: string; nextRunAt?: number }
    > = jobs.map((job) => {
      const cronExpr = cronExprByJob.get(job.id);
      if (!cronExpr) return job;
      try {
        const interval = CronExpressionParser.parse(cronExpr, { tz: "UTC", currentDate: now });
        const next = interval.next().toDate();
        return { ...job, cronExpr, nextRunAt: next.getTime() };
      } catch {
        return { ...job, cronExpr };
      }
    });

    return NextResponse.json({ jobs: enriched, driverRunning: isSchedulerRunning() });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json(
      { error: msg, jobs: [], driverRunning: false },
      { status: 500 }
    );
  }
}

/**
 * POST /api/quant-mind/scheduler
 *
 * Body: { jobId?: string; all?: boolean }
 *
 * • If `all` is truthy → runs every enabled job sequentially.
 * • Else if `jobId` is provided → runs that one job.
 * • Else → 400 (no-op).
 *
 * Response: { results: JobRunResult[] }
 *
 * The route NEVER throws — runJob / runAll both wrap their internals in
 * try/catch and return a JobRunResult with ok=false on any failure. A 500
 * here means the scheduler module itself misbehaved.
 */
export async function POST(req: Request) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  try {
    const body = (await req.json().catch(() => ({}))) as {
      jobId?: string;
      all?: boolean;
    };

    let results: JobRunResult[];

    if (body.all) {
      results = await runAll(true);
    } else if (body.jobId) {
      results = [await runJob(body.jobId)];
    } else {
      return NextResponse.json(
        {
          error:
            'Body must include { all: true } or { jobId: "..." }.',
          results: [],
        },
        { status: 400 }
      );
    }

    return NextResponse.json({ results });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json(
      { error: msg, results: [] },
      { status: 500 }
    );
  }
}
