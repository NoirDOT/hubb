// ─── Cross-event surprise index (one number per currency, -1..+1) ────────────
//
// One figure per currency from the last 30 days of stored surprises, with
// exponential decay (half-life 10 days), bounded to [-1, +1]. Built ONLY from
// rows already in QmEvent (consensus ledger + FRED proxy backfill) — no new
// data collection.
//
// Rules (same family as the measured-reaction/direction-state code):
//   - ONE surprise kind per currency index, never pooled. Consensus wins when
//     the currency has enough consensus surprises (≥10 in window); otherwise
//     proxy (labelled). The source is always printed with the figure.
//   - Per-event z: (actual − forecast) / std of that event's prior surprises
//     (full sample, priors strictly before the release; ≥5 priors needed).
//     No priors → relative-surprise fallback (see FALLBACK doc below), clipped.
//   - Unit-unsure events (detectUnitMismatch) contribute their SIGN only,
//     scaled to ±1 — never a raw difference.
//   - Events are importance-weighted? No: each scored event counts once per
//     release (claims are weekly, CPI monthly — frequency bias is accepted
//     and visible via n). Decay: w = 0.5^(ageDays/10).
//   - Index = tanh(weightedMeanZ / 2) → in (-1, 1). Zero scored events → null.
//
// NOTE on levels-vs-change proxy series: level-diff transforms in the FRED
// proxy produce changes, but a "Change"-named event stored with a LEVEL
// series is caught by detectUnitMismatch only when scales differ. Same-scale
// cases remain a known gap (sign is still usually right via fallback).

import { db } from "@/lib/db";
import { parseEventNumber } from "./direction-state";
import { detectUnitMismatch } from "./unit-mismatch";

export type SurpriseIndexSource = "consensus" | "proxy" | "none";

export interface SurpriseIndexEvent {
  eventCode: string;
  currency: string;
  kind: "consensus" | "proxy";
  /** Epoch ms of release. */
  tsMs: number;
  actual: number | null;
  forecast: number | null;
  previous: number | null;
  eventName: string;
}

export interface CurrencySurpriseIndex {
  currency: string;
  /** Bounded momentum figure in [-1, +1]; null when nothing scored. */
  index: number | null;
  source: SurpriseIndexSource;
  /** Scored events inside the 30d window (after kind selection). */
  n: number;
  /** Last scored release (ISO) inside the window. */
  latestAt: string | null;
  /** Fraction of scored events that were sign-only (unit unsure). */
  signOnlyShare: number;
}

// ─── Pure core ───────────────────────────────────────────────────────────────

const WINDOW_DAYS = 30;
const HALF_LIFE_DAYS = 10;
const MIN_PRIORS = 5;
const CONSENSUS_MIN_N = 10;
const Z_CLIP = 3;

function stdev(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = xs.reduce((s, x) => s + x, 0) / xs.length;
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
}

function decayWeight(tsMs: number, nowMs: number): number {
  const ageDays = Math.max(0, (nowMs - tsMs) / 86400000);
  return Math.pow(0.5, ageDays / HALF_LIFE_DAYS);
}

/**
 * Score one event → signed value in [-3, 3] plus a sign-only flag.
 * z from prior surprises of the same eventCode+kind (strictly earlier rows);
 * fallback when no usable priors: relative surprise (a−f)/max(|f|,1) clipped.
 * Unit-unsure → sign only (±1), magnitude discarded.
 */
export function scoreSurpriseEvent(
  ev: SurpriseIndexEvent,
  priors: SurpriseIndexEvent[]
): { score: number; signOnly: boolean } | null {
  if (ev.actual == null || ev.forecast == null) return null;
  const unitUnsure = detectUnitMismatch({
    eventName: ev.eventName,
    actual: ev.actual,
    forecast: ev.forecast,
    previous: ev.previous,
  });
  const diff = ev.actual - ev.forecast;
  if (unitUnsure) {
    return { score: diff > 0 ? 1 : diff < 0 ? -1 : 0, signOnly: true };
  }
  const priorDiffs = priors
    .filter((p) => p.actual != null && p.forecast != null)
    .map((p) => p.actual! - p.forecast!);
  if (priorDiffs.length >= MIN_PRIORS) {
    const sd = stdev(priorDiffs);
    if (sd > 0) {
      const z = diff / sd;
      return { score: Math.max(-Z_CLIP, Math.min(Z_CLIP, z)), signOnly: false };
    }
  }
  // Fallback: relative surprise (unit-free when forecast is in the same unit).
  const rel = diff / Math.max(Math.abs(ev.forecast), 1);
  return { score: Math.max(-Z_CLIP, Math.min(Z_CLIP, rel * 3)), signOnly: false };
}

/** Build one currency's index from its events (any kinds; selection inside). */
export function buildCurrencyIndex(
  currency: string,
  events: SurpriseIndexEvent[],
  nowMs: number
): CurrencySurpriseIndex {
  const windowStart = nowMs - WINDOW_DAYS * 86400000;
  const usable = events.filter(
    (e) =>
      e.currency.toUpperCase() === currency.toUpperCase() &&
      e.actual != null &&
      e.forecast != null &&
      e.tsMs >= windowStart &&
      e.tsMs <= nowMs
  );
  const consensus = usable.filter((e) => e.kind === "consensus");
  const proxy = usable.filter((e) => e.kind === "proxy");
  const source: SurpriseIndexSource =
    consensus.length >= CONSENSUS_MIN_N ? "consensus" : proxy.length > 0 ? "proxy" : consensus.length > 0 ? "consensus" : "none";
  const chosen = source === "proxy" ? proxy : consensus;

  // Priors come from ALL stored history for the same code+kind (pre-window
  // included), strictly before each event — computed by the caller via the
  // full event list. Here: derive from `events` (same currency list passed in).
  const scored: Array<{ score: number; signOnly: boolean; tsMs: number }> = [];
  for (const ev of chosen) {
    const priors = events.filter(
      (p) =>
        p.eventCode === ev.eventCode &&
        p.kind === ev.kind &&
        p.tsMs < ev.tsMs &&
        p.actual != null &&
        p.forecast != null
    );
    const s = scoreSurpriseEvent(ev, priors);
    if (s) scored.push({ ...s, tsMs: ev.tsMs });
  }

  if (scored.length === 0) {
    return { currency: currency.toUpperCase(), index: null, source, n: 0, latestAt: null, signOnlyShare: 0 };
  }
  let wSum = 0;
  let wzSum = 0;
  let signOnlyCount = 0;
  let latestMs = -Infinity;
  for (const s of scored) {
    const w = decayWeight(s.tsMs, nowMs);
    wSum += w;
    wzSum += w * s.score;
    if (s.signOnly) signOnlyCount++;
    if (s.tsMs > latestMs) latestMs = s.tsMs;
  }
  const meanZ = wSum > 0 ? wzSum / wSum : 0;
  const index = Math.tanh(meanZ / 2);
  return {
    currency: currency.toUpperCase(),
    index: Math.round(index * 1000) / 1000,
    source,
    n: scored.length,
    latestAt: latestMs > -Infinity ? new Date(latestMs).toISOString() : null,
    signOnlyShare: Math.round((signOnlyCount / scored.length) * 1000) / 1000,
  };
}

/** Pure entry point: events (any window) → one row per currency with data. */
export function computeSurpriseMomentumIndex(
  events: SurpriseIndexEvent[],
  nowMs: number = Date.now()
): CurrencySurpriseIndex[] {
  const currencies = Array.from(new Set(events.map((e) => e.currency.toUpperCase()))).sort();
  return currencies.map((ccy) => buildCurrencyIndex(ccy, events, nowMs));
}

// ─── DB wrapper ──────────────────────────────────────────────────────────────

/**
 * Load stored surprises (consensus + proxy, 180d for priors) and build the
 * 30-day decayed index per currency. Proxy rows from quarantined non-US
 * series are excluded, consistent with reaction measurement.
 */
export async function getSurpriseMomentumIndex(
  now: Date = new Date()
): Promise<CurrencySurpriseIndex[]> {
  try {
    const since = new Date(now.getTime() - 180 * 86400000);
    const rows = await db.qmEvent.findMany({
      where: {
        actual: { not: null },
        forecastLast: { not: null },
        surpriseKind: { in: ["consensus", "proxy"] },
        releaseTsUtc: { gte: since, lte: now },
      },
      orderBy: { releaseTsUtc: "asc" },
      take: 20000,
      select: {
        currency: true,
        event: true,
        eventCode: true,
        releaseTsUtc: true,
        actual: true,
        forecastLast: true,
        previous: true,
        surpriseKind: true,
        source: true,
      },
    });
    const events: SurpriseIndexEvent[] = [];
    for (const r of rows) {
      const kind = r.surpriseKind === "proxy" ? "proxy" : "consensus";
      if (
        kind === "proxy" &&
        (r.source === "fred-proxy-unverified" ||
          ["EUR", "GBP", "JPY"].includes(r.currency.toUpperCase()))
      ) {
        continue;
      }
      const actual = parseEventNumber(r.actual);
      const forecast = parseEventNumber(r.forecastLast);
      if (actual == null || forecast == null) continue;
      const code =
        r.eventCode || `${r.currency.toUpperCase()}_${r.event.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`;
      events.push({
        eventCode: code,
        currency: r.currency,
        kind,
        tsMs: r.releaseTsUtc.getTime(),
        actual,
        forecast,
        previous: parseEventNumber(r.previous),
        eventName: r.event,
      });
    }
    return computeSurpriseMomentumIndex(events, now.getTime());
  } catch {
    return [];
  }
}
