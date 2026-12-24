// ─── Phase 2: reaction study (free-data version) ────────────────────────────
//
// Pure functions. No DB calls here so the maths can be tested alone.
//
// Horizons: +30m, +1h, +4h (measured from the end of the no-trade window) and
// EOD, +1d, +3d, +5d, +10d (multi-day drift from the digested close = EOD of
// the release day, reported against the pre-event trend, not raw moves).
//
// Surprise labels: consensus (logged forecast) and proxy are reported
// separately and never mixed in one table row.
//
// Importance ranking is measured per pair x event, not assumed:
//   1. whipsaw       first 30m-1h range and reversal frequency
//   2. digested drift  post-blackout to EOD and +1d, with sign consistency
//   3. persistence   direction still holds at +3d / +5d
// Classes: direction_setter | day_shifter | noise, with n shown and shrinkage
// toward the pooled event family where n is small.

export interface Bar {
  tsUtc: number; // epoch ms
  open: number;
  high: number;
  low: number;
  close: number;
}

export const SHORT_HORIZONS_MIN: Array<{ key: "+30m" | "+1h" | "+4h"; minutes: number }> = [
  { key: "+30m", minutes: 30 },
  { key: "+1h", minutes: 60 },
  { key: "+4h", minutes: 240 },
];

export const MULTI_HORIZON_DAYS = [1, 3, 5, 10] as const;

export type HorizonKey = "+30m" | "+1h" | "+4h" | "EOD" | "+1d" | "+3d" | "+5d" | "+10d";

export interface ReactionResult {
  baseShort: number | null;
  eodClose: number | null;
  returnsPct: Partial<Record<HorizonKey, number>>;
  whipsawRangePct: number | null;
  reversalRate: number | null;
  /** Pre-release daily trend in percent per day (10-day slope). */
  preTrendPctPerDay: number | null;
}

function lastAtOrBefore(bars: Bar[], ts: number): Bar | null {
  let lo = 0;
  let hi = bars.length - 1;
  let found: Bar | null = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].tsUtc <= ts) {
      found = bars[mid];
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

function sameUtcDate(aMs: number, bMs: number): boolean {
  return Math.floor(aMs / 86400000) === Math.floor(bMs / 86400000);
}

/** Linear slope of log closes in percent per day, using the bars before `beforeMs`. */
export function preEventTrendPctPerDay(daily: Bar[], beforeMs: number): number | null {
  const prior = daily.filter((b) => b.tsUtc < beforeMs).slice(-11);
  if (prior.length < 5) return null;
  const xs = prior.map((b, i) => i);
  const ys = prior.map((b) => Math.log(b.close));
  const n = xs.length;
  const mx = xs.reduce((s, x) => s + x, 0) / n;
  const my = ys.reduce((s, y) => s + y, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    den += (xs[i] - mx) ** 2;
  }
  if (den === 0) return null;
  return (num / den) * 100;
}

/**
 * Measure the reaction around one release instant.
 * `intraday` and `daily` must be ascending by tsUtc.
 */
export function measureReaction(
  intraday: Bar[],
  daily: Bar[],
  releaseMs: number,
  blackoutMinutes = 15
): ReactionResult {
  const returnsPct: Partial<Record<HorizonKey, number>> = {};

  // Base for short horizons: close at the end of the no-trade window.
  const baseBar = lastAtOrBefore(intraday, releaseMs + blackoutMinutes * 60000);
  const baseShort = baseBar && baseBar.tsUtc >= releaseMs - 2 * 3600 * 1000 ? baseBar.close : null;

  let whipsawRangePct: number | null = null;
  let reversalRate: number | null = null;
  // Binary search to find intraday bars in the first hour after release.
  let lo = 0;
  let hi = intraday.length - 1;
  let startIdx = intraday.length;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (intraday[mid].tsUtc >= releaseMs) {
      startIdx = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  let endIdx = startIdx;
  while (endIdx < intraday.length && intraday[endIdx].tsUtc <= releaseMs + 60 * 60000) {
    endIdx++;
  }
  const firstHour = intraday.slice(startIdx, endIdx);
  if (firstHour.length >= 2) {
    const refBar = lastAtOrBefore(intraday, releaseMs);
    const ref = refBar?.close ?? firstHour[0].open;
    if (ref > 0) {
      const hi = Math.max(...firstHour.map((b) => b.high));
      const lo = Math.min(...firstHour.map((b) => b.low));
      whipsawRangePct = ((hi - lo) / ref) * 100;
    }
    let flips = 0;
    let prevDir = 0;
    for (let i = 1; i < firstHour.length; i++) {
      const d = Math.sign(firstHour[i].close - firstHour[i - 1].close);
      if (d !== 0 && prevDir !== 0 && d !== prevDir) flips++;
      if (d !== 0) prevDir = d;
    }
    reversalRate = flips / Math.max(1, firstHour.length - 1);
  }

  if (baseShort != null && baseShort > 0) {
    for (const h of SHORT_HORIZONS_MIN) {
      const target = releaseMs + h.minutes * 60000;
      const bar = lastAtOrBefore(intraday, target);
      if (bar && bar.tsUtc >= releaseMs) {
        returnsPct[h.key] = ((bar.close / baseShort - 1) * 100);
      }
    }
  }

  // Daily: EOD of the release day (UTC) is the digested close.
  let eodClose: number | null = null;
  let releaseDayIdx = -1;
  for (let i = 0; i < daily.length; i++) {
    if (sameUtcDate(daily[i].tsUtc, releaseMs)) {
      releaseDayIdx = i;
      eodClose = daily[i].close;
      break;
    }
    if (daily[i].tsUtc > releaseMs) break;
  }

  if (eodClose != null && baseShort != null && baseShort > 0) {
    returnsPct["EOD"] = (eodClose / baseShort - 1) * 100;
  }
  if (eodClose != null && releaseDayIdx >= 0) {
    for (const d of MULTI_HORIZON_DAYS) {
      const idx = releaseDayIdx + d;
      if (idx < daily.length && daily[idx].close > 0) {
        returnsPct[`+${d}d` as HorizonKey] = (daily[idx].close / eodClose - 1) * 100;
      }
    }
  }

  return {
    baseShort,
    eodClose,
    returnsPct,
    whipsawRangePct,
    reversalRate,
    preTrendPctPerDay: preEventTrendPctPerDay(daily, releaseMs),
  };
}

/**
 * Drift against the pre-event trend: raw multi-day move minus the move the
 * prior trend alone would have implied.
 */
export function trendAdjustedDrift(
  rawPct: number,
  preTrendPctPerDay: number | null,
  days: number
): number {
  if (preTrendPctPerDay == null) return rawPct;
  return rawPct - preTrendPctPerDay * days;
}

// ─── Surprise buckets (never mix consensus and proxy rows) ──────────────────

export type SurpriseKind = "consensus" | "proxy" | "none";
export type SurpriseBucket = "hot" | "cold" | "inline";

export function bucketSurprise(z: number): SurpriseBucket {
  if (z >= 1) return "hot";
  if (z <= -1) return "cold";
  return "inline";
}

export interface SurpriseObs {
  surpriseZ: number;
  regime: string;
  return1hPct: number | null;
  return1dPct: number | null;
  surpriseKind: SurpriseKind;
}

export interface SurpriseBucketRow {
  surpriseKind: SurpriseKind;
  bucket: SurpriseBucket;
  regime: string;
  n: number;
  mean1hPct: number | null;
  mean1dPct: number | null;
}

/** Bucket surprise x regime, with n. Consensus and proxy rows stay separate. */
export function surpriseBucketTable(obs: SurpriseObs[]): SurpriseBucketRow[] {
  const map = new Map<string, { row: SurpriseBucketRow; r1h: number[]; r1d: number[] }>();
  for (const o of obs) {
    const bucket = bucketSurprise(o.surpriseZ);
    const key = `${o.surpriseKind}|${bucket}|${o.regime}`;
    let entry = map.get(key);
    if (!entry) {
      entry = {
        row: {
          surpriseKind: o.surpriseKind,
          bucket,
          regime: o.regime,
          n: 0,
          mean1hPct: null,
          mean1dPct: null,
        },
        r1h: [],
        r1d: [],
      };
      map.set(key, entry);
    }
    entry.row.n++;
    if (o.return1hPct != null && Number.isFinite(o.return1hPct)) entry.r1h.push(o.return1hPct);
    if (o.return1dPct != null && Number.isFinite(o.return1dPct)) entry.r1d.push(o.return1dPct);
  }
  const avg = (xs: number[]): number | null =>
    xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null;
  return Array.from(map.values()).map((e) => ({
    ...e.row,
    mean1hPct: avg(e.r1h),
    mean1dPct: avg(e.r1d),
  }));
}

// ─── Importance ranking per pair x event ────────────────────────────────────

export interface ImportanceInput {
  eventCode: string;
  pair: string;
  family: string;
  n: number;
  whipsawRangePct: number | null;
  reversalRate: number | null;
  digestedDriftPct: number | null; // post-blackout to EOD/1d, signed
  signConsistency: number | null; // share of events with the same sign, 0-1
  persistencePct: number | null; // +3d / +5d drift, signed
  familyMeanDriftPct?: number | null;
}

export type ImportanceClass = "direction_setter" | "day_shifter" | "noise";

export interface ImportanceRow extends ImportanceInput {
  shrunkDriftPct: number | null;
  shrunkPersistencePct: number | null;
  classification: ImportanceClass;
  confidence: "low" | "medium" | "high";
}

/** Bühlmann shrinkage: weight grows with n, small samples lean on the family. */
export function buhlmannShrink(
  observed: number | null,
  n: number,
  prior: number,
  k = 20
): number | null {
  if (observed == null || !Number.isFinite(observed)) return null;
  const w = n / (n + k);
  return w * observed + (1 - w) * prior;
}

/**
 * Classify one event x pair row from measured numbers.
 * Direction-setters keep their direction at +3d/+5d with sign consistency.
 * Day-shifters move EOD/1d but do not persist.
 * Everything else is noise.
 */
export function classifyImportance(
  i: ImportanceInput & { shrunkDriftPct?: number | null; shrunkPersistencePct?: number | null }
): ImportanceClass {
  const drift = i.shrunkDriftPct ?? i.digestedDriftPct;
  const persist = i.shrunkPersistencePct ?? i.persistencePct;
  const consistency = i.signConsistency ?? 0;

  if (i.n < 5) return "noise";
  if (
    drift != null &&
    persist != null &&
    consistency >= 0.58 &&
    Math.abs(drift) >= 0.08 &&
    Math.abs(persist) >= 0.12 &&
    Math.sign(persist) === Math.sign(drift)
  ) {
    return "direction_setter";
  }
  if (drift != null && Math.abs(drift) >= 0.08) return "day_shifter";
  return "noise";
}

/** Rank a list of pair x event rows with shrinkage toward the family mean. */
export function rankEventImportance(rows: ImportanceInput[]): ImportanceRow[] {
  // Family mean drift (pooled across pairs), used as the shrinkage prior.
  const byFamily = new Map<string, number[]>();
  for (const r of rows) {
    if (r.digestedDriftPct == null) continue;
    const arr = byFamily.get(r.family) ?? [];
    arr.push(r.digestedDriftPct);
    byFamily.set(r.family, arr);
  }
  const familyMean = new Map<string, number>();
  for (const [fam, arr] of byFamily) {
    familyMean.set(fam, arr.reduce((s, x) => s + x, 0) / arr.length);
  }

  return rows.map((r) => {
    const prior = r.familyMeanDriftPct ?? familyMean.get(r.family) ?? 0;
    const shrunkDriftPct = buhlmannShrink(r.digestedDriftPct, r.n, prior);
    const shrunkPersistencePct = buhlmannShrink(r.persistencePct, r.n, prior * 0.5);
    const classification = classifyImportance({ ...r, shrunkDriftPct, shrunkPersistencePct });
    const confidence: ImportanceRow["confidence"] =
      r.n >= 30 ? "high" : r.n >= 12 ? "medium" : "low";
    return {
      ...r,
      shrunkDriftPct,
      shrunkPersistencePct,
      classification,
      confidence,
    };
  });
}
