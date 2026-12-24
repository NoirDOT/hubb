// ─── Cross-event surprise index ──────────────────────────────────────────────
//
// One number per currency: are the recent prints beating forecast?
// A print that beats forecast pushes the index up. A miss pushes it down.
// Old prints count less (exponential decay over 30 days).
//
// Rules:
//   - Only high-impact events count.
//   - When the unit is not sure, use the sign only (see detectUnitMismatch).
//   - The index runs from -1 to +1.
//   - No ML. Pure sum with decay.
//
// Pure: no DB read and no network. The caller passes the surprises.

export interface SurpriseEntry {
  /** Currency code, e.g. "USD". */
  currency: string;
  /** Event name, e.g. "CPI y/y". */
  event: string;
  /** Date of the release (ISO). */
  releaseDate: string;
  /** The raw surprise (actual - forecast), or null. */
  surprise: number | null;
  /** True when the printed series uses a different unit than the event. */
  unitMismatch: boolean;
}

export interface SurpriseIndexResult {
  currency: string;
  index: number; // -1 to +1
  count: number; // how many surprises went into the index
  latest: string | null; // date of the most recent print
}

/** Number of days of half-life for the decay. After 30 days a print counts half. */
const HALF_LIFE_DAYS = 30;

/** Minimum number of surprises before the index is meaningful. */
const MIN_SURPRISES = 3;

function daysBetween(a: string, b: string): number {
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  if (!Number.isFinite(ta) || !Number.isFinite(tb)) return 0;
  return Math.max(0, (ta - tb) / 86400000);
}

/**
 * Build the surprise index for every currency in the input.
 * @param entries  Surprises to aggregate.
 * @param asOf     Date to compute the index against (defaults to now).
 */
export function buildSurpriseIndex(
  entries: SurpriseEntry[],
  asOf: string = new Date().toISOString()
): SurpriseIndexResult[] {
  const byCurrency = new Map<string, SurpriseEntry[]>();
  for (const e of entries) {
    const ccy = e.currency.toUpperCase();
    if (!byCurrency.has(ccy)) byCurrency.set(ccy, []);
    byCurrency.get(ccy)!.push(e);
  }

  const results: SurpriseIndexResult[] = [];
  for (const [ccy, list] of byCurrency) {
    let weightedSum = 0;
    let weightTotal = 0;
    let count = 0;
    let latest: string | null = null;

    for (const e of list) {
      // Skip entries with no surprise.
      let sign: number | null = null;
      if (e.unitMismatch) {
        // Use sign only.
        if (e.surprise == null) continue;
        sign = e.surprise > 0 ? 1 : e.surprise < 0 ? -1 : 0;
      } else if (e.surprise != null && Number.isFinite(e.surprise)) {
        // Scale by sign, capped at ±1.
        sign = e.surprise > 0 ? 1 : e.surprise < 0 ? -1 : 0;
      } else {
        continue;
      }

      const age = daysBetween(asOf, e.releaseDate);
      const weight = Math.pow(0.5, age / HALF_LIFE_DAYS);
      weightedSum += sign * weight;
      weightTotal += weight;
      count++;
      if (latest == null || e.releaseDate > latest) latest = e.releaseDate;
    }

    const raw = weightTotal > 0 ? weightedSum / weightTotal : 0;
    const index = Math.max(-1, Math.min(1, Math.round(raw * 100) / 100));
    results.push({ currency: ccy, index, count, latest });
  }

  return results.sort((a, b) => b.index - a.index);
}

/**
 * Returns true when the index has enough data to be meaningful.
 */
export function surpriseIndexReady(r: SurpriseIndexResult): boolean {
  return r.count >= MIN_SURPRISES;
}
