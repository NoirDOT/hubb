// ─── Measured reaction store (DB writer + reader) ───────────────────────────
//
// The daily macro-layer job measures the logged consensus events against the
// stored bars and writes one row per (pair, eventCode) to QmEventReaction.
// The gate and the advisor then use the measured tier and the measured +1d /
// +5d drift instead of the keyword table.
//
// Every DB call is guarded: with no database the functions return empty
// results and log a warning. They never throw.

import { db } from "@/lib/db";
import {
  measureReaction,
  rankEventImportance,
  type Bar,
  type ImportanceInput,
} from "./reaction-study-v2";
import { isThinRelease } from "./liquidity-calendar";
import { classifyEvent } from "./direction-state";
import type { EventReactionMap, EventReactionRow } from "./reaction-scores";
import { FX_PAIRS } from "./fx-universe";

/**
 * Pairs the study measures: all 28 G8 crosses plus JP225 (index). Daily bars
 * (synced for the whole universe by the daily job) give +1d/+5d drift for
 * every pair; 1h whipsaw exists only where 1h bars are synced (core pairs).
 */
export const REACTION_PAIRS: Array<{ pair: string; symbol: string }> = [
  ...FX_PAIRS.map((p) => ({ pair: p.pair, symbol: p.symbol })),
  { pair: "JP225", symbol: "^N225" },
];

const BLACKOUT_MINUTES = 15;
const MIN_PRIOR_SURPRISES = 5;
const LOOKBACK_DAYS = 400;

function parseNum(s: string | null | undefined): number | null {
  if (!s) return null;
  const m = s.replace(/["',\s]/g, "").match(/-?\d+(\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

function stdev(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = xs.reduce((s, x) => s + x, 0) / xs.length;
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
}

function mean(xs: number[]): number | null {
  return xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null;
}

function round3(x: number | null): number | null {
  return x == null ? null : Math.round(x * 1000) / 1000;
}

async function loadBars(symbol: string, interval: "1h" | "1d", from: Date): Promise<Bar[]> {
  try {
    const rows = await db.qmPriceBar.findMany({
      where: { symbol, interval, tsUtc: { gte: from } },
      orderBy: { tsUtc: "asc" },
      take: interval === "1h" ? 60000 : 5000,
      select: { tsUtc: true, open: true, high: true, low: true, close: true },
    });
    return rows.map((r) => ({
      tsUtc: r.tsUtc.getTime(),
      open: r.open,
      high: r.high,
      low: r.low,
      close: r.close,
    }));
  } catch {
    return [];
  }
}

export interface RefreshResult {
  events: number;
  measured: number;
  rows: number;
  saved: number;
  thinSkipped: number;
  noBars: number;
}

export type SurpriseKindFilter = "consensus" | "proxy";

/**
 * Measure every logged event of one surprise kind ("consensus" = forecast
 * logged, "proxy" = rolling-mean expectation from FRED first releases)
 * against the stored bars and return the per-pair rows. Reads only.
 * The two kinds are NEVER mixed: each measurement run is single-kind.
 */
export async function computeEventReactions(
  now: Date = new Date(),
  surpriseKind: SurpriseKindFilter = "consensus"
): Promise<{ rows: EventReactionRow[]; counts: RefreshResult }> {
  const counts: RefreshResult = {
    events: 0,
    measured: 0,
    rows: 0,
    saved: 0,
    thinSkipped: 0,
    noBars: 0,
  };

  let events: Array<{
    event: string;
    eventCode: string;
    currency: string;
    releaseTsUtc: Date;
    forecastLast: string | null;
    actual: string | null;
  }> = [];
  try {
    const from = new Date(now.getTime() - LOOKBACK_DAYS * 86400000);
    events = await db.qmEvent.findMany({
      where: {
        actual: { not: null },
        forecastLast: { not: null },
        surpriseKind,
        // Proxy rows whose FRED release date is unverified (OECD load dates)
        // must never be measured: the reaction instant would be wrong.
        ...(surpriseKind === "proxy"
          ? { NOT: { source: "fred-proxy-unverified" } }
          : {}),
        releaseTsUtc: { gte: from, lte: now },
      },
      orderBy: { releaseTsUtc: "asc" },
      take: 2000,
      select: {
        event: true,
        eventCode: true,
        currency: true,
        releaseTsUtc: true,
        forecastLast: true,
        actual: true,
      },
    });
    counts.events = events.length;
  } catch (e: unknown) {
    console.warn(
      `  [REACTIONS] cannot read events: ${e instanceof Error ? e.message : String(e)}`
    );
    return { rows: [], counts };
  }
  if (events.length === 0) return { rows: [], counts };

  // Surprise series per event code.
  const byCode = new Map<string, Array<{ ms: number; surprise: number }>>();
  for (const ev of events) {
    const f = parseNum(ev.forecastLast);
    const a = parseNum(ev.actual);
    if (f == null || a == null) continue;
    const code =
      ev.eventCode || `${ev.currency}_${ev.event.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`;
    const arr = byCode.get(code) ?? [];
    arr.push({ ms: ev.releaseTsUtc.getTime(), surprise: a - f });
    byCode.set(code, arr);
  }

  const barsFrom = new Date(events[0].releaseTsUtc.getTime() - 20 * 86400000);
  const barsBySymbol = new Map<string, { h1: Bar[]; d1: Bar[] }>();
  for (const p of REACTION_PAIRS) {
    barsBySymbol.set(p.symbol, {
      h1: await loadBars(p.symbol, "1h", barsFrom),
      d1: await loadBars(p.symbol, "1d", barsFrom),
    });
  }

  type Acc = {
    eventCode: string;
    pair: string;
    family: string;
    whipsaw: number[];
    h1: number[];
    d1: number[];
    d5: number[];
    d21: number[];
  };
  const acc = new Map<string, Acc>();

  for (const ev of events) {
    // Belt-and-braces quarantine: non-US proxy series have unverified FRED
    // release dates (OECD load dates). Never measure them, even if an old
    // row predates the source retag.
    if (surpriseKind === "proxy" && ["EUR", "GBP", "JPY"].includes(ev.currency.toUpperCase())) continue;
    const f = parseNum(ev.forecastLast);
    const a = parseNum(ev.actual);
    if (f == null || a == null) continue;
    const code =
      ev.eventCode || `${ev.currency}_${ev.event.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`;
    const series = byCode.get(code) ?? [];
    const prior = series.filter((s) => s.ms < ev.releaseTsUtc.getTime()).map((s) => s.surprise);
    if (prior.length < MIN_PRIOR_SURPRISES) continue;
    const sd = stdev(prior);
    if (!(sd > 0)) continue;
    if (!Number.isFinite((a - f) / sd)) continue;

    const releaseMs = ev.releaseTsUtc.getTime();
    if (isThinRelease(releaseMs)) {
      counts.thinSkipped++;
      continue;
    }

    const family = classifyEvent(ev.event || code).family;
    for (const p of REACTION_PAIRS) {
      const bars = barsBySymbol.get(p.symbol)!;
      // Daily bars are enough for the +1d / +5d drift; 1h bars only add the
      // whipsaw measure.
      if (bars.d1.length === 0) {
        counts.noBars++;
        continue;
      }
      const r = measureReaction(bars.h1, bars.d1, releaseMs, BLACKOUT_MINUTES);
      const d1 = r.returnsPct["+1d"] ?? null;
      const d5 = r.returnsPct["+5d"] ?? null;
      if (d1 == null && d5 == null) continue;
      counts.measured++;

      const key = `${code}|${p.pair}`;
      let row = acc.get(key);
      if (!row) {
        row = { eventCode: code, pair: p.pair, family, whipsaw: [], h1: [], d1: [], d5: [], d21: [] };
        acc.set(key, row);
      }
      if (r.whipsawRangePct != null) row.whipsaw.push(r.whipsawRangePct);
      const h1 = r.returnsPct["+1h"] ?? null;
      if (h1 != null) row.h1.push(h1);
      if (d1 != null) row.d1.push(d1);
      if (d5 != null) row.d5.push(d5);
      const d21 = r.returnsPct["+21d"] ?? null;
      if (d21 != null) row.d21.push(d21);
    }
  }

  const inputs: ImportanceInput[] = [];
  for (const row of acc.values()) {
    const d1Mean = mean(row.d1);
    if (d1Mean == null || row.d1.length === 0) continue;
    const d5Mean = mean(row.d5);
    const sameSign = row.d1.filter((x) => Math.sign(x) === Math.sign(d1Mean)).length;
    inputs.push({
      eventCode: row.eventCode,
      pair: row.pair,
      family: row.family,
      n: row.d1.length,
      whipsawRangePct: round3(mean(row.whipsaw)),
      reversalRate: null,
      digestedDriftPct: round3(d1Mean),
      signConsistency: Math.round((sameSign / row.d1.length) * 100) / 100,
      persistencePct: round3(d5Mean),
    });
  }

  const ranked = rankEventImportance(inputs);
  const rows: EventReactionRow[] = ranked.map((r) => {
    const a = acc.get(`${r.eventCode}|${r.pair}`);
    const mean21 = a ? mean(a.d21) : null;
    const same21 =
      a && mean21 != null && a.d21.length > 0
        ? Math.round((a.d21.filter((x) => Math.sign(x) === Math.sign(mean21)).length / a.d21.length) * 100) / 100
        : null;
    return {
      pair: r.pair,
      eventCode: r.eventCode,
      surpriseKind,
      family: r.family,
      tier: r.classification,
      n: r.n,
      drift1dPct: round3(r.shrunkDriftPct ?? r.digestedDriftPct),
      drift5dPct: round3(r.shrunkPersistencePct ?? r.persistencePct),
      signConsistency: r.signConsistency,
      whipsawRangePct: r.whipsawRangePct,
      confidence: r.confidence,
      drift1hPct: a ? round3(mean(a.h1)) : null,
      n1h: a && a.h1.length > 0 ? a.h1.length : null,
      drift21dPct: round3(mean21),
      n21d: a && a.d21.length > 0 ? a.d21.length : null,
      signConsistency21d: same21,
    };
  });
  counts.rows = rows.length;
  return { rows, counts };
}

/**
 * Write the measured rows. Upsert on (pair, eventCode, surpriseKind), so a
 * re-run is safe and a mixed batch can never overwrite the wrong bucket:
 * each row carries its own kind.
 */
export async function saveEventReactions(rows: EventReactionRow[]): Promise<number> {
  let saved = 0;
  for (const r of rows) {
    const kind = (r.surpriseKind as SurpriseKindFilter | undefined) ?? "consensus";
    try {
      await db.qmEventReaction.upsert({
        where: { pair_eventCode_surpriseKind: { pair: r.pair, eventCode: r.eventCode, surpriseKind: kind } },
        create: {
          pair: r.pair,
          eventCode: r.eventCode,
          surpriseKind: kind,
          family: r.family,
          tier: r.tier,
          n: r.n,
          drift1dPct: r.drift1dPct,
          drift5dPct: r.drift5dPct,
          signConsistency: r.signConsistency,
          whipsawRangePct: r.whipsawRangePct,
          confidence: r.confidence,
          drift1hPct: r.drift1hPct ?? null,
          n1h: r.n1h ?? null,
          drift21dPct: r.drift21dPct ?? null,
          n21d: r.n21d ?? null,
          signConsistency21d: r.signConsistency21d ?? null,
          measuredAt: new Date(),
        },
        update: {
          family: r.family,
          tier: r.tier,
          n: r.n,
          drift1dPct: r.drift1dPct,
          drift5dPct: r.drift5dPct,
          signConsistency: r.signConsistency,
          whipsawRangePct: r.whipsawRangePct,
          confidence: r.confidence,
          drift1hPct: r.drift1hPct ?? null,
          n1h: r.n1h ?? null,
          drift21dPct: r.drift21dPct ?? null,
          n21d: r.n21d ?? null,
          signConsistency21d: r.signConsistency21d ?? null,
          measuredAt: new Date(),
        },
      });
      saved++;
    } catch (e: unknown) {
      console.warn(
        `  [REACTIONS] save failed: ${e instanceof Error ? e.message : String(e)}`
      );
    }
  }
  return saved;
}

/** Measure and store one surprise kind. Called by the daily macro-layer job
 *  once per kind ("consensus" and "proxy" separately — never mixed). */
export async function refreshEventReactions(
  now: Date = new Date(),
  surpriseKind: SurpriseKindFilter = "consensus"
): Promise<RefreshResult> {
  const { rows, counts } = await computeEventReactions(now, surpriseKind);
  counts.saved = await saveEventReactions(rows);
  return counts;
}

/** Read the stored measured rows, grouped by event code. Optionally
 *  restricted to one surprise kind — kinds are never mixed in one map. */
export async function getEventReactionMap(
  surpriseKind?: SurpriseKindFilter
): Promise<EventReactionMap> {
  const map: EventReactionMap = {};
  try {
    const rows = await db.qmEventReaction.findMany({
      where: surpriseKind ? { surpriseKind } : undefined,
      orderBy: { measuredAt: "desc" },
      take: 2000,
      select: {
        pair: true,
        eventCode: true,
        surpriseKind: true,
        family: true,
        tier: true,
        n: true,
        drift1dPct: true,
        drift5dPct: true,
        signConsistency: true,
        whipsawRangePct: true,
        confidence: true,
        drift1hPct: true,
        n1h: true,
        drift21dPct: true,
        n21d: true,
        signConsistency21d: true,
      },
    });
    for (const r of rows) {
      // Same quarantine at read time: stored non-US proxy rows (written
      // before the retag) must not reach the gate via the proxy fallback.
      if (surpriseKind === "proxy" && /^(EUR|GBP|JPY)_/.test(r.eventCode)) continue;
      const list = map[r.eventCode] ?? [];
      if (list.some((x) => x.pair === r.pair)) continue;
      list.push({
        pair: r.pair,
        eventCode: r.eventCode,
        surpriseKind: r.surpriseKind,
        family: r.family,
        tier: r.tier as EventReactionRow["tier"],
        n: r.n,
        drift1dPct: r.drift1dPct,
        drift5dPct: r.drift5dPct,
        signConsistency: r.signConsistency,
        whipsawRangePct: r.whipsawRangePct,
        confidence: r.confidence as EventReactionRow["confidence"],
        drift1hPct: r.drift1hPct,
        n1h: r.n1h,
        drift21dPct: r.drift21dPct,
        n21d: r.n21d,
        signConsistency21d: r.signConsistency21d,
      });
      map[r.eventCode] = list;
    }
  } catch {
    return {};
  }
  return map;
}

export interface PreferredReactions {
  map: EventReactionMap;
  surpriseKind: SurpriseKindFilter | "none";
}

/**
 * The one sanctioned way to choose a bucket: consensus rows when they
 * exist, proxy rows only as fallback — and the caller always learns
 * which kind it got (see gate's surprise_kind), never a silent mix.
 */
export async function getPreferredEventReactionMap(): Promise<PreferredReactions> {
  const consensus = await getEventReactionMap("consensus");
  if (Object.keys(consensus).length > 0) return { map: consensus, surpriseKind: "consensus" };
  const proxy = await getEventReactionMap("proxy");
  if (Object.keys(proxy).length > 0) return { map: proxy, surpriseKind: "proxy" };
  return { map: {}, surpriseKind: "none" };
}
