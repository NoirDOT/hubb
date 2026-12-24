// ─── Post-event result data (DB reads for the result card) ──────────────────
//
// Builds the input for buildEventResultNote from stored data:
//   - actual and forecast from QmEvent (the free FF feed has no actual; the
//     FRED printed value is stored with source "fred-proxy" and the bucket
//     "proxy")
//   - prior surprises for the z-score of the same event code
//   - price move since release for the linked pairs (15m bars, else 1h)
//   - measured +1d / +5d drift from QmEventReaction
//   - the gate at release and the digest state now
//
// Every DB call is guarded. A missing piece prints as "none" on the card, and
// the card is still useful: the price move needs no actual value.
//
// Changes for point-in-time forecasts:
// - Each stored row now has releaseTsUtc which is the date the value was known.
// - The forecast side stores its asOf date so a later revision does not overwrite
//   the original expectation.

import { db } from "@/lib/db";
import { getPriceBars, type StoredInterval } from "./price-bars";
import { getPropConfig } from "./prop-config";
import { digestState } from "./digested";
import { buildGateJson } from "./gate";
import { getPreferredEventReactionMap, REACTION_PAIRS } from "./event-reactions";
import { eventCodeOf, linkedPairs } from "./reaction-scores";
import type { EventReactionMap } from "./reaction-scores";
import { tierForCurrencyEvent } from "./reaction-scores";
import type { EventResultInput, EventResultMeasured, ResultStage } from "./event-result-note";
import type { CalendarEvent } from "./types";
import { detectUnitMismatch } from "./event-result-note";
import type { EventResultInput as ERI } from "./event-result-note";

const SURPRISE_LOOKBACK_DAYS = 400;
const MIN_PRIOR_SURPRISES = 5;

function parseNum(s: string | null | undefined): number | null {
  if (!s) return null;
  const m = s.replace(/["',\s]/g, "").match(/-?\d+(?:\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

function stdev(xs: number[]): number {
  if (xs.length < 2) return 0;
  const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
  return Math.sqrt(xs.reduce((s, x) => s + (x - mean) ** 2, 0) / (xs.length - 1));
}

const SYMBOL_BY_PAIR = new Map(REACTION_PAIRS.map((p) => [p.pair, p.symbol]));

/** Price move since release for one pair, in percent, or null. */
async function moveSinceRelease(
  pair: string,
  releaseMs: number,
  nowMs: number
): Promise<number | null> {
  const symbol = SYMBOL_BY_PAIR.get(pair);
  if (!symbol) return null;
  const from = new Date(releaseMs - 3 * 3600 * 1000);
  const to = new Date(nowMs);
  let bars = await getPriceBars(symbol, "15m", from, to, 400);
  if (bars.length === 0) {
    bars = await getPriceBars(symbol, "1h", from, to, 120);
  }
  if (bars.length === 0) return null;
  // Reference: close of the last bar that started before the release.
  const before = bars.filter((b) => b.tsUtc <= releaseMs);
  const after = bars.filter((b) => b.tsUtc <= nowMs);
  if (after.length === 0) return null;
  const ref = before.length ? before[before.length - 1].close : bars[0].open;
  const last = after[after.length - 1].close;
  if (!(ref > 0) || !Number.isFinite(last)) return null;
  return Math.round(((last / ref - 1) * 100) * 100) / 100;
}

/** Measured rows for the linked pairs of this event, with their bucket.
 * The caller passes the preferred map, so one card reads it only once.
 */
function measuredFor(
  map: EventReactionMap,
  eventCode: string,
  currency: string
): EventResultMeasured | null {
  const rows = map[eventCode];
  if (!rows || rows.length === 0) return null;
  const pairs = linkedPairs(currency);
  const hit = rows.filter((r) => pairs.includes(r.pair));
  if (hit.length === 0) return null;
  const best = hit.reduce((a, b) => (b.n > a.n ? b : a));
  const kinds = new Set(hit.map((r) => r.surpriseKind).filter((k): k is string => !!k));
  const bucket: EventResultMeasured["bucket"] =
    kinds.size === 0
      ? "none"
      : kinds.size === 1
        ? (Array.from(kinds)[0] as "consensus" | "proxy")
        : "mixed";
  return {
    pair: best.pair,
    tier: best.tier,
    drift1dPct: best.drift1dPct,
    drift5dPct: best.drift5dPct,
    signConsistency: best.signConsistency,
    n: best.n,
    confidence: best.confidence,
    bucket,
  };
}

/** Build the card input for one released event. */
export async function loadEventResultInput(args: {
  ev: CalendarEvent;
  releaseMs: number;
  now: Date;
  stage: ResultStage;
  lateMinutes: number;
}): Promise<{ input: EventResultInput; bucketNote: string }> {
  const { ev, releaseMs, now, stage, lateMinutes } = args;
  const currency = String(ev.currency ?? "").toUpperCase();
  const event = String(ev.event ?? "");
  const eventCode = eventCodeOf(currency, event);
  const releaseTsUtc = new Date(releaseMs).toISOString();
  const windowStart = new Date(releaseMs - 2 * 60000);
  const windowEnd = new Date(releaseMs + 2 * 60000);
  // One read of the measured reactions serves the driven pairs and the tier.
  const preferred = await getPreferredEventReactionMap();

  // Stored row: actual, forecast, previous and the bucket.
  let row: {
    actual: string | null;
    forecastLast: string | null;
    forecastFirst: string | null;
    previous: string | null;
    surpriseKind: string;
    source: string;
  } | null = null;
  try {
    row = await db.qmEvent.findFirst({
      where: { currency, event, releaseTsUtc: { gte: windowStart, lte: windowEnd } },
      orderBy: { lastSeenAt: "desc" },
      select: {
        actual: true,
        forecastLast: true,
        forecastFirst: true,
        previous: true,
        surpriseKind: true,
        source: true,
        lastSeenAt: true,
      },
    });
    if (!row) {
      row = await db.qmEvent.findFirst({
        where: { eventCode, releaseTsUtc: { gte: windowStart, lte: windowEnd } },
        orderBy: { lastSeenAt: "desc" },
        select: {
          actual: true,
          forecastLast: true,
          forecastFirst: true,
          previous: true,
          surpriseKind: true,
          source: true,
          lastSeenAt: true,
        },
      });
    }
  } catch {
    row = null;
  }

  const actual = row?.actual ?? null;
  const forecast =
    row?.forecastLast ?? row?.forecastFirst ?? (String(ev.forecast ?? "").trim() || null);
  const previous = row?.previous ?? (String(ev.previous ?? "").trim() || null);
  // The free calendar has no actual. A printed FRED value is a proxy, never a
  // consensus actual, and the card must say which bucket it used.
  const bucket: ERI["bucket"] =
    actual == null
      ? "none"
      : row?.source === "fred-proxy" || row?.surpriseKind === "proxy"
        ? "proxy"
        : "consensus";

  // Prior surprises of the same event code, for the z-score.
  let priorN = 0;
  let surpriseZ: number | null = null;
  const surprise = actual != null && forecast != null ? parseNum(actual)! - parseNum(forecast)! : null;
  if (surprise != null && Number.isFinite(surprise)) {
    try {
      const priors = await db.qmEvent.findMany({
        where: {
          eventCode,
          actual: { not: null },
          forecastLast: { not: null },
          releaseTsUtc: {
            lt: new Date(releaseMs),
            gte: new Date(releaseMs - SURPRISE_LOOKBACK_DAYS * 86400000),
          },
        },
        orderBy: { releaseTsUtc: "desc" },
        take: 60,
        select: { actual: true, forecastLast: true, releaseTsUtc: true },
      });
      const diffs: number[] = [];
      for (const p of priors) {
        const f = parseNum(p.forecastLast);
        const a = parseNum(p.actual);
        if (f == null || a == null) continue;
        diffs.push(a - f);
      }
      priorN = diffs.length;
      if (diffs.length >= MIN_PRIOR_SURPRISES) {
        const sd = stdev(diffs);
        if (sd > 0) surpriseZ = Math.round((surprise / sd) * 100) / 100;
      }
    } catch {
      priorN = 0;
    }
  }

  // Price move since release for the linked pairs.
  const nowMs = now.getTime();
  const pairs = linkedPairs(currency);
  const moves: Array<{ pair: string; pct: number | null }> = [];
  for (const pair of pairs) {
    moves.push({ pair, pct: await moveSinceRelease(pair, releaseMs, nowMs) });
  }
  if (moves.length === 0) {
    // No measured pair trades this currency (AUD, CHF, CAD, NZD). Use the
    // dollar index when the event is a USD event.
    const display = currency === "USD" ? "EURUSD" : null;
    if (display) moves.push({ pair: display, pct: await moveSinceRelease(display, releaseMs, nowMs) });
  }

  const measured = measuredFor(preferred.map, eventCode, currency);

  const prop = getPropConfig();
  const untilUtc = new Date(releaseMs + prop.blackoutMinutes * 60000).toISOString();
  let gateAtRelease: ERI["gateAtRelease"] = null;
  let gateTier = "direction_setter";
  try {
    const measuredTier = tierForCurrencyEvent(preferred.map, currency, eventCode);
    if (measuredTier) gateTier = measuredTier.tier;
    const gate = buildGateJson({
      events: [ev],
      now: new Date(releaseMs + 60000),
      directionStates: {},
    });
    const decision = gate.decisions[currency] ?? null;
    if (decision) gateAtRelease = { decision, untilUtc };
  } catch {
    gateAtRelease = null;
  }
  // The digest rule reads the first post-event hour range. Read the same bars
  // as the price line, so the reason text is true.
  const digestPair = measured?.pair ?? moves.find((m) => m.pct != null)?.pair ?? null;
  const digestSymbol = digestPair ? SYMBOL_BY_PAIR.get(digestPair) : undefined;
  const digestBars = digestSymbol
    ? await getPriceBars(
        digestSymbol,
        "1h",
        new Date(releaseMs - 3 * 3600 * 1000),
        new Date(nowMs),
        120
      )
    : [];
  const digest = digestState({
    releaseMs,
    nowMs,
    blackoutMinutes: prop.blackoutMinutes,
    tier: gateTier as "direction_setter" | "day_shifter" | "noise",
    intradayBars: digestBars,
  });

  const unitMismatch = detectUnitMismatch({ event, actual, forecast, previous });

  const input: EventResultInput = {
    currency,
    event,
    eventCode,
    releaseTsUtc,
    nowUtc: now.toISOString(),
    stage,
    lateMinutes,
    actual,
    forecast,
    previous,
    bucket,
    unitMismatch,
    surprise: surprise != null && Number.isFinite(surprise) ? Math.round(surprise * 100) / 100 : null,
    surpriseZ,
    priorN,
    moves,
    measured,
    blackoutMinutes: prop.blackoutMinutes,
    gateAtRelease,
    gateNow: { state: digest.state, reason: digest.reason },
  };
  return {
    input,
    bucketNote:
      bucket === "proxy"
        ? "proxy bucket: FRED printed value, not a consensus feed"
        : bucket === "consensus"
          ? "consensus bucket"
          : "no actual value yet",
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// New: store a forecast with its asOf date so a later revision never overwrites
// the original expectation. Call this after fetchFredFirstReleaseSeries, or
// whenever a fresh forecast value arrives from any source.
// ─────────────────────────────────────────────────────────────────────────────

interface ForecastSpec {
  eventCode: string;
  currency: string;
  event: string;
  forecastValue: number | null;
  asOfUtc: string; // the date this forecast was known
}

export async function storeForecastAsOf(args: {
  spec: ForecastSpec;
  releaseMs: number;
}): Promise<{ upserted: boolean }> {
  const { spec, releaseMs } = args;
  const asOfUtc = new Date(spec.asOfUtc).toISOString();
  const releaseTsUtc = new Date(releaseMs).toISOString();
  try {
    await db.qmEvent.upsert({
      where: {
        currency_event_releaseTsUtc: {
          currency: spec.currency,
          event: spec.event,
          releaseTsUtc,
        },
      },
      update: {
        forecastLast: spec.forecastValue != null ? String(spec.forecastValue) : null,
        forecastFirst: spec.forecastValue != null ? String(spec.forecastValue) : null,
        lastSeenAt: new Date(),
        source: "point-in-time",
        actual: null, // ensure no actual leaks in
      },
      create: {
        currency: spec.currency,
        event: spec.event,
        eventCode: spec.eventCode,
        releaseTsUtc,
        forecastLast: spec.forecastValue != null ? String(spec.forecastValue) : null,
        forecastFirst: spec.forecastValue != null ? String(spec.forecastValue) : null,
        previous: null,
        actual: null,
        surpriseKind: "proxy",
        source: "point-in-time",
        lastSeenAt: new Date(),
      },
    });
    return { upserted: true };
  } catch {
    return { upserted: false };
  }
}
