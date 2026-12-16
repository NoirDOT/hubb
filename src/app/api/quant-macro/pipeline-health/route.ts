import { NextResponse } from "next/server";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * GET /api/quant-macro/pipeline-health
 * Last recorded run per cron/pipeline (QmMacroRun rows — macro pipeline
 * runs are recorded by the engine; cron wrappers record via lib/cron-runs)
 * plus the current snapshot's age. Powers the PipelineHealthStrip.
 */
const CRONS: Array<{ pipeline: string; label: string }> = [
  { pipeline: "macro", label: "Macro pipeline" },
  { pipeline: "refresh-macro", label: "Daily refresh" },
  { pipeline: "guided-brief", label: "Guided brief" },
  { pipeline: "weekly-recap", label: "Weekly recap" },
  { pipeline: "weekend-review", label: "Weekend review" },
  { pipeline: "health-check", label: "Health check" },
  { pipeline: "study-review", label: "Study review" },
  { pipeline: "guided-recheck", label: "Afternoon recheck" },
];

export async function GET() {
  try {
    const [runs, snapshot] = await Promise.all([
      Promise.all(
        CRONS.map(async ({ pipeline, label }) => {
          const row = await db.qmMacroRun
            .findFirst({ where: { pipeline }, orderBy: { startedAt: "desc" } })
            .catch(() => null);
          return {
            pipeline,
            label,
            status: row?.status ?? null,
            startedAt: row?.startedAt ?? null,
            finishedAt: row?.finishedAt ?? null,
            error: row?.error ?? null,
          };
        }),
      ),
      db.qmMacroSnapshot
        .findUnique({ where: { id: "current" }, select: { generatedAt: true, source: true } })
        .catch(() => null),
    ]);

    return NextResponse.json({
      generatedAt: new Date().toISOString(),
      crons: runs,
      snapshot: snapshot
        ? { at: snapshot.generatedAt.toISOString(), source: snapshot.source }
        : null,
    });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}
