import { db } from "@/lib/db";

/**
 * Cron run recording — every scheduled job appends a QmMacroRun row so the
 * pipeline health strip can show last-run times per cron (and failures
 * stay visible instead of silent). Never throws: recording must never
 * break the job it is measuring.
 */
export type CronPipelineName =
  | "refresh-macro"
  | "guided-brief"
  | "weekly-recap"
  | "weekend-review"
  | "health-check"
  | "study-review"
  | "guided-recheck"
  | "macro-layer";

export async function recordCronRun(
  pipeline: CronPipelineName,
  startedAt: Date,
  status: "success" | "failed",
  error?: string | null,
): Promise<void> {
  try {
    await db.qmMacroRun.create({
      data: {
        pipeline,
        startedAt,
        finishedAt: new Date(),
        status,
        error: error ? error.slice(0, 500) : null,
        fredApiKeyPresent: !!process.env.FRED_API_KEY,
        durationMs: Date.now() - startedAt.getTime(),
      },
    });
  } catch (e: unknown) {
    console.warn(
      `[cron-runs] failed to record ${pipeline} run:`,
      e instanceof Error ? e.message : e,
    );
  }
}
