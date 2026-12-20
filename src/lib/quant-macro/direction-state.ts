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
import { getPropConfig } from "./prop-config";
import { linkedPairs } from "./reaction-scores";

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
  // The unemployment rate prints with the jobs report and moves the policy
  // path the same way; it is a labour direction-setter (higher = dovish,
  // handled by goodWhenHigh via BAD_WHEN_HIGH).
  const isUnemployment = /unemployment rate/.test(e);
  const isCbTalk = /statement|minutes|press conference|speech|testimony|monetary policy report/.test(e);
  const isDayShifter =
    /\bppi\b|producer price|\bpmi\b|retail sales|industrial production|durable goods|factory orders|trade balance|current account|gdp|business confidence|consumer confidence|consumer sentiment|michigan|zew|ifo|claims|jobless/.test(e);

  if (isRateDecision) return { tier: "direction_setter", family: "rates", goodWhenHigh };
  if (isCpi || isPce) return { tier: "direction_setter", family: "inflation", goodWhenHigh };
  if (isNfp || isUnemployment) return { tier: "direction_setter", family: "labour", goodWhenHigh };
  if (isCbTalk) return { tier: "direction_setter", family: "rates", goodWhenHigh };
  if (isDayShifter) return { tier: "day_shifter", family: "activity", goodWhenHigh };
  return { tier: "noise", family: "other", goodWhenHigh };
}

// ─── Pair-level direction (base stance vs quote stance) ─────────────────────

export interface PairDirection {
  pair: string;
  base: string;
  quote: string;
  baseStance: Stance;
  quoteStance: Stance;
  /** Which leg dominates the pair lean; "none" when the legs offset. */
  lean: "base" | "quote" | "none";
  /** Plain label, e.g. "EUR stronger than USD". */
  label: string;
  /** Legs disagree in opposite directions (one hawkish, one dovish). */
  split: boolean;
  /** Legs lean the same way (both hawkish or both dovish). */
  aligned: boolean;
}

export const PAIR_LEGS: Record<string, [string, string]> = {
  EURUSD: ["EUR", "USD"],
  GBPUSD: ["GBP", "USD"],
  AUDCHF: ["AUD", "CHF"],
  JP225: ["JPY", "USD"],
};

const STANCE_RANK: Record<Stance, number> = { hawkish: 1, neutral: 0, dovish: -1 };

/**
 * Derive a pair lean from the two currency direction states. Pure.
 * Only pairs where BOTH legs have a state are returned — an unknown leg
 * must never be silently treated as neutral.
 */
export function pairDirectionStates(
  states: Record<string, DirectionState>
): Record<string, PairDirection> {
  const out: Record<string, PairDirection> = {};
  for (const [pair, [base, quote]] of Object.entries(PAIR_LEGS)) {
    const b = states[base];
    const q = states[quote];
    if (!b || !q) continue;
    const diff = STANCE_RANK[b.stance] - STANCE_RANK[q.stance];
    const lean: PairDirection["lean"] = diff > 0 ? "base" : diff < 0 ? "quote" : "none";
    const split =
      STANCE_RANK[b.stance] !== 0 && STANCE_RANK[q.stance] === -STANCE_RANK[b.stance];
    const aligned = b.stance === q.stance && b.stance !== "neutral";
    const label =
      lean === "base"
        ? `${base} stronger than ${quote}`
        : lean === "quote"
          ? `${quote} stronger than ${base}`
          : aligned
            ? `Both legs ${b.stance} — offsetting, no pair lean`
            : `Legs level (${b.stance}/${q.stance}) — no pair lean`;
    out[pair] = {
      pair, base, quote,
      baseStance: b.stance, quoteStance: q.stance,
      lean, label, split, aligned,
    };
  }
  return out;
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
  /** Which surprise bucket measured this print ("consensus" default). */
  surpriseKind?: "consensus" | "proxy";
  /** Tier from the measured reaction study, when a stored row exists. */
  measuredTier?: EventTier;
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
  // The measured tier from the reaction study wins when a stored row exists.
  if (ev.measuredTier) cls.tier = ev.measuredTier;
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

  const kindLabel = ev.surpriseKind === "proxy" ? " [proxy surprise]" : " [consensus surprise]";
  const evidence = `${ev.eventName} surprise ${bias > 0 ? "+" : ""}${bias.toFixed(1)}σ (${desired}) — ${ev.releaseTsUtc.toISOString().slice(0, 10)}${kindLabel}`;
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

/**
 * Look up the measured tier for one currency event from the stored rows.
 * Kind discipline: an explicit surpriseKind filters to that bucket only;
 * without one, consensus rows win and proxy rows are used only when no
 * consensus row exists — the two kinds are never blended.
 */
async function lookupMeasuredTier(
  currency: string,
  eventCode: string,
  surpriseKind?: "consensus" | "proxy",
): Promise<EventTier | null> {
  try {
    const rows = await db.qmEventReaction.findMany({
      where: { eventCode, ...(surpriseKind ? { surpriseKind } : {}) },
      select: { pair: true, tier: true, surpriseKind: true },
    });
    if (rows.length === 0) return null;
    const pool = surpriseKind
      ? rows
      : rows.some((r) => r.surpriseKind === "consensus")
        ? rows.filter((r) => r.surpriseKind === "consensus")
        : rows;
    const pairs = linkedPairs(currency);
    const hit = pool.filter((r) => pairs.includes(r.pair));
    if (hit.length === 0) return null;
    const TIER_RANK: Record<EventTier, number> = { direction_setter: 3, day_shifter: 2, noise: 1 };
    let best: EventTier = "noise";
    for (const r of hit) {
      const t = r.tier as EventTier;
      if (TIER_RANK[t] > TIER_RANK[best]) best = t;
    }
    return best;
  } catch {
    return null;
  }
}

/** Read the latest state, decide, and save when it changes. */
export async function applyEventToDirectionState(ev: EventSurprise): Promise<StateDecision> {
  // Fill in the measured tier when a stored row exists.
  if (ev.measuredTier === undefined) {
    const code = `${ev.currency.toUpperCase()}_${ev.eventName.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`;
    const tier = await lookupMeasuredTier(ev.currency, code, ev.surpriseKind);
    ev.measuredTier = tier ?? undefined;
  }
  const current = await getLatestDirectionState(ev.currency);
  // An older release must not overwrite a state that came from a newer one.
  if (current && Date.parse(current.changedAt) >= ev.releaseTsUtc.getTime()) {
    return { changed: false, reason: "newer state already stored" };
  }
  const decision = decideStateChange(current, ev);
  if (decision.changed) await saveDirectionState(decision.state);
  return decision;
}

// ─── Applying released prints to the state ───────────────────────────────────

/** Parse a calendar value such as "0.3%", "250K" or "-1.2M" to a number. */
export function parseEventNumber(s: string | number | null | undefined): number | null {
  if (s == null || s === "") return null;
  if (typeof s === "number") return Number.isFinite(s) ? s : null;
  const raw = s.replace(/[",\s]/g, "");
  const m = raw.match(/(-?\d+(?:\.\d+)?)([KMB])?/i);
  if (!m) return null;
  const mult = m[2]
    ? ({ k: 1e3, m: 1e6, b: 1e9 } as Record<string, number>)[m[2].toLowerCase()] ?? 1
    : 1;
  const n = Number(m[1]) * mult;
  return Number.isFinite(n) ? n : null;
}

function stdev(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = xs.reduce((s, x) => s + x, 0) / xs.length;
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
}

function releaseMsOf(ev: {
  release_ts_utc?: string | null;
  ts_utc?: string | null;
  date?: string | null;
  time?: string | null;
}): number | null {
  const iso = ev.release_ts_utc ?? ev.ts_utc;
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

export interface ReleaseSurprise {
  currency?: string | null;
  event?: string | null;
  importance?: string | null;
  actual?: string | number | null;
  forecast?: string | number | null;
  date?: string | null;
  time?: string | null;
  release_ts_utc?: string | null;
  ts_utc?: string | null;
}

export interface ReleaseSurpriseResult {
  /** Releases with a numeric surprise that were sent to the state rule. */
  applied: number;
  /** State rows written. */
  changed: number;
  /** Releases skipped (no history, no numbers, or still in the no-trade window). */
  skipped: number;
  reasons: string[];
}

/**
 * Apply released Direction-setter prints to the stored direction states.
 * Surprise z = (actual - forecast) / std of past surprises for the same
 * event code (at least 5 priors, same rule as the reaction study).
 * Runs after the no-trade window. Safe to re-run: a newer state is never
 * overwritten by an older release.
 */
export async function applyReleasesToDirectionStates(
  events: ReleaseSurprise[],
  now: Date = new Date()
): Promise<ReleaseSurpriseResult> {
  const res: ReleaseSurpriseResult = { applied: 0, changed: 0, skipped: 0, reasons: [] };
  const blackoutMs = getPropConfig().blackoutMinutes * 60000;

  for (const ev of events) {
    const ccy = String(ev.currency ?? "").toUpperCase();
    const eventName = String(ev.event ?? "").trim();
    if (!ccy || !eventName) continue;
    if (String(ev.importance ?? "").toLowerCase() !== "high") continue;
    const cls = classifyEvent(eventName);
    // Use the measured tier from the reaction study when a stored row exists.
    const eventCode = `${ccy}_${eventName.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`;
    // Kind is resolved below from the logged row; a preliminary lookup uses
    // the consensus-preferred default until then.
    const measured = await lookupMeasuredTier(ccy, eventCode);
    if (measured) cls.tier = measured;
    if (cls.tier !== "direction_setter") continue;
    const releaseMs = releaseMsOf(ev);
    if (releaseMs == null) continue;
    // Wait for the release and the no-trade window to pass.
    if (now.getTime() < releaseMs + blackoutMs) continue;

    // Use the logged forecastLast for this release, the same field the prior
    // surprises use, so the surprise is measured the same way.
    let loggedForecastLast: string | null = null;
    let surpriseKind: "consensus" | "proxy" = "consensus";
    try {
      const row = await db.qmEvent.findUnique({
        where: {
          currency_event_releaseTsUtc: {
            currency: ccy,
            event: eventName,
            releaseTsUtc: new Date(releaseMs),
          },
        },
        select: { forecastLast: true, surpriseKind: true },
      });
      loggedForecastLast = row?.forecastLast ?? null;
      if (row?.surpriseKind === "proxy") surpriseKind = "proxy";
    } catch {
      loggedForecastLast = null;
    }

    const actual = parseEventNumber(ev.actual);
    const forecast = parseEventNumber(loggedForecastLast);
    if (actual == null || forecast == null) {
      res.skipped++;
      continue;
    }

    let prior: number[] = [];
    try {
      const rows = await db.qmEvent.findMany({
        where: {
          eventCode,
          releaseTsUtc: { lt: new Date(releaseMs) },
          actual: { not: null },
          forecastLast: { not: null },
          surpriseKind,
        },
        orderBy: { releaseTsUtc: "desc" },
        take: 36,
        select: { actual: true, forecastLast: true },
      });
      prior = rows
        .map((r) => {
          const a = parseEventNumber(r.actual);
          const f = parseEventNumber(r.forecastLast);
          return a != null && f != null ? a - f : NaN;
        })
        .filter((x) => Number.isFinite(x));
    } catch {
      prior = [];
    }
    if (prior.length < 5) {
      res.skipped++;
      res.reasons.push(`${eventCode}: only ${prior.length} prior surprises`);
      continue;
    }
    const sd = stdev(prior);
    if (!(sd > 0)) {
      res.skipped++;
      continue;
    }
    const surpriseZ = (actual - forecast) / sd;
    if (!Number.isFinite(surpriseZ)) {
      res.skipped++;
      continue;
    }
    res.applied++;
    const measuredTier = await lookupMeasuredTier(ccy, eventCode, surpriseKind);
    const decision = await applyEventToDirectionState({
      currency: ccy,
      eventName,
      surpriseZ,
      releaseTsUtc: new Date(releaseMs),
      surpriseKind,
      measuredTier: measuredTier ?? undefined,
    });
    if (decision.changed) res.changed++;
    else res.reasons.push(`${eventCode}: ${decision.reason}`);
  }
  return res;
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
