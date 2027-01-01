// ─── Spread percentile position (CognitoMacro-style asymmetry context) ───────
//
// "US 2Y differentials above the 95th percentile of their 1Y range" is the
// single most repeated framing in the harvested macro-tweet ideas: percentile
// position, not level, is what makes a differential tradeable or asymmetric.
// HUBB stores levels; this module adds the rank.
//
// Data honesty (the 2Y problem): only the US has a daily 2Y on free FRED
// (DGS2). Non-US legs exist as OECD *monthly* 10Y series (IRLTLT01xxM156N),
// so pair differentials are computed at 10Y / monthly frequency — labelled
// as such, never passed off as 2Y. The US 2Y/10Y levels themselves get true
// daily 1Y percentiles. When a free non-US 2Y source is confirmed, the same
// builder applies unchanged.
//
// Pure builders take {date,value} histories so they are unit-testable; the
// gatherer fetches through the existing FRED cache (24h).

import { CURRENCIES, FRED_SERIES, MAJOR_PAIRS } from "./constants";
import { fetchFredSeries } from "./fred";
import { getOfficialFundamentals } from "./official-fundamentals";

export interface Pt {
  date: string;
  value: number;
}

export interface PercentileStat {
  /** Latest value in the window. */
  latest: number;
  /** Date of the latest observation. */
  asof: string;
  /** Observations inside the window. */
  n: number;
  min: number;
  max: number;
  /** Share of window values at or below the latest, 0-100. */
  pct: number;
  /** (latest − mean) / sd of the window; 0 when sd is 0. */
  z: number;
}

/** Pure: finite observations inside the trailing window, oldest first. */
export function windowValues(history: Pt[], windowDays: number, nowMs: number = Date.now()): Pt[] {
  const cutoff = nowMs - windowDays * 86400000;
  return history.filter(
    (p) => Number.isFinite(p.value) && Date.parse(p.date + "T00:00:00Z") >= cutoff
  );
}

/**
 * Pure: percentile + z of the latest observation vs its trailing window.
 * Null when the window has fewer than `minObs` points — never a guessed rank.
 */
export function percentileOfLatest(
  history: Pt[],
  opts: { windowDays: number; minObs: number },
  nowMs: number = Date.now()
): PercentileStat | null {
  const w = windowValues(history, opts.windowDays, nowMs);
  if (w.length < opts.minObs) return null;
  const vals = w.map((p) => p.value);
  const latest = vals[vals.length - 1]!;
  const n = vals.length;
  const mean = vals.reduce((s, v) => s + v, 0) / n;
  const sd = Math.sqrt(vals.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(1, n - 1));
  const below = vals.filter((v) => v <= latest).length;
  return {
    latest: Math.round(latest * 1000) / 1000,
    asof: w[w.length - 1]!.date,
    n,
    min: Math.min(...vals),
    max: Math.max(...vals),
    pct: Math.round((100 * below) / n * 10) / 10,
    z: sd > 0 ? Math.round(((latest - mean) / sd) * 100) / 100 : 0,
  };
}

export interface DiffPercentileRow {
  pair: string;
  base: string;
  quote: string;
  /** Latest base − quote differential at the series tenor (pp). */
  diff: number | null;
  pct: number | null;
  z: number | null;
  n: number | null;
  /** Honest label: what frequency and tenor the legs actually are. */
  frequency: "monthly";
  tenor: "10y";
}

/** Pure: month-keyed latest value per series, for month alignment. */
export function monthlyLast(history: Pt[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const p of history) {
    if (!Number.isFinite(p.value)) continue;
    m.set(p.date.slice(0, 7), p.value);
  }
  return m;
}

/**
 * Pure: build the 10Y differential percentile table for the 28-cross G8
 * universe from per-currency OECD monthly 10Y histories. A pair row is null
 * wherever either leg lacks ≥ `minObs` aligned months in the window.
 */
export function buildDifferentialPercentiles(
  histByCcy: Record<string, Pt[]>,
  opts: { windowMonths?: number; minObs?: number } = {}
): DiffPercentileRow[] {
  const windowMonths = opts.windowMonths ?? 36;
  const minObs = opts.minObs ?? 24;
  const monthly = new Map<string, Map<string, number>>();
  for (const [ccy, hist] of Object.entries(histByCcy)) monthly.set(ccy, monthlyLast(hist));

  const rows: DiffPercentileRow[] = [];
  for (const [base, quote] of MAJOR_PAIRS) {
    const bm = monthly.get(base);
    const qm = monthly.get(quote);
    let diff: number | null = null;
    let pct: number | null = null;
    let z: number | null = null;
    let n: number | null = null;
    if (bm && qm) {
      const months = [...bm.keys()].filter((k) => qm.has(k)).sort();
      const cutoff = windowMonths;
      const recent = months.slice(-cutoff);
      const diffs = recent.map((k) => (bm.get(k)! - qm.get(k)!) as number);
      if (diffs.length >= minObs) {
        const latest = diffs[diffs.length - 1]!;
        const mean = diffs.reduce((s, v) => s + v, 0) / diffs.length;
        const sd = Math.sqrt(
          diffs.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(1, diffs.length - 1)
        );
        diff = Math.round(latest * 1000) / 1000;
        pct = Math.round((100 * diffs.filter((v) => v <= latest).length) / diffs.length * 10) / 10;
        z = sd > 0 ? Math.round(((latest - mean) / sd) * 100) / 100 : 0;
        n = diffs.length;
      }
    }
    rows.push({
      pair: `${base}${quote}`,
      base,
      quote,
      diff,
      pct,
      z,
      n,
      frequency: "monthly",
      tenor: "10y",
    });
  }
  return rows;
}

export interface SpreadPercentileReport {
  asof: string;
  us: { y2: PercentileStat | null; y10: PercentileStat | null };
  pairs: DiffPercentileRow[];
  sources: string[];
}

/** Gather from the FRED cache (24h). Never throws. */
export async function getSpreadPercentiles(): Promise<SpreadPercentileReport> {
  const histByCcy: Record<string, Pt[]> = {};
  const official = await getOfficialFundamentals().catch(() => null);
  await Promise.all(
    CURRENCIES.map(async (ccy) => {
      const offY10 = official?.byCcy?.[ccy]?.yield10y?.points;
      if (offY10 && offY10.length) {
        histByCcy[ccy] = offY10.map((p) => ({ date: p.date, value: p.value }));
        return;
      }
      const id = FRED_SERIES[ccy]?.yield10y;
      if (!id) return;
      histByCcy[ccy] = ((await fetchFredSeries(id).catch(() => [])) as Pt[]).filter((p) =>
        Number.isFinite(p.value)
      );
    })
  );
  const [y2, y10] = await Promise.all([
    fetchFredSeries("DGS2").catch(() => [] as Pt[]),
    fetchFredSeries("DGS10").catch(() => [] as Pt[]),
  ]);

  return {
    asof: new Date().toISOString().slice(0, 10),
    us: {
      y2: percentileOfLatest(y2 as Pt[], { windowDays: 365, minObs: 120 }),
      y10: percentileOfLatest(y10 as Pt[], { windowDays: 365, minObs: 120 }),
    },
    pairs: buildDifferentialPercentiles(histByCcy),
    sources: [
      "US DGS2/DGS10 daily (FRED) — 1Y percentile",
      "OECD 10Y monthly per currency (FRED IRLTLT01xxM156N), except EUR: ECB AAA spot curve 10Y daily proxy (not benchmark) — 3Y percentile, monthly legs",
      "2Y differentials not computed: no free non-US 2Y series (documented gap)",
    ],
  };
}
