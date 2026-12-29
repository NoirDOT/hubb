// ─── Reaction model v0 (experimental): surprise × regime → direction ────────
//
// The measurement layer (event-reactions/horizons) records what happened;
// this v0 model predicts direction: P(+1d move up) conditional on surprise
// sign × regime stance at release, with shrinkage toward the family base
// rate (partial pooling). Walk-forward honest scoring vs declared baselines
// (always-follow-the-surprise, unconditional majority). Direction only —
// magnitude needs far more data. Experimental; not wired into the gate.
//
// Data: stored QmEvent surprises (consensus kind only, quarantined proxies
// excluded), stored bars via measureReaction, nearest prior QmRegimeV2Snapshot
// stance. Non-US proxy rows are excluded exactly as in measurement.

import { db } from "@/lib/db";
import { measureReaction, type Bar } from "./reaction-study-v2";
import { classifyEvent } from "./direction-state";
import { linkedPairs, wilsonInterval } from "./reaction-scores";

export interface ReactionObs {
  ms: number;
  pair: string;
  family: string;
  surpriseZ: number;
  stance: string; // tightening | easing | growth_shock | neutral | unknown
  fwd1dPct: number;
}

export type SurpriseSign = 1 | -1;

export function surpriseSignOf(z: number): SurpriseSign | null {
  if (z >= 0.5) return 1;
  if (z <= -0.5) return -1;
  return null; // inline prints carry no directional model input
}

export interface BucketStat {
  key: string;
  stance: string;
  sign: SurpriseSign;
  n: number;
  hits: number;
  /** Share of +1d moves in the surprise-implied direction, shrunk to prior. */
  hitRateShrunk: number;
  /** Wilson 95% interval on the raw hit rate [lo, hi], or null when n=0. */
  ciLo: number | null;
  ciHi: number | null;
}

const SHRINK_K = 10;

export function bucketKey(sign: SurpriseSign, stance: string): string {
  return `${stance}|${sign > 0 ? "hot" : "cold"}`;
}

/** Pure fit: conditional buckets with shrinkage toward the overall base rate. */
export function fitBuckets(obs: ReactionObs[]): Map<string, BucketStat> {
  const usable = obs.filter((o) => surpriseSignOf(o.surpriseZ) != null && o.fwd1dPct !== 0);
  const baseHits = usable.filter((o) => Math.sign(o.fwd1dPct) === surpriseSignOf(o.surpriseZ)).length;
  const prior = usable.length ? baseHits / usable.length : 0.5;
  const byKey = new Map<string, { stance: string; sign: SurpriseSign; n: number; hits: number }>();
  for (const o of usable) {
    const sign = surpriseSignOf(o.surpriseZ)!;
    const key = bucketKey(sign, o.stance);
    const cur = byKey.get(key) ?? { stance: o.stance, sign, n: 0, hits: 0 };
    cur.n++;
    if (Math.sign(o.fwd1dPct) === sign) cur.hits++;
    byKey.set(key, cur);
  }
  const out = new Map<string, BucketStat>();
  for (const [key, b] of byKey) {
    out.set(key, {
      key,
      stance: b.stance,
      sign: b.sign,
      n: b.n,
      hits: b.hits,
      hitRateShrunk: Math.round(((b.hits + SHRINK_K * prior) / (b.n + SHRINK_K)) * 1000) / 1000,
      ciLo: wilsonInterval(b.hits, b.n)?.[0] ?? null,
      ciHi: wilsonInterval(b.hits, b.n)?.[1] ?? null,
    });
  }
  return out;
}

/** Predict +1d direction sign from a fitted bucket; falls back to overall prior. */
export function predictSign(buckets: Map<string, BucketStat>, sign: SurpriseSign, stance: string, priorHitRate: number): 1 | -1 {
  const b = buckets.get(bucketKey(sign, stance));
  const rate = b ? b.hitRateShrunk : priorHitRate;
  const implied = rate >= 0.5 ? sign : -sign;
  return implied as 1 | -1;
}

export interface ReactionModelScore {
  n: number;
  modelHitPct: number | null;
  followHitPct: number | null;
  unconditionalHitPct: number | null;
}

/** Pure expanding-window walk-forward vs baselines. */
export function walkForwardReaction(obs: ReactionObs[], minTrain = 30): ReactionModelScore {
  const sorted = [...obs]
    .filter((o) => surpriseSignOf(o.surpriseZ) != null && o.fwd1dPct !== 0)
    .sort((a, b) => a.ms - b.ms);
  if (sorted.length <= minTrain) return { n: 0, modelHitPct: null, followHitPct: null, unconditionalHitPct: null };
  let mHits = 0, fHits = 0, uHits = 0, n = 0;
  for (let t = minTrain; t < sorted.length; t++) {
    const train = sorted.slice(0, t);
    const buckets = fitBuckets(train);
    const priorHits = train.filter((o) => Math.sign(o.fwd1dPct) === surpriseSignOf(o.surpriseZ)).length;
    const prior = priorHits / train.length;
    const upCount = train.filter((o) => o.fwd1dPct > 0).length;
    const unconditional: 1 | -1 = upCount >= train.length / 2 ? 1 : -1;
    const o = sorted[t];
    const sign = surpriseSignOf(o.surpriseZ)!;
    const actual = Math.sign(o.fwd1dPct) as 1 | -1;
    if (predictSign(buckets, sign, o.stance, prior) === actual) mHits++;
    if (sign === actual) fHits++;
    if (unconditional === actual) uHits++;
    n++;
  }
  const pct = (h: number) => Math.round((h / n) * 1000) / 10;
  return { n, modelHitPct: pct(mHits), followHitPct: pct(fHits), unconditionalHitPct: pct(uHits) };
}

// ─── DB gatherer ─────────────────────────────────────────────────────────────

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

async function loadBars(symbol: string, interval: "1h" | "1d", from: Date): Promise<Bar[]> {
  try {
    const rows = await db.qmPriceBar.findMany({
      where: { symbol, interval, tsUtc: { gte: from } },
      orderBy: { tsUtc: "asc" },
      take: interval === "1h" ? 60000 : 5000,
      select: { tsUtc: true, open: true, high: true, low: true, close: true },
    });
    return rows.map((r) => ({ tsUtc: r.tsUtc.getTime(), open: r.open, high: r.high, low: r.low, close: r.close }));
  } catch {
    return [];
  }
}

const PAIR_SYMBOLS: Record<string, string> = {
  EURUSD: "EURUSD=X",
  GBPUSD: "GBPUSD=X",
  AUDCHF: "AUDCHF=X",
  JP225: "^N225",
};

export interface ReactionModelRead {
  buckets: BucketStat[];
  score: ReactionModelScore;
  obsN: number;
  asof: string;
}

export async function getReactionModel(now: Date = new Date()): Promise<ReactionModelRead> {
  const empty: ReactionModelRead = { buckets: [], score: { n: 0, modelHitPct: null, followHitPct: null, unconditionalHitPct: null }, obsN: 0, asof: now.toISOString().slice(0, 10) };
  try {
    const from = new Date(now.getTime() - 400 * 86400000);
    const [events, regimes] = await Promise.all([
      db.qmEvent.findMany({
        where: { actual: { not: null }, forecastLast: { not: null }, surpriseKind: "consensus", releaseTsUtc: { gte: from, lte: now } },
        orderBy: { releaseTsUtc: "asc" },
        take: 2000,
        select: { event: true, eventCode: true, currency: true, releaseTsUtc: true, forecastLast: true, actual: true },
      }),
      db.qmRegimeV2Snapshot.findMany({ orderBy: { computedAt: "asc" }, select: { policyStance: true, computedAt: true, asof: true } }).catch(() => []),
    ]);
    if (events.length === 0) return empty;

    const byCode = new Map<string, Array<{ ms: number; surprise: number }>>();
    for (const ev of events) {
      const f = parseNum(ev.forecastLast);
      const a = parseNum(ev.actual);
      if (f == null || a == null) continue;
      const code = ev.eventCode || `${ev.currency}_${ev.event.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`;
      const arr = byCode.get(code) ?? [];
      arr.push({ ms: ev.releaseTsUtc.getTime(), surprise: a - f });
      byCode.set(code, arr);
    }

    const barsFrom = new Date(events[0].releaseTsUtc.getTime() - 20 * 86400000);
    const barsBySymbol = new Map<string, { h1: Bar[]; d1: Bar[] }>();
    for (const sym of Object.values(PAIR_SYMBOLS)) {
      barsBySymbol.set(sym, { h1: await loadBars(sym, "1h", barsFrom), d1: await loadBars(sym, "1d", barsFrom) });
    }

    const stanceAt = (ms: number): string => {
      let stance = "unknown";
      for (const r of regimes) {
        if (r.computedAt.getTime() <= ms) stance = r.policyStance;
        else break;
      }
      return stance;
    };

    const obs: ReactionObs[] = [];
    for (const ev of events) {
      const f = parseNum(ev.forecastLast);
      const a = parseNum(ev.actual);
      if (f == null || a == null) continue;
      const code = ev.eventCode || `${ev.currency}_${ev.event.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`;
      const prior = (byCode.get(code) ?? []).filter((s) => s.ms < ev.releaseTsUtc.getTime()).map((s) => s.surprise);
      if (prior.length < 5) continue;
      const sd = stdev(prior);
      if (!(sd > 0)) continue;
      const z = (a - f) / sd;
      if (!surpriseSignOf(z)) continue;
      const family = classifyEvent(ev.event || code).family;
      for (const pair of linkedPairs(ev.currency)) {
        const sym = PAIR_SYMBOLS[pair];
        const bars = sym ? barsBySymbol.get(sym) : undefined;
        if (!bars || bars.d1.length === 0) continue;
        const r = measureReaction(bars.h1, bars.d1, ev.releaseTsUtc.getTime(), 15);
        const fwd = r.returnsPct["+1d"] ?? null;
        if (fwd == null || fwd === 0) continue;
        obs.push({ ms: ev.releaseTsUtc.getTime(), pair, family, surpriseZ: z, stance: stanceAt(ev.releaseTsUtc.getTime()), fwd1dPct: fwd });
      }
    }

    return {
      buckets: [...fitBuckets(obs).values()].sort((x, y) => y.n - x.n),
      score: walkForwardReaction(obs),
      obsN: obs.length,
      asof: now.toISOString().slice(0, 10),
    };
  } catch {
    return empty;
  }
}
