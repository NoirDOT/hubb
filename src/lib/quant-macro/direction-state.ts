// ─── Per-currency direction state ────────────────────────────────────────────
//
// Rules plus context, not a fitted model. FOMC meets 8 times a year; there is
// no per-bank statistical edge at +5d from that sample.
//
// Only Direction-setters change the state: rate decisions, CPI/PCE, NFP and
// central-bank communication. A single Day-shifter (PPI, PMI, retail sales,
// claims) gives a one-line nudge that expires after about a day and never
// changes the state. Noise events change nothing.
//
// One row per change is stored in QmDirectionState with the date and the
// evidence line.

import { db } from "@/lib/db";

export type Stance = "hawkish" | "neutral" | "dovish";
export type EventTier = "direction_setter" | "day_shifter" | "noise";
export type EventFamily = "rates" | "inflation" | "labour" | "activity" | "geopolitics" | "other";

export interface DirectionState {
  currency: string;
  stance: Stance;
  inflationTrend: string;
  labourTrend: string;
  changedAt: string;
  evidence: string;
  source: string;
}

export interface EventClass {
  tier: EventTier;
  family: EventFamily;
  /** Higher print is a stronger currency (false for unemployment / claims). */
  goodWhenHigh: boolean;
}

const BAD_WHEN_HIGH = ["unemployment", "jobless", "claims"];

export function classifyEvent(eventCodeOrName: string): EventClass {
  const e = eventCodeOrName.toLowerCase();
  const goodWhenHigh = !BAD_WHEN_HIGH.some((k) => e.includes(k));

  const isRateDecision =
    /rate decision|interest rate|federal funds|policy rate|cash rate|main refinancing|bank rate|rate statement/.test(e);
  const isCpi = /\bcpi\b|consumer price|hicp/.test(e);
  const isPce = /\bpce\b|core pce|personal consumption/.test(e);
  const isNfp = /non-?farm|payroll|employment change|jobs report/.test(e);
  const isCbTalk = /statement|minutes|press conference|speech|testimony|monetary policy report/.test(e);
  const isDayShifter =
    /\bppi\b|producer price|\bpmi\b|retail sales|industrial production|durable goods|factory orders|trade balance|current account|gdp|business confidence|consumer confidence|consumer sentiment|michigan|zew|ifo|claims|jobless/.test(e);

  if (isRateDecision) return { tier: "direction_setter", family: "rates", goodWhenHigh };
  if (isCpi || isPce) return { tier: "direction_setter", family: "inflation", goodWhenHigh };
  if (isNfp) return { tier: "direction_setter", family: "labour", goodWhenHigh };
  if (isCbTalk) return { tier: "direction_setter", family: "rates", goodWhenHigh };
  if (isDayShifter) return { tier: "day_shifter", family: "activity", goodWhenHigh };
  return { tier: "noise", family: "other", goodWhenHigh };
}

/** Latest stored state for one currency, or null when none exists yet. */
export async function getLatestDirectionState(currency: string): Promise<DirectionState | null> {
  try {
    const row = await db.qmDirectionState.findFirst({
      where: { currency: currency.toUpperCase() },
      orderBy: { changedAt: "desc" },
    });
    if (!row) return null;
    return {
      currency: row.currency,
      stance: row.stance as Stance,
      inflationTrend: row.inflationTrend,
      labourTrend: row.labourTrend,
      changedAt: row.changedAt.toISOString(),
      evidence: row.evidence,
      source: row.source,
    };
  } catch {
    return null;
  }
}

/** Latest state for every currency that has one. */
export async function getAllDirectionStates(): Promise<Record<string, DirectionState>> {
  try {
    const rows = await db.qmDirectionState.findMany({ orderBy: { changedAt: "desc" } });
    const out: Record<string, DirectionState> = {};
    for (const row of rows) {
      if (out[row.currency]) continue;
      out[row.currency] = {
        currency: row.currency,
        stance: row.stance as Stance,
        inflationTrend: row.inflationTrend,
        labourTrend: row.labourTrend,
        changedAt: row.changedAt.toISOString(),
        evidence: row.evidence,
        source: row.source,
      };
    }
    return out;
  } catch {
    return {};
  }
}

export interface EventSurprise {
  currency: string;
  eventName: string;
  surpriseZ: number; // positive = higher print than forecast
  releaseTsUtc: Date;
}

export type StateDecision =
  | { changed: true; state: DirectionState; reason: string }
  | { changed: false; reason: string; nudge?: DayShiftNudge };

export interface DayShiftNudge {
  currency: string;
  direction: "hawkish" | "dovish";
  expiresAt: string;
  line: string;
}

/**
 * Apply one event to the current state (in memory). Pure.
 * |z| < 0.5 is noise even for a Direction-setter: no change.
 */
export function decideStateChange(
  current: DirectionState | null,
  ev: EventSurprise
): StateDecision {
  const cls = classifyEvent(ev.eventName);
  const ccy = ev.currency.toUpperCase();
  const bias = cls.goodWhenHigh ? ev.surpriseZ : -ev.surpriseZ;

  if (cls.tier === "noise") {
    return { changed: false, reason: "noise event: logged only" };
  }

  if (cls.tier === "day_shifter") {
    if (Math.abs(bias) < 0.5) {
      return { changed: false, reason: "day-shifter below surprise threshold" };
    }
    const direction = bias > 0 ? "hawkish" : "dovish";
    const expiresAt = new Date(ev.releaseTsUtc.getTime() + 24 * 3600 * 1000).toISOString();
    const line = `${ccy} ${ev.eventName}: ${bias > 0 ? "above" : "below"} forecast by ${Math.abs(ev.surpriseZ).toFixed(1)}σ — bias nudge ${direction}, expires ${expiresAt.slice(0, 16)} UTC. State unchanged.`;
    return {
      changed: false,
      reason: "day-shifter nudges bias for about one day; state unchanged",
      nudge: { currency: ccy, direction, expiresAt, line },
    };
  }

  // Direction-setter.
  if (Math.abs(bias) < 0.5) {
    return { changed: false, reason: "direction-setter below 0.5σ: no state change" };
  }
  const desired: Stance = bias > 0 ? "hawkish" : "dovish";
  const prior: Stance = current?.stance ?? "neutral";
  const base: DirectionState = current ?? {
    currency: ccy,
    stance: "neutral",
    inflationTrend: "unknown",
    labourTrend: "unknown",
    changedAt: ev.releaseTsUtc.toISOString(),
    evidence: "",
    source: "init",
  };

  const inflationTrend =
    cls.family === "inflation" ? (desired === "hawkish" ? "rising" : "falling") : base.inflationTrend;
  const labourTrend =
    cls.family === "labour" ? (desired === "hawkish" ? "solid" : "soft") : base.labourTrend;

  const evidence = `${ev.eventName} surprise ${bias > 0 ? "+" : ""}${bias.toFixed(1)}σ (${desired}) — ${ev.releaseTsUtc.toISOString().slice(0, 10)}`;
  const next: DirectionState = {
    currency: ccy,
    stance: desired,
    inflationTrend,
    labourTrend,
    changedAt: ev.releaseTsUtc.toISOString(),
    evidence,
    source: ev.eventName,
  };

  if (desired === prior && inflationTrend === base.inflationTrend && labourTrend === base.labourTrend) {
    return { changed: false, reason: `state already ${prior}; evidence line refreshed` };
  }
  return { changed: true, state: next, reason: `direction-setter moved state ${prior} → ${desired}` };
}

/** Persist a changed state. Returns true on success. */
export async function saveDirectionState(state: DirectionState): Promise<boolean> {
  try {
    await db.qmDirectionState.create({
      data: {
        currency: state.currency,
        stance: state.stance,
        inflationTrend: state.inflationTrend,
        labourTrend: state.labourTrend,
        changedAt: new Date(state.changedAt),
        evidence: state.evidence,
        source: state.source,
      },
    });
    return true;
  } catch (e: unknown) {
    console.warn(
      `  [STATE] save failed: ${e instanceof Error ? e.message : String(e)}`
    );
    return false;
  }
}

/** Read the latest state, decide, and save when it changes. */
export async function applyEventToDirectionState(ev: EventSurprise): Promise<StateDecision> {
  const current = await getLatestDirectionState(ev.currency);
  const decision = decideStateChange(current, ev);
  if (decision.changed) await saveDirectionState(decision.state);
  return decision;
}

// ─── Central-bank communication (statement wording diffs) ───────────────────

const HAWKISH_PHRASES = [
  "further tightening",
  "additional policy firming",
  "restrictive",
  "inflation remains elevated",
  "not yet confident",
  "higher for longer",
  "upside risks to inflation",
  "strong labour market",
];

const DOVISH_PHRASES = [
  "easing",
  "rate cut",
  "accommodative",
  "inflation has eased",
  "downside risks to inflation",
  "labour market has softened",
  "weakening",
  "support growth",
];

/**
 * Compare two central-bank statements and return a tone in [-1, 1].
 * Positive = net hawkish wording added; negative = net dovish.
 * Pure; the caller decides the threshold and stores the state row.
 */
export function statementTone(prevText: string, nextText: string): {
  tone: number;
  hawkishAdded: string[];
  dovishAdded: string[];
} {
  const prev = prevText.toLowerCase();
  const next = nextText.toLowerCase();
  const hawkishAdded = HAWKISH_PHRASES.filter((p) => next.includes(p) && !prev.includes(p));
  const dovishAdded = DOVISH_PHRASES.filter((p) => next.includes(p) && !prev.includes(p));
  const raw = hawkishAdded.length - dovishAdded.length;
  const denom = Math.max(1, hawkishAdded.length + dovishAdded.length);
  return { tone: Math.max(-1, Math.min(1, raw / denom)), hawkishAdded, dovishAdded };
}
