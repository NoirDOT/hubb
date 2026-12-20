// ─── /api/cron/macro-layer ───────────────────────────────────────────────────
//
// Called by GitHub Actions (.github/workflows/macro-layer.yml) with
// Authorization: Bearer <CRON_SECRET>.
//
// ?job=30m    headlines, headline reactions, triggers, situations
// ?job=15m    calendar refresh + advisor notes + call log + scoring
// ?job=daily  rate path, daily bars, revisions, gap check
// ?job=weekly regime v2 snapshot
//
// Vercel Hobby cron is daily-only, so the sub-daily ticks come from Actions.

import { NextResponse } from "next/server";
import { recordCronRun } from "@/lib/cron-runs";
import {
  runMacroLayerJob,
  MACRO_LAYER_JOBS,
  type MacroLayerJob,
} from "@/lib/quant-macro/macro-layer";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

function cronAuthorized(req: Request): boolean {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    console.warn("[cron/macro-layer] CRON_SECRET not set — allowing unauthenticated call (dev only).");
    return true;
  }
  const auth = req.headers.get("authorization") || "";
  return auth.replace(/^Bearer\s+/i, "") === cronSecret;
}

async function run(req: Request) {
  if (!cronAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized — invalid CRON_SECRET" }, { status: 401 });
  }
  const url = new URL(req.url);
  const jobParam = url.searchParams.get("job") || "30m";
  if (!MACRO_LAYER_JOBS.includes(jobParam as MacroLayerJob)) {
    return NextResponse.json(
      { ok: false, error: `Unknown job "${jobParam}". Use one of: ${MACRO_LAYER_JOBS.join(", ")}` },
      { status: 400 }
    );
  }
  const job = jobParam as MacroLayerJob;
  const startedAt = new Date();
  try {
    const result = await runMacroLayerJob(job, startedAt);
    await recordCronRun("macro-layer", startedAt, "success");
    return NextResponse.json({ ok: true, ...result });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    await recordCronRun("macro-layer", startedAt, "failed", msg);
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}

export async function GET(req: Request) {
  return run(req);
}
export async function POST(req: Request) {
  return run(req);
}
