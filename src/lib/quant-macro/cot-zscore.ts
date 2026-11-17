// ─── COT Rolling Z-Scores & Crowding Extremes ─────────────────────────────────
//
// For each tracked currency (and the US Dollar via the DXY contract) we compute
// 1-year and 3-year rolling Z-scores of non-commercial net positioning
// (net_lev = long_all − short_all).
//
//   z = (current − rolling_mean) / rolling_std
//
// |z| > 2.0 → "extreme", |z| > 1.5 → "elevated", else "normal".
//
// Crowding extremes are surfaced as a flat list of `{ ccy, direction, z, window }`
// where direction is "long_crowded" (z > +2.0, speculators are stacked long) or
// "short_crowded" (z < −2.0, speculators are stacked short).
//
// COT publishes weekly (every Friday). A 1-year window ≈ 52 observations, a
// 3-year window ≈ 156 observations. We require at least 5 observations before
// computing a Z-score so the function degrades gracefully for sparse history.
//
// The function is PURE — it takes the CotRecord[] and returns the result. The
// API route handles DB persistence + caching via loadCot().

import { COT_CONTRACTS } from "./constants";
import type { CotRecord } from "./types";

// ── Public types ────────────────────────────────────────────────────────────

export interface CotZHistoryPoint {
  /** ISO date (YYYY-MM-DD) of the COT observation. */
  date: string;
  /** Net non-commercial positioning (long_all − short_all) at that date. */
  net: number;
  /** 1-year rolling Z-score at that date (null before enough history). */
  z1y: number | null;
  /** 3-year rolling Z-score at that date (null before enough history). */
  z3y: number | null;
}

export type CotZStatus = "extreme" | "elevated" | "normal";

export interface CotZCcyResult {
  ccy: string;
  /** Most recent net positioning (long_all − short_all). */
  currentNet: number;
  /** Latest 1-year Z-score (null when insufficient history). */
  z1y: number | null;
  /** Latest 3-year Z-score (null when insufficient history). */
  z3y: number | null;
  /** Crowding status (derived from the larger-magnitude Z-score). */
  status: CotZStatus;
  /** Per-date history of net + Z-scores (oldest → newest). */
  history: CotZHistoryPoint[];
}

export interface CotExtreme {
  ccy: string;
  /** "long_crowded" if z > +2.0 (speculators piled long),
   *  "short_crowded" if z < −2.0 (speculators piled short). */
  direction: "long_crowded" | "short_crowded";
  /** The Z-score value that triggered the extreme. */
  z: number;
  /** Which rolling window produced the extreme ("1y" or "3y"). */
  window: "1y" | "3y";
}

export interface CotZScoreResult {
  /** Per-currency Z-score breakdown. */
  currencies: CotZCcyResult[];
  /** Flat list of crowding extremes (|z| > 2.0 in either window). */
  extremes: CotExtreme[];
}

// ── Internal config ────────────────────────────────────────────────────────

/** Minimum number of observations required before emitting a Z-score. */
const MIN_HISTORY_FOR_Z = 5;

/** Rolling window sizes (in weekly COT observations). */
const WINDOW_1Y = 52;
const WINDOW_3Y = 156;

// USD has no direct CFTC FX contract — we derive its positioning from the
// U.S. DOLLAR INDEX futures contract.
const USD_COT_KEYWORD = "U.S. DOLLAR INDEX";

// ── Helpers ─────────────────────────────────────────────────────────────────

/** Compute (mean, sample-std) of a numeric array. Returns nulls when empty. */
function meanStd(values: number[]): { mean: number; std: number } {
  const n = values.length;
  if (n === 0) return { mean: 0, std: 0 };
  const mean = values.reduce((s, v) => s + v, 0) / n;
  if (n === 1) return { mean, std: 0 };
  // Sample standard deviation (n−1) — matches the convention used by the
  // existing `computeCrowdingScore` helper in cot.ts.
  const variance =
    values.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1);
  return { mean, std: Math.sqrt(variance) };
}

/**
 * Rolling Z-score over the last `window` observations of `values`.
 * Returns null when there aren't enough observations to compute a stable
 * mean / std.
 */
function rollingZ(values: number[], window: number): number | null {
  if (values.length < MIN_HISTORY_FOR_Z) return null;
  const slice = values.slice(Math.max(0, values.length - window));
  if (slice.length < MIN_HISTORY_FOR_Z) return null;
  const { mean, std } = meanStd(slice);
  if (!Number.isFinite(std) || std === 0) return null;
  const current = slice[slice.length - 1];
  if (!Number.isFinite(current)) return null;
  return (current - mean) / std;
}

/**
 * Filter COT records to those whose `market_name` contains the contract
 * keyword (case-insensitive) AND whose `net_lev` is finite. Sorted ascending
 * by date so the most recent observation is last.
 */
function filterByContract(
  records: CotRecord[],
  keyword: string
): CotRecord[] {
  const kw = keyword.toUpperCase();
  return records
    .filter((r) => r.market_name && r.market_name.toUpperCase().includes(kw))
    .filter((r) => Number.isFinite(r.net_lev))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** Determine crowding status from a Z-score magnitude. */
function statusFromZ(z: number | null): CotZStatus {
  if (z == null || !Number.isFinite(z)) return "normal";
  if (Math.abs(z) > 2.0) return "extreme";
  if (Math.abs(z) > 1.5) return "elevated";
  return "normal";
}

/**
 * Build the per-currency result. Computes the per-date history of Z-scores
 * (each row uses the rolling window ending at that date), then surfaces the
 * most recent values.
 */
function buildCcyResult(
  ccy: string,
  records: CotRecord[]
): CotZCcyResult | null {
  if (records.length === 0) return null;

  const netSeries = records.map((r) => r.net_lev);
  const history: CotZHistoryPoint[] = records.map((r, i) => {
    const slice = netSeries.slice(0, i + 1);
    return {
      date: r.date,
      net: r.net_lev,
      z1y: rollingZ(slice, WINDOW_1Y),
      z3y: rollingZ(slice, WINDOW_3Y),
    };
  });

  const latest = history[history.length - 1];
  const z1y = latest?.z1y ?? null;
  const z3y = latest?.z3y ?? null;
  const currentNet = latest?.net ?? 0;

  // The "headline" status reflects whichever window is more extreme. Both
  // windows look at the same current value; the 3y window has more history
  // and so tends to be more extreme on genuine regime shifts.
  const zForStatus =
    z1y != null && z3y != null
      ? Math.abs(z1y) >= Math.abs(z3y)
        ? z1y
        : z3y
      : (z1y ?? z3y);
  const status = statusFromZ(zForStatus);

  return { ccy, currentNet, z1y, z3y, status, history };
}

// ── Public function ─────────────────────────────────────────────────────────

/**
 * Compute rolling 1-year and 3-year Z-scores of non-commercial net
 * positioning for every tracked currency (and USD via the DXY contract).
 *
 * The input `cotHistory` is the raw CotRecord[] from any source (CSV, CFTC
 * API, cache). The function never throws — it returns an empty result when
 * given an empty array.
 */
export function computeCotZScores(
  cotHistory: CotRecord[]
): CotZScoreResult {
  const currencies: CotZCcyResult[] = [];
  const extremes: CotExtreme[] = [];

  for (const [ccy, keyword] of Object.entries(COT_CONTRACTS)) {
    const sub = filterByContract(cotHistory, keyword);
    const result = buildCcyResult(ccy, sub);
    if (!result) continue;
    currencies.push(result);
    collectExtremes(result, extremes);
  }

  // USD via U.S. DOLLAR INDEX contract (USD has no direct FX COT contract).
  const usdSub = filterByContract(cotHistory, USD_COT_KEYWORD);
  if (usdSub.length > 0) {
    const usdResult = buildCcyResult("USD", usdSub);
    if (usdResult) {
      currencies.push(usdResult);
      collectExtremes(usdResult, extremes);
    }
  }

  return { currencies, extremes };
}

/** Push any crowding extremes (|z| > 2.0) into the `out` list. */
function collectExtremes(
  result: CotZCcyResult,
  out: CotExtreme[]
): void {
  if (result.z1y != null && Math.abs(result.z1y) > 2.0) {
    out.push({
      ccy: result.ccy,
      direction: result.z1y > 0 ? "long_crowded" : "short_crowded",
      z: result.z1y,
      window: "1y",
    });
  }
  if (result.z3y != null && Math.abs(result.z3y) > 2.0) {
    out.push({
      ccy: result.ccy,
      direction: result.z3y > 0 ? "long_crowded" : "short_crowded",
      z: result.z3y,
      window: "3y",
    });
  }
}

// ── Convenience: per-currency lookup ────────────────────────────────────────

/**
 * Return the Z-score result for a single currency.
 *
 * Returns `null` when the currency isn't tracked or has no COT history.
 * `window` selects which Z-score to surface in the headline (1y or 3y).
 */
export function getCcyZScore(
  cotHistory: CotRecord[],
  ccy: string,
  window: "1y" | "3y" = "1y"
): {
  ccy: string;
  currentNet: number;
  z: number | null;
  z1y: number | null;
  z3y: number | null;
  status: CotZStatus;
  window: "1y" | "3y";
} | null {
  const ccyUpper = ccy.toUpperCase();

  // Resolve the COT keyword for the requested currency (or the USD DXY alias).
  const keyword =
    ccyUpper === "USD"
      ? USD_COT_KEYWORD
      : COT_CONTRACTS[ccyUpper];
  if (!keyword) return null;

  const sub = filterByContract(cotHistory, keyword);
  const result = buildCcyResult(ccyUpper, sub);
  if (!result) return null;

  const z = window === "1y" ? result.z1y : result.z3y;
  return {
    ccy: ccyUpper,
    currentNet: result.currentNet,
    z,
    z1y: result.z1y,
    z3y: result.z3y,
    status: result.status,
    window,
  };
}
