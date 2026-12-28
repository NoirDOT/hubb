// ─── Market-implied real yields (US TIPS + UK ILGs, free) ────────────────────
//
// CognitoMacro's "real yield differentials" model, market-implied where free
// data exists: FRED carries the daily TIPS-derived real yields (DFII5/DFII10)
// and breakevens (T5YIE/T10YIE) for the US, and the BoE publishes the UK
// implied real gilt curve (already read by ./uk-real). This module puts the
// US real curve, breakevens, 20d/60d changes and the 3Y percentile of the
// 10Y real yield in one place, and pairs it with the UK curve.
//
// Honesty: only USD and GBP have free market real yields. EUR/JPY and the
// rest keep the ex-post (policy − CPI) proxy in the relative-value table —
// labelled there, not silently mixed here.

import { fetchFredSeries } from "./fred";
import { getUkRealCurve } from "./uk-real";
import { percentileOfLatest, type Pt, type PercentileStat } from "./spread-percentiles";

export interface RealYieldLeg {
  /** Latest level (%). */
  level: number | null;
  asof: string | null;
  /** Change over ~20 trading days / ~60 trading days (bp). */
  chg20dBp: number | null;
  chg60dBp: number | null;
}

export interface RealYieldMonitor {
  asof: string;
  us: {
    real5: RealYieldLeg;
    real10: RealYieldLeg;
    breakeven5: RealYieldLeg;
    breakeven10: RealYieldLeg;
    /** 3Y percentile of the 10Y real yield level (daily observations). */
    real10Percentile: PercentileStat | null;
  };
  uk: {
    real10: number | null;
    asof: string | null;
    /** UK 10Y real minus US 10Y real, bp. */
    gbUsReal10yDiffBp: number | null;
  };
  notes: string[];
  sources: string[];
}

/** Pure: level + as-of + 20d/60d changes from a daily series. */
export function buildLeg(series: Pt[]): RealYieldLeg {
  const pts = series.filter((p) => Number.isFinite(p.value));
  if (!pts.length) {
    return { level: null, asof: null, chg20dBp: null, chg60dBp: null };
  }
  const last = pts[pts.length - 1]!;
  const back = (days: number): number | null => {
    const target = Date.parse(last.date + "T00:00:00Z") - days * 86400000;
    let best: Pt | null = null;
    for (const p of pts) {
      const t = Date.parse(p.date + "T00:00:00Z");
      if (t <= target) best = p;
    }
    return best ? best.value : null;
  };
  const b20 = back(28);
  const b60 = back(84);
  return {
    level: Math.round(last.value * 1000) / 1000,
    asof: last.date,
    chg20dBp: b20 != null ? Math.round((last.value - b20) * 100) : null,
    chg60dBp: b60 != null ? Math.round((last.value - b60) * 100) : null,
  };
}

/** Pure builder (inputs pre-fetched so it is unit-testable). */
export function buildRealYieldMonitor(input: {
  real5: Pt[];
  real10: Pt[];
  be5: Pt[];
  be10: Pt[];
  ukReal10: number | null;
  ukAsof: string | null;
}): RealYieldMonitor {
  const real10Leg = buildLeg(input.real10);
  return {
    asof: new Date().toISOString().slice(0, 10),
    us: {
      real5: buildLeg(input.real5),
      real10: real10Leg,
      breakeven5: buildLeg(input.be5),
      breakeven10: buildLeg(input.be10),
      real10Percentile: percentileOfLatest(input.real10, { windowDays: 1095, minObs: 250 }),
    },
    uk: {
      real10: input.ukReal10,
      asof: input.ukAsof,
      gbUsReal10yDiffBp:
        input.ukReal10 != null && real10Leg.level != null
          ? Math.round((input.ukReal10 - real10Leg.level) * 100)
          : null,
    },
    notes: [
      "USD: TIPS-implied real yields (DFII) and breakevens via FRED, daily.",
      "GBP: BoE implied real gilt curve (official). EUR/JPY/others have no free market real yield — ex-post proxy lives in the relative-value table.",
      "Percentile window: 3Y of daily observations, minimum 250.",
    ],
    sources: [
      "FRED DFII5/DFII10/T5YIE/T10YIE (daily, 24h cache)",
      "Bank of England GLC real curve zip (via ./uk-real)",
    ],
  };
}

/** Gather from FRED + the existing UK real curve reader. Never throws. */
export async function getRealYieldMonitor(): Promise<RealYieldMonitor> {
  const [real5, real10, be5, be10, uk] = await Promise.all([
    fetchFredSeries("DFII5").catch(() => [] as Pt[]),
    fetchFredSeries("DFII10").catch(() => [] as Pt[]),
    fetchFredSeries("T5YIE").catch(() => [] as Pt[]),
    fetchFredSeries("T10YIE").catch(() => [] as Pt[]),
    getUkRealCurve().catch(() => null),
  ]);
  return buildRealYieldMonitor({
    real5: real5 as Pt[],
    real10: real10 as Pt[],
    be5: be5 as Pt[],
    be10: be10 as Pt[],
    ukReal10: uk?.realPct.y10 ?? null,
    ukAsof: uk?.asof ?? null,
  });
}
