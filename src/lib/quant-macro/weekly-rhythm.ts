// ─── Weekly rhythm: Monday brief, event notes, daily digest, Friday scorecard
//
// Delivered to Discord and logged in QmAlert. Every note is built from engine
// data and checked by the number guard before it is sent. Duplicate sends are
// blocked by a kind key per day / event / stage.

import type { CalendarEvent, MacroDataPayload } from "./types";
import { getMacroSnapshot } from "./persist";
import { getAllDirectionStates } from "./direction-state";
import { buildGateJson } from "./gate";
import { buildEventNote } from "./advisor-note";
import {
  buildEventResultNote,
  type EventResultInput,
  type ResultStage,
} from "./event-result-note";
import { loadEventResultInput } from "./event-result-data";
import { getPreferredEventReactionMap } from "./event-reactions";
import { measuredForCurrencyEvent } from "./reaction-scores";
import { sendAlert, logAlert, alertAlreadySent } from "./alert-delivery";
import { getPropConfig } from "./prop-config";
import { quarterlyBrier, getScoredCalls } from "./grading";
import { upcomingPoliticalEvents } from "./political-events";
import { getLatestRegimeV2, isRegimeV2Fresh, regimeV2Label } from "./regime-v2";

export type NoteStage = "T-24h" | "T-1h" | "T+30m";

const STAGE_OFFSET_MIN: Record<NoteStage, number> = {
  "T-24h": -24 * 60,
  "T-1h": -60,
  "T+30m": 30,
};

/** Result-card stages, in minutes after release. */
const RESULT_STAGE_OFFSET_MIN: Record<ResultStage, number> = {
  "T+30m": 30,
  "T+2h": 120,
};

/**
 * How long a result card stays due after its stage time. The 15m cron is
 * best-effort, so a card that misses its slot still goes out later labelled.
 */
const RESULT_CATCHUP_MS = 12 * 3600 * 1000;

function eventTimeMs(ev: CalendarEvent): number | null {
  const iso = (ev as { release_ts_utc?: string; ts_utc?: string }).release_ts_utc ??
    (ev as { ts_utc?: string }).ts_utc;
  if (iso) {
    const t = Date.parse(iso);
    if (Number.isFinite(t)) return t;
  }
  if (ev.date && ev.time && ev.time !== "TBD") {
    const t = Date.parse(`${ev.date}T${ev.time}:00Z`);
    if (Number.isFinite(t)) return t;
  }
  return null;
}

/** High-impact events whose note for one stage is due now (within ±10 min). */
export function eventNotesDue(
  events: CalendarEvent[],
  now: Date
): Array<{ stage: NoteStage; ev: CalendarEvent; releaseMs: number }> {
  const out: Array<{ stage: NoteStage; ev: CalendarEvent; releaseMs: number }> = [];
  const nowMs = now.getTime();
  for (const ev of events) {
    const impact = String(ev.importance ?? (ev as { impact?: string }).impact ?? "low").toLowerCase();
    if (impact !== "high") continue;
    const releaseMs = eventTimeMs(ev);
    if (releaseMs == null) continue;
    for (const stage of Object.keys(STAGE_OFFSET_MIN) as NoteStage[]) {
      const dueMs = releaseMs + STAGE_OFFSET_MIN[stage] * 60000;
      if (Math.abs(nowMs - dueMs) <= 10 * 60000) {
        out.push({ stage, ev, releaseMs });
      }
    }
  }
  return out;
}

/** High-impact events whose result card is due now (stage time .. +12h). */
export function eventResultsDue(
  events: CalendarEvent[],
  now: Date
): Array<{ stage: ResultStage; ev: CalendarEvent; releaseMs: number; lateMinutes: number }> {
  const out: Array<{ stage: ResultStage; ev: CalendarEvent; releaseMs: number; lateMinutes: number }> = [];
  const nowMs = now.getTime();
  for (const ev of events) {
    const impact = String(ev.importance ?? (ev as { impact?: string }).impact ?? "low").toLowerCase();
    if (impact !== "high") continue;
    const releaseMs = eventTimeMs(ev);
    if (releaseMs == null) continue;
    for (const stage of Object.keys(RESULT_STAGE_OFFSET_MIN) as ResultStage[]) {
      const dueMs = releaseMs + RESULT_STAGE_OFFSET_MIN[stage] * 60000;
      if (nowMs >= dueMs && nowMs <= dueMs + RESULT_CATCHUP_MS) {
        out.push({
          stage,
          ev,
          releaseMs,
          lateMinutes: Math.max(0, Math.round((nowMs - dueMs) / 60000)),
        });
      }
    }
  }
  return out;
}

/** Send every post-event result card due now (T+30m, T+2h), each bucket-labelled. */
export async function runEventResults(now: Date = new Date()): Promise<{
  due: number;
  sent: number;
  rejectedByGuard: number;
}> {
  const payload = await loadSnapshotSafe();
  const due = eventResultsDue(((payload?.calendar ?? []) as CalendarEvent[]) ?? [], now);
  if (due.length === 0) return { due: 0, sent: 0, rejectedByGuard: 0 };
  let sent = 0;
  let rejectedByGuard = 0;
  for (const { stage, ev, releaseMs, lateMinutes } of due) {
    const ccy = String(ev.currency ?? "").toUpperCase();
    const eventCode = `${ccy}_${String(ev.event ?? "").toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`;
    const kind = `result:${eventCode}:${new Date(releaseMs).toISOString()}:${stage}`;
    if (await alertAlreadySent(kind, 5 * 24 * 3600 * 1000)) continue;

    let built: { input: EventResultInput; text: string; guard: { ok: boolean; missing: string[] } } | null = null;
    try {
      const { input } = await loadEventResultInput({ ev, releaseMs, now, stage, lateMinutes });
      const note = buildEventResultNote(input);
      built = { input, text: note.text, guard: note.guard };
    } catch {
      built = null;
    }
    if (!built) {
      await logAlert({
        kind: `${kind}:data-missing`,
        title: `Result card could not be built (${ccy} ${ev.event})`,
        message: `No stored data for the result card of ${ccy} ${ev.event} at ${new Date(releaseMs).toISOString()}.`,
      });
      continue;
    }
    if (!built.guard.ok) {
      rejectedByGuard++;
      await logAlert({
        kind: `${kind}:rejected`,
        title: `Result card rejected by number guard (${ccy} ${ev.event})`,
        message: `Rejected numbers: ${built.guard.missing.join(", ")}\n\n${built.text}`,
        ref: { missing: built.guard.missing },
      });
      continue;
    }
    const res = await sendAlert({
      kind,
      title: `${stage} result: ${ccy} ${ev.event}`,
      message: built.text,
      ref: { text: built.text, guard: built.guard, bucket: built.input.bucket },
    });
    if (res.id) sent++;
  }
  return { due: due.length, sent, rejectedByGuard };
}

/** One-line note for a day-shifter (PPI, PMI, retail sales, claims). */
export function dayShifterLine(ev: CalendarEvent): string {
  const ccy = String(ev.currency ?? "").toUpperCase();
  const fc = String(ev.forecast ?? "").trim();
  return `${ccy} ${ev.event}: day-shifter only. ${
    fc ? `Forecast ${fc}; ` : ""
  }can nudge the intraday bias for about a day. It does not change the direction state.`;
}

async function loadSnapshotSafe(): Promise<MacroDataPayload | null> {
  try {
    const snap = await getMacroSnapshot();
    if (!snap) return null;
    return snap as unknown as MacroDataPayload;
  } catch {
    return null;
  }
}

/** Regime label: fresh regime v2 snapshot first, else the snapshot label. */
async function regimeLabelFor(snapshotLabel: string | null | undefined, now: Date): Promise<string> {
  const v2 = await getLatestRegimeV2();
  if (v2 && isRegimeV2Fresh(v2, now)) return regimeV2Label(v2);
  return snapshotLabel ? String(snapshotLabel) : "unknown";
}

async function sendOnce(kind: string, title: string, message: string, ref?: unknown): Promise<boolean> {
  if (await alertAlreadySent(kind, 5 * 24 * 3600 * 1000)) return false;
  const res = await sendAlert({ kind, title, message, ref });
  return res.id != null;
}

/** Send every advisor note that is due now (T-24h, T-1h, T+30m). */
export async function runAdvisorNotes(now: Date = new Date()): Promise<{
  due: number;
  sent: number;
  rejectedByGuard: number;
}> {
  const payload = await loadSnapshotSafe();
  const events = payload?.calendar ?? [];
  const due = eventNotesDue(events, now);
  let sent = 0;
  let rejectedByGuard = 0;
  if (due.length === 0) return { due: 0, sent: 0, rejectedByGuard: 0 };

  const states = await getAllDirectionStates();
  const regimeLabel = await regimeLabelFor(payload?.regime?.regime_label, now);
  const { map: eventReactions, surpriseKind } = await getPreferredEventReactionMap();
  const gate = buildGateJson({
    events,
    now,
    regime: regimeLabel,
    bias: "neutral",
    directionStates: states,
    eventReactions,
    surpriseKind,
  });
  const prop = getPropConfig();

  for (const { stage, ev, releaseMs } of due) {
    const ccy = String(ev.currency ?? "").toUpperCase();
    const eventCode = `${ccy}_${String(ev.event ?? "").toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`;
    const kind = `note:${eventCode}:${new Date(releaseMs).toISOString()}:${stage}`;
    if (await alertAlreadySent(kind, 5 * 24 * 3600 * 1000)) continue;

    // No gate decision means the event is outside the 24h window. Pass null
    // so the note never prints TRADE for a far event.
    const gateDecision = gate.decisions[ccy];
    const note = buildEventNote({
      currency: ccy,
      event: String(ev.event ?? ""),
      eventCode,
      releaseTsUtc: new Date(releaseMs).toISOString(),
      nowUtc: now.toISOString(),
      blackoutMinutes: prop.blackoutMinutes,
      regime: regimeLabel ? { label: regimeLabel } : null,
      directionState: states[ccy] ?? null,
      gate: gateDecision
        ? { decision: gateDecision, digestState: gate.digest_state }
        : null,
      measured: measuredForCurrencyEvent(eventReactions, ccy, eventCode),
    });

    if (!note.guard.ok) {
      rejectedByGuard++;
      await logAlert({
        kind: `${kind}:rejected`,
        title: `Note rejected by number guard (${ccy} ${ev.event})`,
        message: `Rejected numbers: ${note.guard.missing.join(", ")}\n\n${note.text}`,
        ref: { missing: note.guard.missing },
      });
      continue;
    }
    const res = await sendAlert({
      kind,
      title: `${stage} note: ${ccy} ${ev.event}`,
      message: note.text,
      ref: { text: note.text, guard: note.guard },
    });
    if (res.id) sent++;
  }
  return { due: due.length, sent, rejectedByGuard };
}

function fmtDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/** Monday brief: events in your time, regime, what's priced, gate, posture. */
export async function sendMondayBrief(now: Date = new Date()): Promise<boolean> {
  if (now.getUTCDay() !== 1) return false;
  const payload = await loadSnapshotSafe();
  const events = (payload?.calendar ?? []).filter(
    (e) => String(e.importance ?? "").toLowerCase() === "high"
  );
  const states = await getAllDirectionStates();
  const regimeLabel = await regimeLabelFor(payload?.regime?.regime_label, now);
  const { map: eventReactions, surpriseKind } = await getPreferredEventReactionMap();
  const gate = buildGateJson({
    events: payload?.calendar ?? [],
    now,
    regime: regimeLabel,
    directionStates: states,
    eventReactions,
    surpriseKind,
  });
  const lines: string[] = [`MACRO WEEK — ${fmtDay(now)}`];
  lines.push(`Regime: ${regimeLabel}.`);
  if (events.length === 0) {
    lines.push("No high-impact events in the current calendar window.");
  } else {
    lines.push("High-impact events (UTC / Lagos):");
    for (const ev of events.slice(0, 10)) {
      const ms = eventTimeMs(ev);
      if (ms == null) continue;
      const u = new Date(ms);
      const utc = `${String(u.getUTCHours()).padStart(2, "0")}:${String(u.getUTCMinutes()).padStart(2, "0")}`;
      const lag = new Date(ms + 3600000);
      const lagos = `${String(lag.getUTCHours()).padStart(2, "0")}:${String(lag.getUTCMinutes()).padStart(2, "0")}`;
      const ccy = String(ev.currency ?? "").toUpperCase();
      lines.push(`- ${ev.currency} ${ev.event}: ${utc} UTC / ${lagos} Lagos, gate ${gate.decisions[ccy] ?? "not active yet"}`);
    }
  }
  const stateLines = Object.values(states).map((s) => `${s.currency} ${s.stance}`);
  lines.push(`Direction states: ${stateLines.length ? stateLines.join(", ") : "none set yet"}.`);
  const pol = upcomingPoliticalEvents(now, 14);
  if (pol.length) {
    lines.push(`Political dates: ${pol.map((p) => `${p.date} ${p.region} — ${p.event}`).join("; ")}.`);
  }
  lines.push("Posture: context and gate, not entry signals. No trade on another person's idea.");
  return sendOnce(`rhythm:monday:${fmtDay(now)}`, "Monday macro brief", lines.join("\n"), gate);
}

/** Daily digest: today's events, digest states, gate and states. */
export async function sendDailyDigest(now: Date = new Date()): Promise<boolean> {
  const payload = await loadSnapshotSafe();
  const events = payload?.calendar ?? [];
  const states = await getAllDirectionStates();
  const regimeLabel = await regimeLabelFor(payload?.regime?.regime_label, now);
  const { map: eventReactions, surpriseKind } = await getPreferredEventReactionMap();
  const gate = buildGateJson({
    events,
    now,
    regime: regimeLabel,
    directionStates: states,
    eventReactions,
    surpriseKind,
  });
  const dayStart = new Date(now);
  dayStart.setUTCHours(0, 0, 0, 0);
  const dayEnd = new Date(dayStart.getTime() + 86400000);
  const todays = events
    .filter((ev) => {
      const ms = eventTimeMs(ev);
      return ms != null && ms >= dayStart.getTime() && ms < dayEnd.getTime();
    })
    .map((ev) => `${ev.currency} ${ev.event}`);

  const lines = [
    `MACRO DIGEST — ${fmtDay(now)}`,
    `Regime: ${regimeLabel}. Gate digest state: ${gate.digest_state}.`,
    `Events today: ${todays.length ? todays.join(", ") : "none"}.`,
    `Decisions: ${
      Object.keys(gate.decisions).length
        ? Object.entries(gate.decisions)
            .map(([c, d]) => `${c} ${d}`)
            .join(", ")
        : "no high-impact currency today"
    }.`,
    `Prop blackout active: ${gate.prop_blackout_active ? "yes" : "no"}.`,
  ];
  return sendOnce(`rhythm:digest:${fmtDay(now)}`, "Daily macro digest", lines.join("\n"), gate);
}

/** Friday scorecard: quarterly Brier, kill criteria, weekly note count. */
export async function sendFridayScorecard(now: Date = new Date()): Promise<boolean> {
  if (now.getUTCDay() !== 5) return false;
  const calls = await getScoredCalls();
  const byQuarter = quarterlyBrier(
    calls.map((c) => ({
      createdAt: c.createdAt,
      brier: c.brier,
      gate: c.gate,
      direction: c.direction,
    }))
  );
  const lines = [`FRIDAY SCORECARD — ${fmtDay(now)}`];
  if (byQuarter.length === 0) {
    lines.push("No scored calls yet. Logging started; the first score arrives after calls are due.");
  } else {
    for (const q of byQuarter.slice(-4)) {
      lines.push(
        `${q.quarter}: n=${q.n}, mean Brier ${q.meanBrier ?? "—"} (coin flip 0.25), trade hit rate ${q.hitRateTrade ?? "—"}, stand-aside hit rate ${q.hitRateStandAside ?? "—"}.`
      );
    }
  }
  // Did your own trades do worse under a stand-aside gate? (context, not a verdict)
  try {
    const { getGateTradeScoreReport, formatGateTradeLines } = await import("./gate-trade-score");
    const gateTrade = await getGateTradeScoreReport();
    lines.push(...formatGateTradeLines(gateTrade));
  } catch {
    // Report is best-effort; never block the scorecard on it.
  }
  lines.push("Review: 10 minutes. Note any call that ignored a rule.");
  return sendOnce(`rhythm:friday:${fmtDay(now)}`, "Friday macro scorecard", lines.join("\n"), byQuarter);
}

/** Run everything due at this tick. */
export async function runWeeklyRhythm(now: Date = new Date()): Promise<{
  notesSent: number;
  rejectedByGuard: number;
  resultsSent: number;
  resultsRejectedByGuard: number;
  monday: boolean;
  digest: boolean;
  friday: boolean;
}> {
  const notes = await runAdvisorNotes(now);
  const results = await runEventResults(now).catch(() => ({
    due: 0,
    sent: 0,
    rejectedByGuard: 0,
  }));
  const monday = await sendMondayBrief(now).catch(() => false);
  const digest = await sendDailyDigest(now).catch(() => false);
  const friday = await sendFridayScorecard(now).catch(() => false);
  return {
    notesSent: notes.sent,
    rejectedByGuard: notes.rejectedByGuard,
    resultsSent: results.sent,
    resultsRejectedByGuard: results.rejectedByGuard,
    monday,
    digest,
    friday,
  };
}
