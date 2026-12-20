// ─── Macro layer jobs (Phases 1-5 runtime) ───────────────────────────────────
//
// One entry point for the scheduled jobs. Every job is safe to re-run and
// logs its gaps. Jobs:
//   "30m"   headlines, headline reactions, triggers, situations (every 30 min)
//   "15m"   calendar refresh on event days (T-3h..T+6h), advisor notes,
//           Monday brief / daily digest / Friday scorecard, call log + scoring
//   "daily" rate path, daily bars, large revisions, gap check
//   "weekly" regime v2 refit snapshot
//
// Wired to GitHub Actions (.github/workflows/macro-layer.yml) with CRON_SECRET.

import { db } from "@/lib/db";
import { fetchCalendar } from "./calendar";
import { upsertMacroEvent } from "./event-store";
import { logHeadlines } from "./headline-store";
import { scoreRecentHeadlines } from "./headline-reaction";
import { runTriggerCheck } from "./triggers";
import { runSituationTracker } from "./situation-tracker";
import { syncRatePath } from "./rate-path-store";
import { syncPriceBars } from "./price-bars";
import { computeRegimeV2, saveRegimeV2 } from "./regime-v2";
import { checkLargeRevisions } from "./revisions";
import { runWeeklyRhythm } from "./weekly-rhythm";
import { recordEventCalls, scoreEventCalls, gradeAlerts } from "./grading";
import { classifyEvent, applyReleasesToDirectionStates } from "./direction-state";
import { sendAlert, alertAlreadySent } from "./alert-delivery";
import { getMacroSnapshot } from "./persist";
import { refreshEventReactions } from "./event-reactions";

export type MacroLayerJob = "30m" | "15m" | "daily" | "weekly";

export const MACRO_LAYER_JOBS: MacroLayerJob[] = ["30m", "15m", "daily", "weekly"];

function eventDueMs(ev: any): number | null {
  const iso = ev?.release_ts_utc ?? ev?.ts_utc;
  if (iso) {
    const t = Date.parse(iso);
    if (Number.isFinite(t)) return t;
  }
  if (ev?.date && ev?.time && ev.time !== "TBD") {
    const t = Date.parse(`${ev.date}T${ev.time}:00Z`);
    if (Number.isFinite(t)) return t;
  }
  return null;
}

/** Gap check: stale bars, stale headlines, missing events. Sends Discord. */
export async function checkDataGaps(now: Date = new Date()): Promise<{
  gaps: string[];
  alerted: number;
}> {
  const gaps: string[] = [];
  let alerted = 0;

  try {
    const latestBar = await db.qmPriceBar.findFirst({
      where: { interval: "1h" },
      orderBy: { tsUtc: "desc" },
      select: { tsUtc: true },
    });
    if (!latestBar) {
      gaps.push("No 1h price bars stored yet (bars job has not run)");
    } else if (now.getTime() - latestBar.tsUtc.getTime() > 72 * 3600 * 1000) {
      gaps.push(
        `No new 1h price bars in 72h (latest ${latestBar.tsUtc.toISOString().slice(0, 16)} UTC)`
      );
    }

    const latestHeadline = await db.qmHeadline.findFirst({
      orderBy: { firstSeenAt: "desc" },
      select: { firstSeenAt: true },
    });
    if (!latestHeadline) {
      gaps.push("No headlines stored yet (headlines job has not run)");
    } else if (now.getTime() - latestHeadline.firstSeenAt.getTime() > 6 * 3600 * 1000) {
      gaps.push(
        `No new headlines in 6h (latest seen ${latestHeadline.firstSeenAt.toISOString().slice(0, 16)} UTC)`
      );
    }

    const eventCount = await db.qmEvent.count();
    if (eventCount === 0) {
      gaps.push("QmEvent is empty — run the backfill from snapshot history or wait for the next calendar run");
    }
  } catch (e: unknown) {
    gaps.push(`Gap check could not read the database: ${e instanceof Error ? e.message : String(e)}`);
  }

  for (let i = 0; i < gaps.length; i++) {
    const kind = `gap:${i}`;
    if (await alertAlreadySent(kind, 12 * 3600 * 1000)) continue;
    const res = await sendAlert({
      kind,
      title: "Macro layer data gap",
      message: `Data gap:\n${gaps.join("\n")}\nThe advisor will say "no view" while data is stale.`,
      ref: { gaps },
    });
    if (res.sent) alerted++;
  }
  return { gaps, alerted };
}

/** Run one layer job. Never throws: returns a summary object. */
export async function runMacroLayerJob(
  job: MacroLayerJob,
  now: Date = new Date()
): Promise<Record<string, unknown>> {
  if (job === "30m") {
    const headlines = await logHeadlines();
    const reactions = await scoreRecentHeadlines();
    const triggers = await runTriggerCheck();
    const situations = await runSituationTracker();
    const gaps = await checkDataGaps(now);
    return {
      job,
      headlines,
      headlineReactions: reactions,
      triggers: { fired: triggers.triggers.map((t) => t.kind), sent: triggers.sent },
      situations: situations.results.map((s) => `${s.id}:${s.state}`),
      situationAlerts: situations.alerted,
      gaps,
    };
  }

  if (job === "15m") {
    const calendar = await fetchCalendar();
    for (const ev of calendar) {
      await upsertMacroEvent(ev, now, "live");
    }
    // Tier-1 event window check: T-3h .. T+6h.
    const eventDayWindow = calendar.some((ev) => {
      const due = eventDueMs(ev as any);
      if (due == null) return false;
      const impact = String(ev.importance ?? "").toLowerCase();
      if (impact !== "high") return false;
      const cls = classifyEvent(String(ev.event ?? ""));
      if (cls.tier !== "direction_setter") return false;
      const diff = due - now.getTime();
      return diff >= -3 * 3600 * 1000 && diff <= 6 * 3600 * 1000;
    });

    const snapshot = await getMacroSnapshot();
    const events = calendar.length > 0 ? calendar : (snapshot?.calendar ?? []);
    // Apply released Direction-setter prints to the per-currency state.
    const states = await applyReleasesToDirectionStates(calendar, now);
    const rhythm = await runWeeklyRhythm(now);
    const calls = await recordEventCalls({ events, now });
    const scored = await scoreEventCalls(now);
    const alerts = await gradeAlerts(now);
    return {
      job,
      calendarEvents: calendar.length,
      tier1EventWindow: eventDayWindow,
      states,
      rhythm,
      calls,
      scored,
      alerts,
    };
  }

  if (job === "daily") {
    const ratePath = await syncRatePath();
    const bars = await syncPriceBars({ intervals: ["1d"] });
    const revisions = await checkLargeRevisions();
    // Measure each event x pair from the stored bars, then store the tier and
    // the +1d / +5d drift the gate and the advisor read.
    const reactions = await refreshEventReactions(now);
    const gaps = await checkDataGaps(now);
    return { job, ratePath, bars, revisions, reactions, gaps };
  }

  // weekly
  const regime = await computeRegimeV2();
  const saved = await saveRegimeV2(regime);
  return { job, regime, saved };
}
