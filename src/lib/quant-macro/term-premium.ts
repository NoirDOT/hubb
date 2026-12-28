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
      return {
        tenorYears,
        yieldPct,
        termPremiumPct,
        expectedPct: decomposeYield(yieldPct, termPremiumPct).expectedPct,
        asof: lt?.date ?? ly?.date ?? null,
      };
    }),
  );
}
