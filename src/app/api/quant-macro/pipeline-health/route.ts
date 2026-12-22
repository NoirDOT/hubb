import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { channelRoutingStatus } from "@/lib/channels-routing";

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
  { pipeline: "macro-layer", label: "Macro layer jobs" },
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

    // Actuals-capture proof in the UI (no terminal needed): how many logged
    // releases have real actuals, per surprise kind, and the latest one.
    const eventActuals = await Promise.all(
      (["consensus", "proxy"] as const).map(async (kind) => {
        try {
          const [total, withActual, latest] = await Promise.all([
            db.qmEvent.count({ where: { surpriseKind: kind } }),
            db.qmEvent.count({ where: { surpriseKind: kind, actual: { not: null } } }),
            db.qmEvent.findFirst({
              where: { surpriseKind: kind, actual: { not: null } },
              orderBy: { releaseTsUtc: "desc" },
              select: { releaseTsUtc: true },
            }),
          ]);
          return {
            kind,
            total,
            withActual,
            latestActualAt: latest ? latest.releaseTsUtc.toISOString() : null,
          };
        } catch {
          return { kind, total: null, withActual: null, latestActualAt: null };
        }
      })
    );

    return NextResponse.json({
      generatedAt: new Date().toISOString(),
      crons: runs,
      snapshot: snapshot
        ? { at: snapshot.generatedAt.toISOString(), source: snapshot.source }
        : null,
      eventActuals,
      channels: channelRoutingStatus(),
    });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}
