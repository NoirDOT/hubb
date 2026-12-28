// ─── Per-currency financial conditions (impulse index v0) ────────────────────
//
// CognitoMacro's "relative financial conditions" model, on free data. v0 is
// a two-leg impulse index per currency, plus FX basket volatility as context:
//
//   policy impulse  = z of the 3-month policy-rate change (FRED policy series)
//   yield impulse   = z of the 3-month 10Y-yield change (US daily DGS10;
//                     others OECD monthly 10Y — labelled, lower frequency)
//   index           = mean of the available z-legs; positive = tightening
//   vol context     = mean annualised 60d realised vol across the currency's
//                     G8 crosses, from stored daily bars — reported, NOT in
//                     the index (no stored history to z against yet)
//
// Honesty: US uses daily series, every other currency leans on the OECD
// monthly 10Y — the index is monthly-stepped for them. VIX/HY legs exist for
// USD only and stay in the snapshot regime block, not silently mixed here.

import { CURRENCIES, FRED_SERIES, MAJOR_PAIRS } from "./constants";
import { fetchFredSeries } from "./fred";
import { getPriceBars } from "./price-bars";
import { FX_PAIRS } from "./fx-universe";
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
  basketVolPct: number | null;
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
  if (chg.length < Math.min(minObs, 3)) {
    return { chg3m: null, asof: null, z: null, frequency };
  }
  const cutoff = Date.now() - windowDays * 86400000;
  const window = chg.filter((p) => Date.parse(p.date + "T00:00:00Z") >= cutoff);
  if (window.length < Math.min(minObs, 3)) {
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

async function basketVolPct(ccy: string): Promise<number | null> {
  const crosses = FX_PAIRS.filter((p) => p.base === ccy || p.quote === ccy);
  if (!crosses.length) return null;
  const from = new Date(Date.now() - 120 * 86400000);
  const vols: number[] = [];
  await Promise.all(
    crosses.slice(0, 7).map(async (p) => {
      try {
        const bars = await getPriceBars(p.symbol, "1d", from, new Date(), 90);
        const closes = [...bars].sort((a, b) => a.tsUtc - b.tsUtc).map((b) => b.close);
        if (closes.length < 20) return;
        const rets: number[] = [];
        for (let i = 1; i < closes.length; i++) {
          if (closes[i - 1] > 0) rets.push((closes[i]! / closes[i - 1]! - 1) * 100);
        }
        if (rets.length < 20) return;
        const m = rets.reduce((s, x) => s + x, 0) / rets.length;
        const sd = Math.sqrt(rets.reduce((s, x) => s + (x - m) ** 2, 0) / (rets.length - 1));
        vols.push(sd * Math.sqrt(252));
      } catch {
        /* cross skipped */
      }
    })
  );
  if (!vols.length) return null;
  return Math.round((vols.reduce((s, v) => s + v, 0) / vols.length) * 100) / 100;
}

/** Gather the report from FRED + stored bars. Never throws. */
export async function getFinancialConditions(): Promise<FciReport> {
  const rows: FciCurrencyRow[] = [];
  await Promise.all(
    CURRENCIES.map(async (ccy) => {
      try {
        const ids = FRED_SERIES[ccy] ?? {};
        const [rateSeries, y10Series] = await Promise.all([
          ids.rate ? fetchFredSeries(ids.rate).catch(() => [] as Pt[]) : Promise.resolve([] as Pt[]),
          ids.yield10y ? fetchFredSeries(ids.yield10y).catch(() => [] as Pt[]) : Promise.resolve([] as Pt[]),
        ]);
        const policyImpulse = buildImpulseLeg(
          rateSeries as Pt[],
          ccy === "USD" ? "daily" : "monthly"
        );
        const yieldImpulse = buildImpulseLeg(
          y10Series as Pt[],
          ccy === "USD" ? "daily" : "monthly"
        );
        const { index, legsUsed } = impulseIndex(policyImpulse, yieldImpulse);
        rows.push({
          ccy,
          policyImpulse,
          yieldImpulse,
          index,
          legsUsed,
          basketVolPct: await basketVolPct(ccy).catch(() => null),
          note:
            ccy === "USD"
              ? "daily FRED legs"
              : "policy leg monthly-stepped; 10Y leg OECD monthly",
        });
      } catch {
        rows.push({
          ccy,
          policyImpulse: { chg3m: null, asof: null, z: null, frequency: "monthly" },
          yieldImpulse: { chg3m: null, asof: null, z: null, frequency: "monthly" },
          index: null,
          legsUsed: 0,
          basketVolPct: null,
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
      "FRED policy-rate series per currency (24h cache) — 3m change, z vs 3Y",
      "US DGS10 daily / OECD 10Y monthly (FRED) — 3m change, z vs 3Y",
      "stored daily bars (QmPriceBar) — mean 60d annualised vol across the currency's G8 crosses (context, not in the index)",
    ],
  };
}
