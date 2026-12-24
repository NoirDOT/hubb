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
  family: string;
  tier: ReactionTier;
  n: number;
  surpriseKind?: string;
  /** Mean move from EOD of the release day to +1 trading day, in percent. */
  drift1dPct: number | null;
  /** Mean move from EOD to +5 trading days, in percent. */
  drift5dPct: number | null;
  signConsistency: number | null;
  whipsawRangePct: number | null;
  confidence: "low" | "medium" | "high";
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
  /** Surprise bucket of the measured rows: consensus, proxy or mixed. */
  surprise_kind: string;
}

/** Single bucket name for a row set, or "mixed" when both kinds appear. */
export function surpriseKindOfRows(rows: EventReactionRow[] | undefined): string | null {
  if (!rows || rows.length === 0) return null;
  const kinds = new Set(rows.map((r) => r.surpriseKind).filter((k): k is string => !!k));
  if (kinds.size === 0) return null;
  return kinds.size === 1 ? Array.from(kinds)[0] : "mixed";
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
      surprise_kind: surpriseKindOfRows(entry.rows) ?? "none",
    };
  }
  return out;
}
