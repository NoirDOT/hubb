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
import { fetchFredSeries } from "./fred";
import { fetchYahooCandles } from "./yahoo-fetch";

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

// ─── Long-history proxy backfill (2010+, approximate release instants) ───────
//
// The live consensus archive only starts Dec 2026. For a quick long-run read
// we score FRED prints (revised latest vintage — labelled proxy, mild
// revision look-ahead) against a trailing-mean expectation, at *scheduled*
// release times (CPI ~13th 13:30Z, PCE month-end 13:30Z, NFP first Friday
// 13:30Z, GDP advance ~30th 12:30Z), with forward returns from Yahoo daily
// closes. Approximate instants smear timing by days — this is a base-rate
// sanity check on 15 years, not measurement-grade, and stays quarantined
// from the live buckets above.

export interface LongPrint {
  family: string;
  ms: number;
  value: number;
}

/** Pure: trailing-mean surprises + z-scores from a print series. */
export function surprisesFromPrints(prints: LongPrint[]): Array<{ family: string; ms: number; z: number }> {
  const sorted = [...prints].sort((a, b) => a.ms - b.ms);
  const surprises: number[] = [];
  const out: Array<{ family: string; ms: number; z: number }> = [];
  for (let i = 0; i < sorted.length; i++) {
    if (i >= 12) {
      const expected = sorted.slice(i - 12, i).reduce((s, p) => s + p.value, 0) / 12;
      const surprise = sorted[i].value - expected;
      if (surprises.length >= 5) {
        const sd = stdev(surprises);
        if (sd > 0) out.push({ family: sorted[i].family, ms: sorted[i].ms, z: surprise / sd });
      }
      surprises.push(surprise);
    }
  }
  return out;
}

/** Pure: +1 trading-day return from the EOD close of the release UTC date. */
export function forwardReturnPct(bars: Array<{ ms: number; close: number }>, releaseMs: number): number | null {
  const sorted = [...bars].sort((a, b) => a.ms - b.ms);
  const relDate = new Date(releaseMs).toISOString().slice(0, 10);
  let eodIdx = -1;
  for (let i = 0; i < sorted.length; i++) {
    if (new Date(sorted[i].ms).toISOString().slice(0, 10) === relDate) eodIdx = i;
    else if (sorted[i].ms > releaseMs && eodIdx >= 0) break;
  }
  if (eodIdx < 0 || eodIdx + 1 >= sorted.length) return null;
  const base = sorted[eodIdx].close;
  if (!(base > 0)) return null;
  return Math.round(((sorted[eodIdx + 1].close / base - 1) * 100) * 100) / 100;
}

/** Pure assembly: long-history observations for EURUSD/GBPUSD (USD events). */
export function buildLongHistoryObs(
  events: Array<{ family: string; ms: number; z: number }>,
  barsByPair: Record<string, Array<{ ms: number; close: number }>>,
): ReactionObs[] {
  const obs: ReactionObs[] = [];
  for (const ev of events) {
    if (!surpriseSignOf(ev.z)) continue;
    for (const pair of ["EURUSD", "GBPUSD"]) {
      const bars = barsByPair[pair];
      if (!bars) continue;
      const fwd = forwardReturnPct(bars, ev.ms);
      if (fwd == null || fwd === 0) continue;
      obs.push({ ms: ev.ms, pair, family: ev.family, surpriseZ: ev.z, stance: "unknown", fwd1dPct: fwd });
    }
  }
  return obs.sort((a, b) => a.ms - b.ms);
}

function firstFridayUtc(year: number, monthIdx: number): number {
  const d = new Date(Date.UTC(year, monthIdx, 1));
  const add = (5 - d.getUTCDay() + 7) % 7;
  return Date.UTC(year, monthIdx, 1 + add, 13, 30);
}

async function longHistoryPrints(): Promise<LongPrint[]> {
  const since = { observationStart: "2010-01-01" };
  const [cpi, pce, payems, gdp] = await Promise.all([
    fetchFredSeries("CPIAUCSL", since).catch(() => []),
    fetchFredSeries("PCEPILFE", since).catch(() => []),
    fetchFredSeries("PAYEMS", since).catch(() => []),
    fetchFredSeries("A191RL1Q225SBEA", since).catch(() => []),
  ]);
  const momPct = (s: Array<{ date: string; value: number }>) =>
    s.flatMap((p, i) => (i === 0 || !(p.value > 0) || !(s[i - 1].value > 0) ? [] : [{ date: p.date, value: (p.value / s[i - 1].value - 1) * 100 }]));
  const out: LongPrint[] = [];
  for (const p of momPct(cpi as Array<{ date: string; value: number }>)) {
    const [y, m] = p.date.split("-").map(Number);
    out.push({ family: "inflation", ms: Date.UTC(y, m, 13, 13, 30), value: p.value });
  }
  for (const p of momPct(pce as Array<{ date: string; value: number }>)) {
    const [y, m] = p.date.split("-").map(Number);
    out.push({ family: "inflation", ms: Date.UTC(y, m + 1, 0, 13, 30), value: p.value });
  }
  const pay = payems as Array<{ date: string; value: number }>;
  for (let i = 1; i < pay.length; i++) {
    const [y, m] = pay[i].date.split("-").map(Number);
    out.push({ family: "labour", ms: firstFridayUtc(y, m), value: pay[i].value - pay[i - 1].value });
  }
  for (const p of gdp as Array<{ date: string; value: number }>) {
    const [y, m] = p.date.split("-").map(Number);
    out.push({ family: "activity", ms: Date.UTC(y, m + 3, 0, 12, 30), value: p.value });
  }
  return out;
}

export interface LongHistoryRead {
  score: ReactionModelScore;
  obsN: number;
}

export async function getLongHistoryScore(now: Date = new Date()): Promise<LongHistoryRead> {
  const empty: LongHistoryRead = { score: { n: 0, modelHitPct: null, followHitPct: null, unconditionalHitPct: null }, obsN: 0 };
  try {
    const prints = await longHistoryPrints();
    if (prints.length < 40) return empty;
    const byFamily = new Map<string, LongPrint[]>();
    for (const p of prints) {
      const arr = byFamily.get(p.family) ?? [];
      arr.push(p);
      byFamily.set(p.family, arr);
    }
    const events = [...byFamily.entries()].flatMap(([fam, ps]) =>
      surprisesFromPrints(ps).map((e) => ({ ...e, family: fam })),
    );
    const period1 = new Date("2010-01-01");
    const [eur, gbp] = await Promise.all([
      fetchYahooCandles("EURUSD=X", { period1, period2: now, interval: "1d" }),
      fetchYahooCandles("GBPUSD=X", { period1, period2: now, interval: "1d" }),
    ]);
    const barsByPair: Record<string, Array<{ ms: number; close: number }>> = {
      EURUSD: eur.map((c) => ({ ms: c.timestamp * 1000, close: c.close })),
      GBPUSD: gbp.map((c) => ({ ms: c.timestamp * 1000, close: c.close })),
    };
    const obs = buildLongHistoryObs(events, barsByPair);
    return { score: walkForwardReaction(obs, 60), obsN: obs.length };
  } catch {
    return empty;
  }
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
  longHistory?: LongHistoryRead;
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

    const longHistory = await getLongHistoryScore(now).catch(() => undefined);
    return {
      buckets: [...fitBuckets(obs).values()].sort((x, y) => y.n - x.n),
      score: walkForwardReaction(obs),
      obsN: obs.length,
      asof: now.toISOString().slice(0, 10),
      longHistory,
    };
  } catch {
    return empty;
  }
}
