// ─── Measured reaction scores (pure) ────────────────────────────────────────
//
// One stored row per (pair, eventCode). The tier comes from the measured
// reaction study, not from the event name: drift at +1d, persistence at +5d
// and sign consistency decide direction_setter / day_shifter / noise.
//
// Pure: no DB reads. The writer and reader are in event-reactions.ts.

export type ReactionTier = "direction_setter" | "day_shifter" | "noise";

export interface EventReactionRow {
  pair: string;
  eventCode: string;
  /** Which surprise bucket measured this row. Optional for legacy callers. */
  surpriseKind?: "consensus" | "proxy" | string;
  family: string;
  tier: ReactionTier;
  n: number;
  /** Mean move from EOD of the release day to +1 trading day, in percent. */
  drift1dPct: number | null;
  /** Mean move from EOD to +5 trading days, in percent. */
  drift5dPct: number | null;
  signConsistency: number | null;
  whipsawRangePct: number | null;
  confidence: "low" | "medium" | "high";
  /** Horizons: mean +1h move from blackout-end base (intraday bars only). */
  drift1hPct?: number | null;
  n1h?: number | null;
  /** Mean +21 trading-day (~1 month) drift from EOD of the release day. */
  drift21dPct?: number | null;
  n21d?: number | null;
  signConsistency21d?: number | null;
}

/**
 * Typical path shape across horizons (primer's catalyst classification):
 * does the first-hour move hold, fade, or build? Descriptive, from measured
 * horizon means only. Nulls shrink the read honestly.
 */
export function classifyReactionPath(
  h1: number | null | undefined,
  d1: number | null | undefined,
  d5: number | null | undefined,
  d21: number | null | undefined,
): string {
  const s = (x: number | null | undefined) => (x == null || x === 0 ? 0 : Math.sign(x));
  const sh = s(h1), s1 = s(d1), s5 = s(d5), s21 = s(d21);
  if (!sh && !s1 && !s5 && !s21) return "not measured";
  if (sh && s1 && sh !== s1) return "first-hour move fades by next day";
  if (s1 && s5 && s1 !== s5) return "next-day move reverses within the week";
  if (s5 && s21 && s5 !== s21) return "week move reverses over the month";
  const seq = [s1, s5, s21].filter(Boolean);
  if (seq.length >= 2 && seq.every((x) => x === seq[0])) {
    const mags = [d1, d5, d21].filter((x): x is number => x != null && x !== 0).map(Math.abs);
    if (mags.length >= 2 && mags.every((m, i) => i === 0 || m >= mags[i - 1])) return "builds over time";
    return "front-loaded, then holds";
  }
  if (s1) return "next-day move only";
  return "late move only";
}

/**
 * Minimum number of past releases before a Horizons cell is called usable.
 * Below this the cell is still shown, but marked "thin": the mean and hit
 * rate can flip on one or two releases, so they carry no weight.
 */
export const MIN_TRUSTED_N = 5;

/** "thin" when the sample is below MIN_TRUSTED_N, "ok" otherwise, "none" when empty. */
export function horizonSampleTrust(n: number | null | undefined): "none" | "thin" | "ok" {
  if (n == null || !Number.isFinite(n) || n <= 0) return "none";
  return n < MIN_TRUSTED_N ? "thin" : "ok";
}

/**
 * Wilson score interval for a hit rate (95% default). Honest uncertainty for
 * small cells: n=5 all-hits still spans roughly [0.57, 1.00], not certainty.
 */
export function wilsonInterval(hits: number, n: number, z = 1.96): [number, number] | null {
  if (!(n > 0) || hits < 0 || hits > n) return null;
  const p = hits / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const centre = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  const r3 = (x: number) => Math.round(x * 1000) / 1000;
  return [r3(Math.max(0, centre - half)), r3(Math.min(1, centre + half))];
}

/** eventCode -> measured rows for that event (one row per pair). */
export type EventReactionMap = Record<string, EventReactionRow[]>;

/** Pairs the study measures, and the currencies that reach each pair. */
export const CURRENCY_PAIRS: Record<string, string[]> = {
  USD: ["EURUSD", "GBPUSD"],
  EUR: ["EURUSD"],
  GBP: ["GBPUSD"],
  AUD: ["AUDCHF"],
  CHF: ["AUDCHF"],
  JPY: ["JP225"],
};

const TIER_RANK: Record<ReactionTier, number> = {
  direction_setter: 3,
  day_shifter: 2,
  noise: 1,
};

export function eventCodeOf(currency: string, event: string): string {
  return `${currency.toUpperCase()}_${event.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`;
}

export function linkedPairs(currency: string): string[] {
  return CURRENCY_PAIRS[currency.toUpperCase()] ?? [];
}

function strongestTier(tiers: ReactionTier[]): ReactionTier {
  let best: ReactionTier = "noise";
  for (const t of tiers) if (TIER_RANK[t] > TIER_RANK[best]) best = t;
  return best;
}

/**
 * Measured tier for one currency event, taken from the pairs that trade that
 * currency. Returns null when the study has no row for it.
 */
export function tierForCurrencyEvent(
  map: EventReactionMap | null | undefined,
  currency: string,
  eventCode: string
): { tier: ReactionTier; n: number; confidence: string } | null {
  const rows = map?.[eventCode];
  if (!rows || rows.length === 0) return null;
  const pairs = linkedPairs(currency);
  const hit = rows.filter((r) => pairs.includes(r.pair));
  if (hit.length === 0) return null;
  return {
    tier: strongestTier(hit.map((r) => r.tier)),
    n: Math.max(...hit.map((r) => r.n)),
    confidence: hit.reduce((a, b) => (b.n > a.n ? b : a)).confidence,
  };
}

/** Mean drift for one currency event across its linked pairs. */
export function driftForCurrencyEvent(
  map: EventReactionMap | null | undefined,
  currency: string,
  eventCode: string
): { drift1dPct: number | null; drift5dPct: number | null; n: number; confidence: string } | null {
  const rows = map?.[eventCode];
  if (!rows || rows.length === 0) return null;
  const pairs = linkedPairs(currency);
  const hit = rows.filter((r) => pairs.includes(r.pair) && r.drift1dPct != null);
  if (hit.length === 0) return null;
  const wsum = hit.reduce((s, r) => s + r.n, 0);
  if (wsum <= 0) return null;
  const mean = (pick: (r: EventReactionRow) => number | null): number | null => {
    const usable = hit.filter((r) => pick(r) != null);
    if (usable.length === 0) return null;
    const w = usable.reduce((s, r) => s + r.n, 0);
    if (w <= 0) return null;
    return Math.round((usable.reduce((s, r) => s + (pick(r) as number) * r.n, 0) / w) * 1000) / 1000;
  };
  return {
    drift1dPct: mean((r) => r.drift1dPct),
    drift5dPct: mean((r) => r.drift5dPct),
    n: Math.max(...hit.map((r) => r.n)),
    confidence: hit.reduce((a, b) => (b.n > a.n ? b : a)).confidence,
  };
}

/** Best measured row for a currency event, for the advisor note. */
export function measuredForCurrencyEvent(
  map: EventReactionMap | null | undefined,
  currency: string,
  eventCode: string
): {
  pair: string;
  tier: ReactionTier;
  drift1dPct: number | null;
  drift5dPct: number | null;
  n: number;
  confidence: string;
} | null {
  const rows = map?.[eventCode];
  if (!rows || rows.length === 0) return null;
  const pairs = linkedPairs(currency);
  const hit = rows.filter((r) => pairs.includes(r.pair));
  if (hit.length === 0) return null;
  const best = hit.reduce((a, b) => (b.n > a.n ? b : a));
  return {
    pair: best.pair,
    tier: strongestTier(hit.map((r) => r.tier)),
    drift1dPct: best.drift1dPct,
    drift5dPct: best.drift5dPct,
    n: best.n,
    confidence: best.confidence,
  };
}

export interface PairDriftScore {
  pair: string;
  tier: ReactionTier;
  drift_1d_pct: number | null;
  drift_5d_pct: number | null;
  n: number;
  confidence: string;
  events: string[];
}

/**
 * Small per-pair score for the gate: n-weighted mean of the measured +1d and
 * +5d drift of the events in the current risk window. Only measured rows count.
 */
export function pairDriftScores(
  map: EventReactionMap | null | undefined,
  events: Array<{ currency: string; eventCode: string }>
): Record<string, PairDriftScore> {
  if (!map) return {};
  const acc = new Map<string, { rows: EventReactionRow[]; codes: Set<string> }>();
  for (const ev of events) {
    const pairs = linkedPairs(ev.currency);
    if (pairs.length === 0) continue;
    const rows = map[ev.eventCode];
    if (!rows) continue;
    for (const r of rows) {
      if (!pairs.includes(r.pair)) continue;
      const entry = acc.get(r.pair) ?? { rows: [], codes: new Set<string>() };
      if (!entry.codes.has(ev.eventCode)) {
        entry.rows.push(r);
        entry.codes.add(ev.eventCode);
      }
      acc.set(r.pair, entry);
    }
  }
  const out: Record<string, PairDriftScore> = {};
  for (const [pair, entry] of acc) {
    const weighted = (pick: (r: EventReactionRow) => number | null): number | null => {
      const usable = entry.rows.filter((r) => pick(r) != null);
      if (usable.length === 0) return null;
      const w = usable.reduce((s, r) => s + r.n, 0);
      if (w <= 0) return null;
      return Math.round((usable.reduce((s, r) => s + (pick(r) as number) * r.n, 0) / w) * 1000) / 1000;
    };
    const top = entry.rows.reduce((a, b) => (b.n > a.n ? b : a));
    out[pair] = {
      pair,
      tier: strongestTier(entry.rows.map((r) => r.tier)),
      drift_1d_pct: weighted((r) => r.drift1dPct),
      drift_5d_pct: weighted((r) => r.drift5dPct),
      n: top.n,
      confidence: top.confidence,
      events: Array.from(entry.codes),
    };
  }
  return out;
}
