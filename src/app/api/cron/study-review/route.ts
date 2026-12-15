import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { pushToChannels } from "@/lib/edgelog/channels";
import { recordCronRun } from "@/lib/cron-runs";
import { STUDY_MODULES } from "@/data/macro-study-guide";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// ─────────────────────────────────────────────────────────────────────────────
// /api/cron/study-review — Vercel Cron, Mondays 07:00 UTC.
// Reads the server-synced Study Guide progress and nudges (Discord +
// Telegram) when any skill at level >=3 is due for spaced review
// (7+ days since last review / level-up), mirroring StudyGuidePage.
// Silent when nothing is due.
// ─────────────────────────────────────────────────────────────────────────────

function cronAuthorized(req: Request): boolean {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    console.warn("[cron/study-review] CRON_SECRET not set — allowing unauthenticated call (dev only).");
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
    const row = await db.studyProgress.findUnique({ where: { id: "current" } }).catch(() => null);
    if (!row) {
      await recordCronRun("study-review", startedAt, "success");
      return NextResponse.json({ ok: true, due: 0, sent: [], note: "no server study progress yet" });
    }
    let progress: any;
    try {
      progress = JSON.parse(row.data);
    } catch {
      await recordCronRun("study-review", startedAt, "failed", "corrupt study progress payload");
      return NextResponse.json({ ok: false, error: "corrupt study progress payload" }, { status: 500 });
    }

    const due: string[] = [];
    for (const m of STUDY_MODULES) {
      const level = Number(progress?.levels?.[m.module] ?? 0);
      if (level < 3) continue;
      const ref = progress?.lastReviewAt?.[m.module] ?? progress?.level3At?.[m.module];
      if (!ref) continue;
      const days = (Date.now() - new Date(ref).getTime()) / 86400000;
      if (Number.isFinite(days) && days >= 7) due.push(m.title);
    }

    if (due.length === 0) {
      await recordCronRun("study-review", startedAt, "success");
      return NextResponse.json({ ok: true, due: 0, sent: [] });
    }

    const site = process.env.NEXTAUTH_URL;
    const sent = await pushToChannels({
      title: "Study review due",
      message: `${due.length} skill${due.length === 1 ? "" : "s"} due for spaced review — keep the levels earned:`,
      severity: "low",
      emoji: "🎓",
      fields: due.slice(0, 10).map((t) => ({ name: "📚 Review", value: t })),
      linkUrl: site ? `${site}/?project=quantmacro&section=study-guide` : undefined,
      linkLabel: "Open Study Guide →",
    });
    await recordCronRun("study-review", startedAt, "success");
    return NextResponse.json({ ok: true, due: due.length, sent });
  } catch (e: unknown) {
    await recordCronRun("study-review", startedAt, "failed", e instanceof Error ? e.message : String(e));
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
