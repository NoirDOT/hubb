// ─── Nowcast of growth using free data ─────────────────────────────────────────────
//
// Uses free FRED series to provide a live nowcast of GDP growth before the
// official advance estimate is released.
//
// Best free source: FRED series `GDPNOW` (Atlanta Fed GDPNow) — updated during
// the quarter, before BEA's advance estimate.
// Alternative: FRED series `A191RL1Q225SBEA` (BEA real GDP percent change, q/q SAAR).
//
// Both require a free FRED API key (register at fred.stlouisfed.org/docs/api/api_key.html).
//
// Output: nowcast value in percent change at annual rate, with provenance flag.

import { fetchLatestFRED } from "./real-yield-differential";

/** Free nowcast series IDs and their human-readable names. */
export const NOWCAST_SERIES = {
  // US: Atlanta Fed GDPNow is the primary nowcast. Updated during the quarter.
  US: {
    seriesId: "GDPNOW",
    name: "GDPNow (Atlanta Fed)",
    description: "Nowcast of Q GDP growth, updated during the quarter, before BEA advance estimate."
  },
  // US: BEA real GDP as fallback / complementary series.
  US_BEA: {
    seriesId: "A191RL1Q225SBEA",
    name: "BEA Real GDP (q/q SAAR)",
    description: "BEA real GDP percent change from preceding quarter, seasonally adjusted at annual rate."
  },
} as const;

// Type guard — narrow to a known series entry
function isNowCastSeries(s: string): s is keyof typeof NOWCAST_SERIES {
  return s in NOWCAST_SERIES;
}

/** Fetch the latest nowcast value from FRED for a given series ID. */
export async function fetchNowCast(seriesId: string): Promise<number | null> {
  if (!isNowCastSeries(seriesId)) return null;
  const val = await fetchLatestFRED(seriesId);
  if (val == null) return null;
  return val;
}

/** Fetch nowcast for all available series. */
export async function fetchAllNowCasts(): Promise<Record<string, number | null>> {
  const out: Record<string, number | null> = {};
  for (const key of Object.keys(NOWCAST_SERIES)) {
    const seriesId = (NOWCAST_SERIES as any)[key].seriesId;
    out[key] = await fetchNowCast(seriesId);
  }
  return out;
}

/** Classify growth regime based on nowcast value. */
export function classifyGrowthRegime(value: number | null): string {
  if (value == null) return "unknown";
  if (value >= 3) return "above-trend";
  if (value <= 0) return "recession-risk";
  return "below-trend";
}

/** Public entrypoint: fetch nowcasts and return a summary. */
export async function runGrowthNowcast(): Promise<{
  series: Record<string, number | null>;
  bestNowCast: number | null;
  bestSource: string | null;
  regime: string;
  asOf: string;
}> {
  const series = await fetchAllNowCasts();
  let best: number | null = null;
  let bestSource: string | null = null;

  const preferenceOrder = ["US", "US_BEA"];
  for (const key of preferenceOrder) {
    if (series[key] != null && Number.isFinite(series[key])) {
      best = series[key];
      bestSource = key;
      break;
    }
  }

  return {
    series,
    bestNowCast: best,
    bestSource,
    regime: classifyGrowthRegime(best),
    asOf: new Date().toISOString()
  };
}
