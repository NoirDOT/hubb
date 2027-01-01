// ─── Per-currency financial conditions (impulse index v0) ────────────────────
//
// CognitoMacro's "relative financial conditions" model, on free data. v0 is
// a two-leg impulse index per currency, plus FX basket volatility as context:
//
//   policy impulse  = z of the 3-month policy-rate change (FRED policy series)
//   yield impulse   = z of the 3-month 10Y-yield change (US daily DGS10;
//                     EUR daily ECB AAA spot curve proxy, not the benchmark
//                     yield; others OECD monthly 10Y — labelled)
//   index           = mean of the available z-legs; positive = tightening
//
// Honesty: US and EUR use daily series, every other currency leans on the
// OECD monthly 10Y — the index is monthly-stepped for them. VIX/HY legs exist
// for USD only and stay in the snapshot regime block, not silently mixed here.

import { CURRENCIES, FRED_SERIES, MAJOR_PAIRS } from "./constants";
import { fetchFredSeries } from "./fred";
import { getOfficialFundamentals } from "./official-fundamentals";
import { getPolicyRates } from "./policy-rates";
import { type Pt } from "./spread-percentiles";

export interface ImpulseLeg {
  /** 3-month change in the underlying (pp for rates, bp-style rounding 2dp). */
  chg3m: number | null;
  asof: string | null;
  /** z of the change vs the 3Y history of 3m changes. */
  z: number | null;
  frequency: "daily" | "monthly";
}

export interface FciCurrencyRow {
  ccy: string;
  policyImpulse: ImpulseLeg;
  yieldImpulse: ImpulseLeg;
  /** Mean z of the available legs; positive = tighter conditions. */
  index: number | null;
  legsUsed: number;
  note: string;
}

export interface FciReport {
  asof: string;
  rows: FciCurrencyRow[];
  sources: string[];
}

/** Pure: rolling k-day change series from an observation history. */
export function rollingChangeSeries(history: Pt[], lookbackDays: number): Pt[] {
  const pts = history.filter((p) => Number.isFinite(p.value));
  const out: Pt[] = [];
  for (let i = 0; i < pts.length; i++) {
    const target = Date.parse(pts[i]!.date + "T00:00:00Z") - lookbackDays * 86400000;
    let best: Pt | null = null;
    for (let j = i - 1; j >= 0; j--) {
      if (Date.parse(pts[j]!.date + "T00:00:00Z") <= target) {
        best = pts[j]!;
        break;
      }
    }
    if (best) out.push({ date: pts[i]!.date, value: pts[i]!.value - best.value });
  }
  return out;
}

/** Pure: latest change + z vs the window of changes. */
export function buildImpulseLeg(
  history: Pt[],
  frequency: ImpulseLeg["frequency"],
  windowDays = 1095,
  minObs = 24
): ImpulseLeg {
  const chg = rollingChangeSeries(history, 91);
  const cutoff = Date.now() - windowDays * 86400000;
  const window = chg.filter((p) => Date.parse(p.date + "T00:00:00Z") >= cutoff);
  if (window.length < minObs) {
    return { chg3m: null, asof: null, z: null, frequency };
  }
  const vals = window.map((p) => p.value);
  const latest = vals[vals.length - 1]!;
  const mean = vals.reduce((s, v) => s + v, 0) / vals.length;
  const sd = Math.sqrt(vals.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(1, vals.length - 1));
  return {
    chg3m: Math.round(latest * 100) / 100,
    asof: window[window.length - 1]!.date,
    z: sd > 0 ? Math.round(((latest - mean) / sd) * 100) / 100 : 0,
    frequency,
  };
}

/** Pure: mean of available z-legs (missing legs dropped, count reported). */
export function impulseIndex(policy: ImpulseLeg, yieldLeg: ImpulseLeg): { index: number | null; legsUsed: number } {
  const zs = [policy.z, yieldLeg.z].filter((z): z is number => z != null);
  if (!zs.length) return { index: null, legsUsed: 0 };
  return { index: Math.round((zs.reduce((s, z) => s + z, 0) / zs.length) * 100) / 100, legsUsed: zs.length };
}

/** Gather the report from FRED. Never throws. */
export async function getFinancialConditions(): Promise<FciReport> {
  const rows: FciCurrencyRow[] = [];
  const [policyRates, official] = await Promise.all([
    getPolicyRates().catch(() => null),
    getOfficialFundamentals().catch(() => null),
  ]);
  await Promise.all(
    CURRENCIES.map(async (ccy) => {
      try {
        const ids = FRED_SERIES[ccy] ?? {};
        const pol = policyRates?.rates?.[ccy];
        const rateSeries: Pt[] = (pol?.history ?? [])
          .filter((p) => Number.isFinite(p.value))
          .map((p) => ({ date: p.date, value: p.value }));
        const offY10 = official?.byCcy?.[ccy]?.yield10y?.points;
        const y10Series: Pt[] = offY10?.length
          ? offY10.map((p) => ({ date: p.date, value: p.value }))
          : ids.yield10y
            ? ((await fetchFredSeries(ids.yield10y).catch(() => [] as Pt[])) as Pt[])
            : [];
        const dailyPolicy = ["USD", "EUR", "GBP", "CAD", "NZD", "JPY"].includes(ccy);
        const dailyYield = ccy === "USD" || ccy === "EUR";
        const policyImpulse = buildImpulseLeg(
          rateSeries,
          dailyPolicy ? "daily" : "monthly"
        );
        const yieldImpulse = buildImpulseLeg(
          y10Series,
          dailyYield ? "daily" : "monthly"
        );
        const { index, legsUsed } = impulseIndex(policyImpulse, yieldImpulse);
        rows.push({
          ccy,
          policyImpulse,
          yieldImpulse,
          index,
          legsUsed,
          note:
            ccy === "USD"
              ? "daily FRED policy + 10Y legs"
              : ccy === "EUR"
                ? "policy leg official daily; 10Y leg ECB AAA spot curve (daily proxy, not benchmark)"
                : dailyPolicy
                  ? "policy leg official daily/monthly; 10Y leg OECD monthly"
                  : "policy leg official monthly; 10Y leg OECD monthly",
        });
      } catch {
        rows.push({
          ccy,
          policyImpulse: { chg3m: null, asof: null, z: null, frequency: "monthly" },
          yieldImpulse: { chg3m: null, asof: null, z: null, frequency: "monthly" },
          index: null,
          legsUsed: 0,
          note: "source unavailable this run",
        });
      }
    })
  );
  const order = new Map(MAJOR_PAIRS.flat().map((c) => [c, 0]));
  rows.sort((a, b) => (order.get(a.ccy) ?? 99) - (order.get(b.ccy) ?? 99));
  return {
    asof: new Date().toISOString().slice(0, 10),
    rows,
    sources: [
      "Official policy rates per currency (central banks / BIS / FRED, 6h cache) — 3m change, z vs 3Y",
      "US DGS10 daily / EUR ECB AAA spot curve 10Y daily proxy (not benchmark) / OECD 10Y monthly (FRED) — 3m change, z vs 3Y",
    ],
  };
}
