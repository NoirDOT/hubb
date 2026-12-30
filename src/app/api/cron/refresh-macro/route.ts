import { NextResponse } from "next/server";
import { runMacroPipeline } from "@/lib/quant-macro/engine";
import { recordCronRun } from "@/lib/cron-runs";

// ─────────────────────────────────────────────────────────────────────────────
// /api/cron/refresh-macro — Vercel Cron endpoint.
//
// Vercel Cron hits this daily (see vercel.json). GitHub Actions hits it every
// 3 hours (see .github/workflows/refresh-macro.yml), since Vercel Hobby cron
// is limited to once per day.
// It runs the full macro pipeline (FRED + Yahoo + ForexFactory + RSS +
// classify) and overwrites the "current" snapshot, so Quant Macro pages
// always have fresh data without anyone manually clicking "Run Macro Pipeline".
//
// Security: Vercel Cron sends an Authorization: Bearer <CRON_SECRET> header.
// We validate it against the CRON_SECRET env var. Without it, anyone could
// trigger the 2-minute pipeline and rack up FRED/Gemini quota. If CRON_SECRET
// is unset, we allow the call (dev convenience) but log a warning.
//
// Vercel Cron config (vercel.json):
//   { "crons": [{ "path": "/api/cron/refresh-macro", "schedule": "0 6 * * *" }] }
//
// Schedule: Vercel daily at 06:00 UTC; GitHub Actions every 3 hours.
//
// To enable on Vercel:
//   1. vercel.json is already committed (see root)
//   2. Set CRON_SECRET env var in Vercel (any random string — `openssl rand -hex 16`)
//   3. Vercel → Settings → Cron Jobs → verify the job is registered
// ─────────────────────────────────────────────────────────────────────────────

export const dynamic = "force-dynamic";
export const maxDuration = 120; // 2 min — the pipeline can take 30-60s

export async function GET(req: Request) {
  return runPipeline(req);
}
export async function POST(req: Request) {
  return runPipeline(req);
}

async function runPipeline(req: Request) {
  // ── Auth: validate CRON_SECRET (Vercel Cron sends Bearer token) ──
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret) {
    const auth = req.headers.get("authorization") || "";
    const token = auth.replace(/^Bearer\s+/i, "");
    if (token !== cronSecret) {
      return NextResponse.json({ error: "Unauthorized — invalid CRON_SECRET" }, { status: 401 });
    }
  } else {
    console.warn("[cron/refresh-macro] CRON_SECRET not set — allowing unauthenticated call (dev only).");
  }

  const startedAt = new Date();
  try {
    const result = await runMacroPipeline();
    await recordCronRun("refresh-macro", startedAt, "success");
    return NextResponse.json({
      ok: true,
      source: result.source,
      runId: result.runId,
      timestamp: result.payload.timestamp,
      regime: result.payload.regime?.regime_label,
      newsCount: result.payload.news?.length ?? 0,
      calendarCount: result.payload.calendar?.length ?? 0,
      message: `Cron refresh complete. Regime: ${result.payload.regime?.regime_label ?? "—"}.`,
    });
  } catch (e: unknown) {
    await recordCronRun("refresh-macro", startedAt, "failed", e instanceof Error ? e.message : String(e));
    console.error("[cron/refresh-macro] pipeline failed:", e instanceof Error ? e.message : e);
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : "pipeline failed" },
      { status: 500 }
    );
  }
}
