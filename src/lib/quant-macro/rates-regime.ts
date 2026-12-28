// ─── Front-end rates regime: 3m2y pricing vs inflation pace ──────────────────
//
// Primer logic (Capital Flows): the front end (3m2y) prices the Fed path;
// whether that pricing is momentum or fighting the data depends on inflation's
// level AND rate of change. We report agreement descriptively:
//   gap > 0  = market pricing tighter policy ahead (2Y above 3M)
//   pace     = CPI 3-month annualised rate vs the 12-month YoY rate
//              (pace > YoY means inflation pressure is accelerating)
// No predictive claim: the label names whether pricing and pace agree.

import { fetchFredSeries } from "./fred";

export interface InflationPace {
  yoyPct: number | null;
  /** Annualised 3-month change in the CPI index, percent. */
  pace3mAnnPct: number | null;
}

/** Pure: YoY and 3-month annualised pace from a monthly CPI index series. */
export function inflationPace(cpi: Array<{ date: string; value: number }>): InflationPace {
  const vals = cpi.map((c) => c.value).filter((v) => Number.isFinite(v) && v > 0);
  if (vals.length < 13) return { yoyPct: null, pace3mAnnPct: null };
  const last = vals[vals.length - 1];
  const yoy = Math.round((last / vals[vals.length - 13] - 1) * 10000) / 100;
  const pace =
    vals.length >= 4
      ? Math.round((Math.pow(last / vals[vals.length - 4], 4) - 1) * 10000) / 100
      : null;
  return { yoyPct: yoy, pace3mAnnPct: pace };
}

export type FrontEndRegime =
  | "pricing agrees: tightening pressure"
  | "pricing hawkish vs cooling pace"
  | "pricing agrees: easing pressure"
  | "pricing fights rising pace"
  | "unreadable";

/** Pure classifier: sign(3m2y gap) vs sign(inflation-pace acceleration). */
export function frontEndRegime(gapBp: number | null, pace: InflationPace): FrontEndRegime {
  if (gapBp == null || pace.yoyPct == null || pace.pace3mAnnPct == null) return "unreadable";
  const accelerating = pace.pace3mAnnPct > pace.yoyPct;
  if (gapBp > 0 && accelerating) return "pricing agrees: tightening pressure";
  if (gapBp > 0 && !accelerating) return "pricing hawkish vs cooling pace";
  if (gapBp < 0 && !accelerating) return "pricing agrees: easing pressure";
  if (gapBp < 0 && accelerating) return "pricing fights rising pace";
  return "unreadable";
}

export interface RatesRegimeRead {
  gap3m2yBp: number | null;
  yoyPct: number | null;
  pace3mAnnPct: number | null;
  regime: FrontEndRegime;
  asof: string | null;
}

export async function getRatesRegime(): Promise<RatesRegimeRead> {
  const [dgs3mo, dgs2, cpi] = await Promise.all([
    fetchFredSeries("DGS3MO"),
    fetchFredSeries("DGS2"),
    fetchFredSeries("CPIAUCSL"),
  ]);
  const last3m = dgs3mo[dgs3mo.length - 1] ?? null;
  const last2y = dgs2[dgs2.length - 1] ?? null;
  const gap =
    last3m && last2y && Number.isFinite(last3m.value) && Number.isFinite(last2y.value)
      ? Math.round((last2y.value - last3m.value) * 100)
      : null;
  const pace = inflationPace(cpi);
  return {
    gap3m2yBp: gap,
    yoyPct: pace.yoyPct,
    pace3mAnnPct: pace.pace3mAnnPct,
    regime: frontEndRegime(gap, pace),
    asof: last2y?.date ?? null,
  };
}
