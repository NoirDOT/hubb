// ─── Policy expectations (market-implied where free, labelled proxies) ───────
//
// Extends the USD SOFR proxy and the BoE SONIA OIS curve to all G8 currencies:
//
//   USD  CME 3M SOFR futures (delayed, via Yahoo) — ~3-month expected change
//   GBP  Bank of England SONIA OIS curve (official) — change vs 1-month spot
//        at 3 / 6 / 12 months
//   EUR, JPY, CAD  2Y yield minus the policy rate = proxy for the expected
//                  average policy change over 2 years (NOT an OIS curve)
//   AUD, NZD, CHF  a 3M interbank rate is the only free front-end leg, so the
//                  same gap (3M − policy) is shown and labelled as a proxy
//
// Missing legs stay null. Never throws.

import { CURRENCIES, CURRENCY_META } from "./constants";
import { getAllTwoYearSeries, type TwoYearSeries } from "./g10-rates";
import { getPolicyRates } from "./policy-rates";
import { fetchImpliedPathProxy } from "./implied-path";
import { getBoeOisPath } from "./boe-ois";

export interface PolicyPathRow {
  ccy: string;
  bank: string;
  /** 2Y yield (%), or the labelled 3M proxy where y2Proxy is true. */
  y2Pct: number | null;
  y2Date: string | null;
  y2Source: string | null;
  y2Proxy: boolean;
  policyPct: number | null;
  policyDate: string | null;
  policySource: string | null;
  /** (y2 − policy) × 100, bp. Positive = market prices tighter policy ahead. */
  gap2yBp: number | null;
  path3mBp: number | null;
  path6mBp: number | null;
  path12mBp: number | null;
  pathSource: string;
  note: string | null;
}

export interface PolicyPathsReport {
  asof: string;
  rows: PolicyPathRow[];
  notes: string[];
  sources: string[];
}

export async function getPolicyPaths(): Promise<PolicyPathsReport> {
  const [twoYear, usdProxy, boeOis, policyReport] = await Promise.all([
    getAllTwoYearSeries().catch(() => ({}) as Record<string, TwoYearSeries>),
    fetchImpliedPathProxy().catch(() => null),
    getBoeOisPath().catch(() => null),
    getPolicyRates().catch(() => null),
  ]);
  const policy: Record<string, { date: string; value: number; source: string | null } | null> = {};
  for (const ccy of CURRENCIES) {
    const r = policyReport?.rates?.[ccy];
    policy[ccy] =
      r && r.value != null
        ? { date: r.date ?? "", value: r.value, source: r.source ?? null }
        : null;
  }

  const rows: PolicyPathRow[] = CURRENCIES.map((ccy) => {
    const series = twoYear[ccy];
    const y2Last = series && series.points.length > 0 ? series.points[series.points.length - 1]! : null;
    const pol = policy[ccy] ?? null;
    const gap2yBp =
      y2Last != null && pol != null
        ? Math.round((y2Last.value - pol.value) * 100)
        : null;
    let path3mBp: number | null = null;
    let path6mBp: number | null = null;
    let path12mBp: number | null = null;
    let pathSource = "Unavailable on free data";
    let note: string | null = null;

    if (ccy === "USD") {
      if (usdProxy) {
        path3mBp =
          usdProxy.expected_change_3m_pp != null
            ? Math.round(usdProxy.expected_change_3m_pp * 100)
            : null;
        pathSource = "CME 3M SOFR futures via Yahoo (delayed) — proxy, not an OIS curve";
        if (path3mBp == null) note = "SOFR futures proxy returned no value this run.";
      } else {
        pathSource = "SOFR futures proxy unavailable this run";
        note = "SOFR futures proxy returned no value this run.";
      }
    } else if (ccy === "GBP") {
      if (boeOis) {
        path3mBp = boeOis.changeBp.m3;
        path6mBp = boeOis.changeBp.m6;
        path12mBp = boeOis.changeBp.m12;
        pathSource = "BoE SONIA OIS curve (official, daily; change vs 1-month spot)";
      } else {
        pathSource = "BoE SONIA OIS curve unavailable this run";
        note = "BoE OIS curve returned no value this run.";
      }
    } else if (series && y2Last) {
      pathSource = series.proxy
        ? "3M interbank minus policy — front-end proxy; no free 2Y / OIS curve"
        : "2Y yield minus policy rate — 2Y expected policy gap proxy, not an OIS curve";
      note = "The gap column is the proxy for expected policy change; no free market-implied 3m path exists for this currency.";
    } else {
      note = "No free 2Y yield or OIS curve for this currency.";
    }

    return {
      ccy,
      bank: CURRENCY_META[ccy]?.cb ?? ccy,
      y2Pct: y2Last ? Math.round(y2Last.value * 1000) / 1000 : null,
      y2Date: y2Last?.date ?? null,
      y2Source: series?.source ?? null,
      y2Proxy: series?.proxy ?? false,
      policyPct: pol ? Math.round(pol.value * 1000) / 1000 : null,
      policyDate: pol?.date || null,
      policySource: pol?.source ?? null,
      gap2yBp,
      path3mBp,
      path6mBp,
      path12mBp,
      pathSource,
      note,
    };
  });

  return {
    asof: new Date().toISOString().slice(0, 10),
    rows,
    notes: [
      "USD: ~3-month expected change from consecutive 3M SOFR futures (proxy). GBP: official BoE SONIA OIS curve change vs 1-month spot at 3/6/12 months.",
      "EUR, JPY, CAD: 2Y government yield minus the policy rate is a proxy for the expected average policy change over 2 years — not an OIS forward curve.",
      "AUD, NZD, CHF: no free 2Y or OIS curve; a 3M interbank rate is shown instead (labelled as a proxy).",
      "Policy rates: USD/EUR/GBP from FRED (DFF, ECBDFR, IUDSOIA); CAD from BoC Valet V39079; AUD from RBA F1.1 FIRMMCRT (monthly average); CHF from the SNB data portal; NZD/JPY from BIS WS_CBPOL (sourced from RBNZ/BoJ). Each row shows the rate date.",
      "Positive gap = the market prices higher policy ahead than the current rate.",
    ],
    sources: [
      "FRED DGS2 and USD/EUR/GBP policy series (DFF, ECBDFR, IUDSOIA)",
      "Official policy rates: Bank of Canada Valet V39079 (CAD), RBA F1.1 FIRMMCRT (AUD), SNB data portal (CHF), BIS WS_CBPOL sourced from RBNZ/BoJ (NZD/JPY)",
      "ECB Data Portal AAA yield curve 2Y; BoE nominal gilt curve 2Y; Japan MOF JGB 2Y; Bank of Canada 2Y benchmark",
      "CME 3M SOFR futures via Yahoo (delayed proxy); Bank of England SONIA OIS curve (official)",
    ],
  };
}
