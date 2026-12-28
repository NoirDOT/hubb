// ─── Yield decomposition: expected path + term premium (NY Fed ACM via FRED) ─
//
// A long yield = average expected short rate over the horizon + term premium.
// FRED mirrors the NY Fed Adrian-Crump-Moench estimates daily as
// THREEFYTP{2,5,10} (percent). Expected component = yield − term premium.
// Pure helpers below; fetcher degrades to null rows, never fabricated splits.

import { fetchFredSeries } from "./fred";

export interface TermPremiumRow {
  tenorYears: number;
  yieldPct: number | null;
  termPremiumPct: number | null;
  /** Yield minus term premium: the expectations component. */
  expectedPct: number | null;
  asof: string | null;
  /** 20-observation change split (bp): Δyield = Δexpected + Δterm premium. */
  yieldChg20dBp: number | null;
  termPremiumChg20dBp: number | null;
  expectedChg20dBp: number | null;
  /** Which component drove the 20d move (descriptive, not causal). */
  driver20d: "term-premium-led" | "expected-path-led" | "unreadable" | null;
}

/** Pure 20-observation move attribution for one tenor. */
export function splitYieldChange(
  yieldNow: number | null,
  yieldPast: number | null,
  tpNow: number | null,
  tpPast: number | null,
): { yieldChgBp: number | null; tpChgBp: number | null; expectedChgBp: number | null; driver: TermPremiumRow["driver20d"] } {
  if (yieldNow == null || yieldPast == null || tpNow == null || tpPast == null) {
    return { yieldChgBp: null, tpChgBp: null, expectedChgBp: null, driver: null };
  }
  const r2 = (x: number) => Math.round(x * 100) / 100;
  const yieldChgBp = r2((yieldNow - yieldPast) * 100);
  const tpChgBp = r2((tpNow - tpPast) * 100);
  return {
    yieldChgBp,
    tpChgBp,
    expectedChgBp: r2(yieldChgBp - tpChgBp),
    driver: Math.abs(tpChgBp) >= Math.abs(yieldChgBp - tpChgBp) ? "term-premium-led" : "expected-path-led",
  };
}

/** Pure decomposition for one tenor. */
export function decomposeYield(
  yieldPct: number | null,
  termPremiumPct: number | null,
): { expectedPct: number | null } {
  if (yieldPct == null || termPremiumPct == null) return { expectedPct: null };
  return { expectedPct: Math.round((yieldPct - termPremiumPct) * 100) / 100 };
}

function latest(series: Array<{ date: string; value: number }>): { value: number; date: string } | null {
  const last = series[series.length - 1];
  return last && Number.isFinite(last.value) ? { value: last.value, date: last.date } : null;
}

const TENORS: Array<{ tenorYears: number; yieldSeries: string; tpSeries: string }> = [
  { tenorYears: 2, yieldSeries: "DGS2", tpSeries: "THREEFYTP2" },
  { tenorYears: 5, yieldSeries: "DGS5", tpSeries: "THREEFYTP5" },
  { tenorYears: 10, yieldSeries: "DGS10", tpSeries: "THREEFYTP10" },
];

export async function getTermPremiumDecomposition(): Promise<TermPremiumRow[]> {
  return Promise.all(
    TENORS.map(async ({ tenorYears, yieldSeries, tpSeries }) => {
      const [y, tp] = await Promise.all([fetchFredSeries(yieldSeries), fetchFredSeries(tpSeries)]);
      const ly = latest(y);
      const lt = latest(tp);
      const yieldPct = ly?.value ?? null;
      const termPremiumPct = lt?.value ?? null;
      const past = (s: Array<{ value: number }>) => (s.length > 20 ? s[s.length - 1 - 20].value : null);
      const split = splitYieldChange(yieldPct, past(y), termPremiumPct, past(tp));
      return {
        tenorYears,
        yieldPct,
        termPremiumPct,
        expectedPct: decomposeYield(yieldPct, termPremiumPct).expectedPct,
        asof: lt?.date ?? ly?.date ?? null,
        yieldChg20dBp: split.yieldChgBp,
        termPremiumChg20dBp: split.tpChgBp,
        expectedChg20dBp: split.expectedChgBp,
        driver20d: split.driver,
      };
    }),
  );
}
