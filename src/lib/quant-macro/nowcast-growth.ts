// ─── US growth nowcast (Atlanta Fed GDPNow via FRED) ─────────────────────────
//
// One number: the GDPNow estimate of annualised quarter-on-quarter real GDP
// growth for the current quarter. GDPNOW observations are dated at the first
// day of the quarter being estimated, so the latest observation is the live
// estimate. No BEA fallback: published GDP (`A191RL1Q225SBEA`) is not a
// nowcast. Missing FRED key / empty series → null, never faked.

import { fetchFredSeries } from "./fred";

export interface GrowthNowcast {
  /** Annualised quarter-on-quarter real GDP growth, percent. */
  value: number;
  /** First day of the quarter being estimated. */
  quarterStart: string;
}

export function latestNowcast(
  series: { date: string; value: number }[],
): GrowthNowcast | null {
  const last = series[series.length - 1];
  return last ? { value: last.value, quarterStart: last.date } : null;
}

export async function getGrowthNowcast(): Promise<GrowthNowcast | null> {
  return latestNowcast(await fetchFredSeries("GDPNOW"));
}
