// ─── Real yield differential per currency pair ─────────────────────────────────────
//
// Computes the real yield differential between every pair of the 8 major currencies.
// Real yield = policy rate - CPI YoY (ex-post real rate).
// The differential is: realYield(base) - realYield(quote)
//   → Positive = base currency has higher real yield → base strengthens
//
// Uses the same FRED series as the composite (policy rate + CPI).
// When FRED data is missing, the value is null and the pair is skipped.
//
// Output: differential in percentage points, keyed by pair symbol (base+quote).
//
// Pure: no DB read. Caller provides the per-currency realRate and policyRate.

import { CURRENCIES, FRED_SERIES, MAJOR_PAIRS } from "./constants";

/** Real yield = policy rate minus CPI YoY inflation. Both in percent. */
export function computeRealYield(
  policyRate: number | null,
  cpiYoy: number | null
): number | null {
  if (policyRate == null || cpiYoy == null || !Number.isFinite(policyRate) || !Number.isFinite(cpiYoy)) {
    return null;
  }
  return Number((policyRate - cpiYoy).toFixed(3));
}

/** Compute real yield differential for a currency pair. */
export function computePairDifferential(
  baseCcy: string,
  quoteCcy: string,
  realYields: Record<string, number | null>
): number | null {
  const baseYield = realYields[baseCcy];
  const quoteYield = realYields[quoteCcy];
  if (baseYield == null || quoteYield == null) return null;
  return Number((baseYield - quoteYield).toFixed(3));
}

/** Compute real yield differentials for all major pairs. */
export function computeAllPairDifferentials(
  realYields: Record<string, number | null>
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [base, quote] of MAJOR_PAIRS) {
    const diff = computePairDifferential(base, quote, realYields);
    if (diff != null) {
      out[`${base}${quote}`] = diff;
    }
  }
  return out;
}

/** Fetch the latest FRED observations for a series, return latest value. */
export async function fetchLatestFRED(seriesId: string): Promise<number | null> {
  const key = process.env.FRED_API_KEY;
  if (!key) return null;
  const url =
    `https://api.stlouisfed.org/fred/series/observations?series_id=${encodeURIComponent(seriesId)}` +
    `&api_key=${encodeURIComponent(key)}&file_type=json&observation_start=2020-01-01`;
  try {
    const res = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": "MacroBiasBot/1.0" },
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) return null;
    const json = await res.json();
    const obs: Array<{ date: string; value: string }> = json?.observations ?? [];
    if (obs.length === 0) return null;
    const last = obs[obs.length - 1];
    const v = Number(last.value);
    if (Number.isFinite(v)) return v;
    return null;
  } catch {
    return null;
  }
}

export interface RealYieldSnapshot {
  asOf: string;
  realYields: Record<string, number | null>;
  policyRates: Record<string, number | null>;
  cpiYoys: Record<string, number | null>;
  differentials: Record<string, number>;
}

export async function computeRealYieldSnapshot(
  fredData: Record<string, Record<string, number | null | undefined>>,
  asOf: string = new Date().toISOString()
): Promise<RealYieldSnapshot> {
  const realYields: Record<string, number | null> = {};
  const policyRates: Record<string, number | null> = {};
  const cpiYoys: Record<string, number | null> = {};

  for (const ccy of CURRENCIES) {
    const d = fredData[ccy] || {};
    const policy = d.current_rate ?? null;
    const cpi = d.cpi_yoy ?? null;
    realYields[ccy] = computeRealYield(policy, cpi);
    policyRates[ccy] = policy;
    cpiYoys[ccy] = cpi;

    if (realYields[ccy] == null) {
      const rateSeriesId = FRED_SERIES[ccy]?.rate;
      const cpiSeriesId = FRED_SERIES[ccy]?.cpi;
      if (rateSeriesId) {
        const rate = await fetchLatestFRED(rateSeriesId);
        if (rate != null) policyRates[ccy] = rate;
      }
      if (cpiSeriesId) {
        const cpi = await fetchLatestFRED(cpiSeriesId);
        if (cpi != null) cpiYoys[ccy] = cpi;
      }
      if (policyRates[ccy] != null && cpiYoys[ccy] != null) {
        realYields[ccy] = computeRealYield(policyRates[ccy], cpiYoys[ccy]);
      }
    }
  }

  const differentials = computeAllPairDifferentials(realYields);

  return {
    asOf,
    realYields,
    policyRates,
    cpiYoys,
    differentials,
  };
}
