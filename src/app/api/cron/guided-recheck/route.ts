import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { recordCronRun } from "@/lib/cron-runs";
import { pushToChannels } from "@/lib/edgelog/channels";
import { getRiskLimits } from "@/lib/edgelog/risk-settings";
import { buildGuidedThesis } from "@/lib/quant-macro/guided-thesis";
import {
  loadBriefSnapshot,
  buildBriefFields,
  sendGuidedBrief,
  todayKeyUTC,
} from "@/lib/quant-macro/guided-brief";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// ─────────────────────────────────────────────────────────────────────────────
// /api/cron/guided-recheck — weekdays 14:45 UTC (after US 08:30 ET prints).
// Rebuilds today's thesis from the latest snapshot and compares it with
// the call persisted this morning (or saved by the user). Sends only when
// something actually changed — silent otherwise, no spam.
// ─────────────────────────────────────────────────────────────────────────────

function cronAuthorized(req: Request): boolean {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    console.warn("[cron/guided-recheck] CRON_SECRET not set — allowing unauthenticated call (dev only).");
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
    const snapshot = await loadBriefSnapshot();
    if (!snapshot) {
      await recordCronRun("guided-recheck", startedAt, "failed", "no macro snapshot available");
      return NextResponse.json({ ok: false, error: "No macro snapshot available" }, { status: 503 });
    }
    const limits = await getRiskLimits();
    const thesis = buildGuidedThesis(
      snapshot as any,
      { equity: limits.equity, riskPct: limits.perTradePct, riskUsd: limits.perTradeAmount },
      new Date(),
    );

    const saved = await db.guidedMacroCall
      .findUnique({ where: { dateKey: todayKeyUTC() } })
      .catch(() => null);

    // Morning brief never landed/persisted — send the brief now as catch-up.
    if (!saved) {
      const r = await sendGuidedBrief({ title: `Guided brief — ${thesis.confidence} (afternoon catch-up)` });
      if ("error" in r) {
        await recordCronRun("guided-recheck", startedAt, "failed", r.error);
        return NextResponse.json({ ok: false, error: r.error }, { status: 503 });
      }
      await recordCronRun("guided-recheck", startedAt, "success");
      return NextResponse.json({ ok: true, changed: true, catchUp: true, decision: r.thesis.decision, sent: r.sent });
    }

    const curPair = thesis.card?.pair ?? thesis.candidatePair?.replace(/^(Long|Short)\s+/, "") ?? null;
    const curDir = thesis.card?.direction ?? thesis.candidateDirection ?? null;
    const diffs: string[] = [];
    if (saved.decision !== thesis.decision) diffs.push(`Decision ${saved.decision} → ${thesis.decision}`);
    if (saved.pair && curPair && saved.pair !== curPair) diffs.push(`Pair ${saved.pair} → ${curPair}`);
    if (saved.direction && curDir && saved.direction !== curDir) diffs.push(`Direction ${saved.direction} → ${curDir}`);
    if (saved.confidence !== thesis.confidence) diffs.push(`Confidence ${saved.confidence} → ${thesis.confidence}`);
    const curTrigger = thesis.card?.trigger ?? null;
    if (saved.entry != null && curTrigger != null && Math.abs(saved.entry - curTrigger) > 1e-9) {
      diffs.push(`Trigger ${saved.entry} → ${curTrigger}`);
    }

    if (diffs.length === 0) {
      await recordCronRun("guided-recheck", startedAt, "success");
      return NextResponse.json({ ok: true, changed: false, sent: [] });
    }

    // Persist new thesis as the day's record only if the existing row was
    // cron-created (never overwrite a user's manual save).
    let cronCreated = false;
    try {
      cronCreated = JSON.parse(saved.thesisJson ?? "{}")._cronCreated === true;
    } catch { /* manual row */ }
    if (cronCreated) {
      await db.guidedMacroCall.update({
        where: { id: saved.id },
        data: {
          decision: thesis.decision,
          pair: curPair,
          direction: curDir,
          confidence: thesis.confidence,
          entry: curTrigger,
          stop: thesis.card?.stop ?? null,
          target: thesis.card?.target ?? null,
          riskReward: thesis.card?.riskReward ?? null,
          thesisJson: JSON.stringify({ ...thesis, _cronCreated: true }),
        },
      }).catch(() => {});
    }

    const fields = await buildBriefFields(thesis, snapshot, { changedParts: diffs });
    const site = process.env.NEXTAUTH_URL;
    const sent = await pushToChannels({
      title: `Guided recheck — thesis changed (${thesis.confidence})`,
      message: `${thesis.headline}\n\n${thesis.plainSummary}`,
      severity: thesis.decision === "guided_trade" ? "medium" : "low",
      emoji: "🔁",
      fields: fields.length > 0 ? fields : undefined,
      linkUrl: site ? `${site}/?project=quantmacro&section=guided` : undefined,
      linkLabel: "Open today's brief →",
    });
    await recordCronRun("guided-recheck", startedAt, "success");
    return NextResponse.json({ ok: true, changed: true, diffs, sent });
  } catch (e: unknown) {
    await recordCronRun("guided-recheck", startedAt, "failed", e instanceof Error ? e.message : String(e));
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
