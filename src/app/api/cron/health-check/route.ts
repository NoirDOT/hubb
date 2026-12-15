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
    const [latestRun, snapshot] = await Promise.all([
      db.qmMacroRun.findFirst({ where: { pipeline: "macro" }, orderBy: { startedAt: "desc" } }).catch(() => null),
      db.qmMacroSnapshot.findUnique({ where: { id: "current" } }).catch(() => null),
    ]);

    const problems: string[] = [];
    const runAgeMs = latestRun ? now - new Date(latestRun.finishedAt ?? latestRun.startedAt).getTime() : null;
    if (!latestRun) problems.push("no macro pipeline run on record");
    else if (latestRun.status === "failed" && runAgeMs != null && runAgeMs > 12 * 60 * 60 * 1000) {
      problems.push(`latest macro run FAILED ${Math.round(runAgeMs / 3600000)}h ago: ${latestRun.error ?? "unknown error"}`);
    } else if (runAgeMs != null && runAgeMs > STALE_MS) {
      problems.push(`latest macro run finished ${Math.round(runAgeMs / 3600000)}h ago (status ${latestRun.status}) — stale beyond 36h`);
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
