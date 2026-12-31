// ─── Macro layer jobs (Phases 1-5 runtime) ───────────────────────────────────
//
// One entry point for the scheduled jobs. Every job is safe to re-run and
// logs its gaps. Jobs:
//   "30m"   headlines, headline reactions, triggers, situations (every 30 min)
//   "15m"   calendar refresh on event days (T-3h..T+6h), advisor notes,
//           Monday brief / daily digest / Friday scorecard, call log + scoring
//   "daily" rate path, bars (1d + reaction-pair 1h), large revisions,
//           measured reactions for BOTH surprise kinds (consensus, then
//           proxy — never mixed), direction-state backfill; on Saturdays a
//           calendar sweep before the weekly feed rolls over plus the FRED
//           proxy sync, gap check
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
import { syncPriceBars, PRICE_SYMBOLS } from "./price-bars";
import { FX_SYMBOLS } from "./fx-universe";
import { computeRegimeV2, saveRegimeV2 } from "./regime-v2";
import { checkLargeRevisions } from "./revisions";
import { runWeeklyRhythm } from "./weekly-rhythm";
import { recordEventCalls, scoreEventCalls, gradeAlerts } from "./grading";
import { classifyEvent, applyReleasesToDirectionStates } from "./direction-state";
import { sendAlert, alertAlreadySent } from "./alert-delivery";
import { getMacroSnapshot } from "./persist";
import { refreshEventReactions } from "./event-reactions";
import { syncFredProxyEvents } from "./fred-proxy-backfill";
import { fetchSecondaryCalendar, compareCalendars } from "./calendar-secondary";
import { backfillDirectionStates } from "./direction-state-backfill";
import { getImplicationsReport } from "./implications-report";
import { pushToChannels } from "@/lib/edgelog/channels";
import { ingestFedCommentary, scorePendingComments } from "./cb-commentary";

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
    let calendar = await fetchCalendar();
    for (const ev of calendar) {
      await upsertMacroEvent(ev, now, "live");
    }
    // Secondary source cross-check (mirror host): if the primary feed came
    // back empty, capture from the mirror so actuals aren't lost; either
    // way, alert when the two disagree or one side goes quiet.
    let secondaryCheck: ReturnType<typeof compareCalendars> | null = null;
    let secondaryFallbackUsed = false;
    try {
      const secondary = await fetchSecondaryCalendar();
      secondaryCheck = compareCalendars(calendar, secondary);
      if (calendar.length === 0 && secondary.length > 0) {
        for (const ev of secondary) {
          await upsertMacroEvent(ev, now, "live-secondary");
        }
        calendar = secondary;
        secondaryFallbackUsed = true;
      }
      const disagreements = secondaryCheck.forecastDisagreements.length;
      const secondarySilent = secondary.length === 0 && calendar.length > 10;
      // Deduped like the gap alerts: a persistent disagreement must not spam
      // Discord every 15 minutes.
      if ((disagreements >= 3 || secondarySilent) && !(await alertAlreadySent("calendar-secondary", 12 * 3600 * 1000))) {
        await sendAlert({
          kind: "calendar-secondary",
          title: "Calendar feeds disagree",
          message:
            `Primary events: ${secondaryCheck.primaryCount}, mirror: ${secondaryCheck.secondaryCount}, matched: ${secondaryCheck.matched}.\n` +
            (secondarySilent
              ? "Mirror returned nothing while primary has events — mirror may be down.\n"
              : "") +
            (disagreements > 0
              ? `Forecast disagreements (${disagreements}):\n${secondaryCheck.forecastDisagreements.slice(0, 5).join("\n")}`
              : "No forecast disagreements."),
          ref: { comparison: secondaryCheck },
        }).catch(() => null);
      }
    } catch {
      secondaryCheck = null;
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
      secondaryCheck: secondaryCheck
        ? {
            secondaryCount: secondaryCheck.secondaryCount,
            matched: secondaryCheck.matched,
            forecastDisagreements: secondaryCheck.forecastDisagreements.length,
            missingInSecondary: secondaryCheck.missingInSecondary.length,
            missingInPrimary: secondaryCheck.missingInPrimary.length,
            fallbackUsed: secondaryFallbackUsed,
          }
        : "unavailable",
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
    // Daily bars for the full 28-cross G8 universe plus the core context
    // symbols (JP225, VIX, DXY, gold, oil, S&P, TNX). Daily-only keeps this
    // inside the job timeout; intraday bars stay core-only (below).
    const bars = await syncPriceBars({
      symbols: [...new Set([...PRICE_SYMBOLS, ...FX_SYMBOLS])],
      intervals: ["1d"],
    });
    // 1h bars for the reaction pairs only: they feed the whipsaw measure.
    // The full 1h/15m sync stays out of the daily job (the 15m job and
    // manual runs cover it) to keep this job inside its timeout. Pairs
    // without 1h bars still get measured +1d/+5d drift from daily bars.
    const bars1h = await syncPriceBars({
      // 1h whipsaw bars for the traded core only; the other 24 crosses are
      // measured on daily drift (see event-reactions.ts).
      symbols: ["EURUSD=X", "GBPUSD=X", "AUDCHF=X", "^N225"],
      intervals: ["1h"],
    });
    const revisions = await checkLargeRevisions();

    // Saturday sweep: re-fetch the weekly calendar and upsert before the
    // feed rolls over to the next week, so Friday actuals are captured even
    // if a weekday 15m run was skipped. The workflow also calls "daily"
    // again on Saturday evening as a second chance.
    let saturdaySweep: { ran: false } | { ran: true; events: number } = { ran: false };
    if (now.getUTCDay() === 6) {
      const calendar = await fetchCalendar();
      for (const ev of calendar) {
        await upsertMacroEvent(ev, now, "saturday-sweep");
      }
      saturdaySweep = { ran: true, events: calendar.length };
    }

    // FRED proxy sync (Saturdays only): refreshes the rolling-mean prints so
    // US actuals never depend solely on the calendar feed surviving the week.
    let fredProxy: Awaited<ReturnType<typeof syncFredProxyEvents>> | null = null;
    if (now.getUTCDay() === 6) {
      fredProxy = await syncFredProxyEvents();
    }

    // Measure each event x pair from the stored bars, then store the tier and
    // the +1d / +5d drift the gate and the advisor read. The two surprise
    // kinds are measured in separate passes and never pooled.
    const reactionsConsensus = await refreshEventReactions(now, "consensus");
    const reactionsProxy = await refreshEventReactions(now, "proxy");

    // Replay any stored prints not yet reflected in the direction states
    // (incremental: only releases after each currency's latest state).
    const directionStates = await backfillDirectionStates({ now });

    const gaps = await checkDataGaps(now);
    return {
      job,
      ratePath,
      bars,
      bars1h,
      revisions,
      saturdaySweep,
      fredProxy: fredProxy
        ? {
            created: fredProxy.created,
            updated: fredProxy.updated,
            skippedConsensus: fredProxy.skippedConsensus,
            skippedUnverifiedDate: fredProxy.skippedUnverifiedDate,
            errors: fredProxy.errors,
          }
        : "skipped (not Saturday)",
      reactionsConsensus,
      reactionsProxy,
      directionStates,
      gaps,
    };
  }

  // weekly
  const regime = await computeRegimeV2();
  const saved = await saveRegimeV2(regime);
  // Commentary tracker: ingest new Fed documents from the official RSS feeds
  // and score a few pending rows. Both are best-effort — the weekly snapshot
  // must never fail because a feed or the LLM was down.
  let commentary: { ingested: number; scored: number } | "skipped" = "skipped";
  try {
    const ing = await ingestFedCommentary();
    const sc = await scorePendingComments(3);
    commentary = { ingested: ing.inserted, scored: sc.scored };
  } catch {
    commentary = "skipped";
  }
  // Quarterly implications report: first weekly run of Jan/Apr/Jul/Oct.
  // Groups scored calls by currency × event with hit rates + intervals.
  let implicationsSent = false;
  try {
    const month = now.getUTCMonth(); // 0-based: Jan=0, Apr=3, Jul=6, Oct=9
    const isQuarterStartWeek = [0, 3, 6, 9].includes(month) && now.getUTCDate() <= 7;
    if (isQuarterStartWeek) {
      const groups = await getImplicationsReport();
      if (groups.length > 0) {
        const lines = groups
          .slice(0, 12)
          .map(
            (g) =>
              `${g.currency} ${g.eventCode}: ${g.hits}/${g.n} right (${g.hitRatePct}%
              ${g.ciLoPct != null && g.ciHiPct != null ? `[${g.ciLoPct}–${g.ciHiPct}%]` : ""})`,
          )
          .join("\n");
        await pushToChannels(
          {
            title: `Quarterly implications report — ${now.toISOString().slice(0, 10)}`,
            message: `Scored event calls by currency × event (hit rate with 95% interval):\n${lines}`,
            severity: "low",
          },
          "macro",
        );
        implicationsSent = true;
      }
    }
  } catch (e: unknown) {
    console.warn(`  [IMPLICATIONS] quarterly send failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  return { job, regime, saved, commentary, implicationsSent };
}
