// ─── Demand/supply inflation split (heuristic, BIS-style decomposition lite) ─
//
// BIS work1047-style question with free proxies only: is current US inflation
// pressure supply-led (energy spike) or demand-led (labour market tightening)?
//   supply pressure = WTI 3-month % change (stored daily bars)
//   demand pressure = unemployment rate change over 6 months (FRED UNRATE;
//                     falling unemployment = demand-led)
// Labels are descriptive; thresholds are stated, not fitted. No structural
// model is claimed.

import { fetchFredSeries } from "./fred";
import { getPriceBars } from "./price-bars";

export type InflationDriverLabel =
  | "supply-led (energy shock)"
  | "demand-led (labour tightening)"
  | "mixed"
  | "unreadable";

/** Pure classifier from the two signed pressures. */
export function classifyInflationDriver(
  oil3mPct: number | null,
  unempChg6mPp: number | null,
): InflationDriverLabel {
  if (oil3mPct == null || unempChg6mPp == null) return "unreadable";
  const supply = oil3mPct > 15;
  const demand = unempChg6mPp < -0.3;
  if (supply && !demand) return "supply-led (energy shock)";
  if (demand && !supply) return "demand-led (labour tightening)";
  return "mixed";
}

export interface InflationSplitRead {
  label: InflationDriverLabel;
  oil3mPct: number | null;
  unempChg6mPp: number | null;
  asof: string | null;
}

export async function getInflationSplit(now: Date = new Date()): Promise<InflationSplitRead> {
  const from = new Date(now.getTime() - 200 * 86400000);
  const bars = await getPriceBars("CL=F", "1d", from, now, 200).catch(() => []);
  const sorted = [...bars].sort((a, b) => a.tsUtc - b.tsUtc);
  let oil3mPct: number | null = null;
  if (sorted.length > 63) {
    const last = sorted[sorted.length - 1].close;
    const past = sorted[sorted.length - 1 - 63].close;
    if (past > 0 && Number.isFinite(last)) oil3mPct = Math.round((last / past - 1) * 10000) / 100;
  }
  const unrate = await fetchFredSeries("UNRATE").catch(() => [] as Array<{ date: string; value: number }>);
  let unempChg6mPp: number | null = null;
  if (unrate.length >= 7) {
    const last = unrate[unrate.length - 1].value;
    const past = unrate[unrate.length - 7].value;
    if (Number.isFinite(last) && Number.isFinite(past)) unempChg6mPp = Math.round((last - past) * 100) / 100;
  }
  return {
    label: classifyInflationDriver(oil3mPct, unempChg6mPp),
    oil3mPct,
    unempChg6mPp,
    asof: unrate.at(-1)?.date ?? null,
  };
}
