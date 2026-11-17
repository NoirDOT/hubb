import { NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import {
  getJob,
  runJob,
  setEnabled,
  type JobRunResult,
} from "@/lib/quant-mind/scheduler";

// Always run dynamically — these routes mutate the in-memory registry and
// trigger external HTTP / LLM calls.
export const dynamic = "force-dynamic";

// A single job can take minutes (e.g. crawl_sources crawls 56 sources with
// a 2s rate-limit delay between each → ~2 min on a warm cache). Match the
// top-level scheduler route's ceiling.
export const maxDuration = 300;

interface RouteContext {
  params: Promise<{ jobId: string }>;
}

/**
 * GET /api/quant-mind/scheduler/[jobId]
 *
 * Returns the registry state for one job — `enabled`, `lastRunAt`,
 * `lastRunStatus`, `lastRunError`, `lastRunDurationMs`, etc.
 *
 * Response: { job: SchedulerJob }
 * 404 if the jobId is unknown.
 */
export async function GET(_req: Request, ctx: RouteContext) {
  const { jobId } = await ctx.params;
  const job = getJob(jobId);
  if (!job) {
    return NextResponse.json(
      { error: `Unknown job: ${jobId}` },
      { status: 404 }
    );
  }
  return NextResponse.json({ job });
}

/**
 * PATCH /api/quant-mind/scheduler/[jobId]
 *
 * Body: { enabled?: boolean }
 *
 * Toggles the job's `enabled` flag at runtime (no server restart needed).
 * State lives in module memory only — server restart resets to defaults
 * (all enabled).
 *
 * Response: { job: SchedulerJob }
 * 404 if the jobId is unknown.
 */
export async function PATCH(req: Request, ctx: RouteContext) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  const { jobId } = await ctx.params;
  const body = (await req.json().catch(() => ({}))) as {
    enabled?: boolean;
  };

  if (typeof body.enabled !== "boolean") {
    return NextResponse.json(
      { error: "Body must include { enabled: boolean }." },
      { status: 400 }
    );
  }

  const job = await setEnabled(jobId, body.enabled);
  if (!job) {
    return NextResponse.json(
      { error: `Unknown job: ${jobId}` },
      { status: 404 }
    );
  }
  return NextResponse.json({ job });
}

/**
 * POST /api/quant-mind/scheduler/[jobId]
 *
 * Triggers one job run NOW. Returns as soon as the job completes — for
 * long-running jobs (crawl_sources, refresh_macro, sunday_backtest) this can
 * take minutes; the client should set a generous fetch timeout.
 *
 * BATCH-QMIND-1 fix: added `requireAdmin` + `rateLimit` (5/hour per IP per
 * jobId). Each job can take up to 5 minutes and burns Gemini / Alpaca quota
 * — anonymous triggering was an abuse + cost vector.
 *
 * Response: { result: JobRunResult }
 * 404 if the jobId is unknown.
 */
export async function POST(req: Request, ctx: RouteContext) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }

  const { jobId } = await ctx.params;

  // Per-IP, per-jobId rate limit — a single triggered job can run for 5 min
  // and consume the daily LLM/data budget, so cap at 5/min per IP per job
  // (the limiter is a 60s sliding window; we accept 5 calls/minute).
  const ip =
    (req.headers.get("x-forwarded-for") || "").split(",")[0]?.trim() ||
    "unknown";
  const rl = rateLimit(`post:scheduler-${jobId}:${ip}`, 5);
  if (!rl.ok) {
    return NextResponse.json(
      {
        error: `Rate limit: max 5 manual triggers/minute for job "${jobId}".`,
        retryAfterMs: rl.retryAfterMs,
      },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) },
      }
    );
  }

  // Verify the job exists BEFORE running so we can return a clean 404.
  if (!getJob(jobId)) {
    return NextResponse.json(
      { error: `Unknown job: ${jobId}` },
      { status: 404 }
    );
  }

  const result: JobRunResult = await runJob(jobId);
  return NextResponse.json({ result });
}
