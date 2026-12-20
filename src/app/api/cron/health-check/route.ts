import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { pushToChannels } from "@/lib/edgelog/channels";
import { recordCronRun } from "@/lib/cron-runs";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const STALE_MS = 36 * 60 * 60 * 1000;

function cronAuthorized(req: Request): boolean {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    console.warn("[cron/health-check] CRON_SECRET not set — allowing unauthenticated call (dev only).");
    return true;
  }
  const auth = req.headers.get("authorization") || "";
  return auth.replace(/^Bearer\s+/i, "") === cronSecret;
}

async function run(req: Request) {
  if (!cronAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized — invalid CRON_SECRET" }, { status: 401 });
  }
  const startedAt = new Date();
  try {
    const now = Date.now();
    const [latestRun, snapshot, latestLayerRun, latestGuidedRun] = await Promise.all([
      // NOTE: the refresh cron records pipeline "refresh-macro" (see lib/cron-runs.ts).
      // Querying "macro" here previously matched nothing and reported a phantom stale pipeline every day.
      db.qmMacroRun.findFirst({ where: { pipeline: "refresh-macro" }, orderBy: { startedAt: "desc" } }).catch(() => null),
      db.qmMacroSnapshot.findUnique({ where: { id: "current" } }).catch(() => null),
      db.qmMacroRun.findFirst({ where: { pipeline: "macro-layer" }, orderBy: { startedAt: "desc" } }).catch(() => null),
      db.qmMacroRun.findFirst({ where: { pipeline: "guided-brief" }, orderBy: { startedAt: "desc" } }).catch(() => null),
    ]);

    const problems: string[] = [];
    const runAgeMs = latestRun ? now - new Date(latestRun.finishedAt ?? latestRun.startedAt).getTime() : null;
    if (!latestRun) problems.push("no macro pipeline run on record");
    else if (latestRun.status === "failed" && runAgeMs != null && runAgeMs > 12 * 60 * 60 * 1000) {
      problems.push(`latest macro run FAILED ${Math.round(runAgeMs / 3600000)}h ago: ${latestRun.error ?? "unknown error"}`);
    } else if (runAgeMs != null && runAgeMs > STALE_MS) {
      problems.push(`latest macro run finished ${Math.round(runAgeMs / 3600000)}h ago (status ${latestRun.status}) — stale beyond 36h`);
    }

    // Dead-man checks: the sub-daily macro-layer jobs (GitHub Actions, every
    // 15-30 min) and the daily guided brief must keep writing run rows.
    // GitHub Actions can skip runs silently, which is how actuals were lost
    // before — if nobody has written a run row recently, say so loudly.
    const layerAgeMs = latestLayerRun
      ? now - new Date(latestLayerRun.finishedAt ?? latestLayerRun.startedAt).getTime()
      : null;
    if (!latestLayerRun) {
      problems.push("no macro-layer run on record (15m/30m/daily/weekly jobs may not be running — check GitHub Actions + CRON_SECRET)");
    } else if (layerAgeMs != null && layerAgeMs > 3 * 60 * 60 * 1000) {
      problems.push(`latest macro-layer run finished ${Math.round(layerAgeMs / 3600000)}h ago — sub-daily jobs look stalled (check GitHub Actions)`);
    }
    const guidedAgeMs = latestGuidedRun
      ? now - new Date(latestGuidedRun.finishedAt ?? latestGuidedRun.startedAt).getTime()
      : null;
    if (!latestGuidedRun) {
      problems.push("no guided-brief run on record (daily 06:30 UTC cron may not be running)");
    } else if (guidedAgeMs != null && guidedAgeMs > 26 * 60 * 60 * 1000) {
      // Tighter than STALE_MS: the brief runs daily at 06:30 UTC and this
      // check runs at 12:30, so a missed today means yesterday's is 30h old
      // — alert the same day instead of waiting for a second miss.
      problems.push(`latest guided brief finished ${Math.round(guidedAgeMs / 3600000)}h ago - daily brief looks stalled`);
    }

    const snapAgeMs = snapshot ? now - new Date(snapshot.generatedAt).getTime() : null;
    if (!snapshot) problems.push("no macro snapshot in DB");
    else if (snapAgeMs != null && snapAgeMs > STALE_MS) {
      problems.push(`macro snapshot is ${Math.round(snapAgeMs / 3600000)}h old — pages may be showing stale data`);
    }

    const stale = problems.length > 0;
    let sent: string[] = [];
    if (stale) {
      sent = await pushToChannels({
        title: "Quant Macro pipeline stale",
        message: problems.join("\n"),
        severity: "high",
        emoji: "🚨",
      });
    }
    await recordCronRun("health-check", startedAt, "success", problems.length ? problems.join("; ") : null);
    return NextResponse.json({
      ok: !stale,
      stale,
      problems,
      latestRun: latestRun ? { status: latestRun.status, pipeline: latestRun.pipeline, startedAt: latestRun.startedAt, finishedAt: latestRun.finishedAt, ageHours: runAgeMs != null ? Math.round(runAgeMs / 360000) / 10 : null } : null,
      snapshotAgeHours: snapAgeMs != null ? Math.round(snapAgeMs / 360000) / 10 : null,
      macroLayerAgeHours: layerAgeMs != null ? Math.round(layerAgeMs / 360000) / 10 : null,
      guidedBriefAgeHours: guidedAgeMs != null ? Math.round(guidedAgeMs / 360000) / 10 : null,
      sent,
    });
  } catch (e: unknown) {
    await recordCronRun("health-check", startedAt, "failed", e instanceof Error ? e.message : String(e));
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}

export async function GET(req: Request) {
  return run(req);
}
export async function POST(req: Request) {
  return run(req);
}
