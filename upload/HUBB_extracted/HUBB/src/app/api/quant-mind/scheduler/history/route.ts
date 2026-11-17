import { NextResponse } from "next/server";
import {
  getSchedulerRunHistory,
  getSchedulerRunsForJob,
} from "@/lib/quant-mind/scheduler-persist";

// Always run dynamically — this reads from QmSchedulerRun which is mutated
// on every scheduler run (cron, manual, runAll). Never cache.
export const dynamic = "force-dynamic";

/**
 * GET /api/quant-mind/scheduler/history
 *
 * Query params:
 *   • jobId  (optional) — filter to one job. If omitted, returns the
 *                        most recent runs across ALL jobs.
 *   • limit  (optional) — max rows to return. Default 50, hard-capped at 500.
 *
 * Response: { runs: QmSchedulerRun[] }
 *
 * Returns newest-first. Each row has { id, jobId, triggeredBy, status,
 * startedAt, finishedAt, durationMs, summary, error }.
 *
 * If the QmSchedulerRun table doesn't exist yet (e.g. before
 * `bun run db:push`), the persist helper catches the error, logs a warning,
 * and returns [] — so this endpoint degrades to an empty list rather than
 * 500'ing.
 */
export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const jobId = url.searchParams.get("jobId") || undefined;
    const limitParam = Number(url.searchParams.get("limit") || "50");
    const limit = Number.isFinite(limitParam)
      ? Math.min(Math.max(1, limitParam), 500)
      : 50;

    const rows = jobId
      ? await getSchedulerRunsForJob(jobId, limit)
      : await getSchedulerRunHistory(limit);

    return NextResponse.json({ runs: rows });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json(
      { error: msg, runs: [] },
      { status: 500 }
    );
  }
}
