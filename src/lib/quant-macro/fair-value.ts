// ─── Fair value (BEER) and FX vs rates mispricing ───────────────────────────
//
// Two cross-sectional time-series models per G8 pair (28 crosses), free data:
//
//   Fair Value (BEER, behavioural equilibrium exchange rate)
//     log spot = a + b1·ln(CPI_base / CPI_quote) + b2·(10Y_base − 10Y_quote) + e
//
//   FX vs Rates Mispricing
//     log spot = a + b·(2Y_base − 2Y_quote) + e
//
// Spot comes from stored daily bars (QmPriceBar, 1d → monthly last close).
// Macro comes from FRED CPI and 10Y series, OECD official CPI (GBP/JPY/AUD/
// CAD/NZD/CHF) and the ECB AAA 10Y spot curve for EUR (a labelled proxy, not
// the benchmark yield) — monthly last, carried forward when a series is
// quarterly — and the G10 2Y legs in ./g10-rates (5 true 2Y legs, 3 labelled
// 3M proxies). Every regression is ordinary least squares with an intercept,
// run on the common months of that pair.
//
// Honest limits (shown in the UI): a statistical equilibrium is NOT a
// forecast. With ~2 years of stored daily bars the sample is short, so each
// row reports R², residual z and the month count; gaps can stay open for a
// long time. Missing legs stay null, never invented.

import { CURRENCIES, FRED_SERIES } from "./constants";
import { fetchFredSeries } from "./fred";
import { getOfficialFundamentals } from "./official-fundamentals";
import { FX_PAIRS } from "./fx-universe";
import { getPriceBars } from "./price-bars";
import { getAllTwoYearSeries, type TwoYearSeries } from "./g10-rates";

export interface SeriesPt {
  date: string;
  value: number;
}

export interface OlsResult {
  coef: number[];
  fitted: number[];
  residuals: number[];
  r2: number;
  sigma: number;
  n: number;
}

/** Solve A·x = b by Gauss-Jordan elimination with partial pivoting. */
export function solveLinear(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r]![col]!) > Math.abs(M[piv]![col]!)) piv = r;
    }
    if (Math.abs(M[piv]![col]!) < 1e-12) return null;
    if (piv !== col) {
      const tmp = M[col]!;
      M[col] = M[piv]!;
      M[piv] = tmp;
    }
    const diag = M[col]![col]!;
    for (let c = col; c <= n; c++) M[col]![c]! /= diag;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r]![col]!;
      if (f === 0) continue;
      for (let c = col; c <= n; c++) M[r]![c]! -= f * M[col]![c]!;
    }
  }
  return M.map((row, i) => row[n]!);
}

/** Pure OLS with intercept. Rows with non-finite values must be removed first. */
export function olsFit(y: number[], cols: number[][]): OlsResult | null {
  const n = y.length;
  const k = cols.length + 1;
  if (n < k + 6) return null;
  if (cols.some((c) => c.length !== n)) return null;
  if (y.some((v) => !Number.isFinite(v))) return null;
  if (cols.some((c) => c.some((v) => !Number.isFinite(v)))) return null;
  const X = y.map((_, i) => [1, ...cols.map((c) => c[i]!)]);
  const XtX = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const Xty = new Array<number>(k).fill(0);
  for (let i = 0; i < n; i++) {
    for (let a = 0; a < k; a++) {
      Xty[a]! += X[i]![a]! * y[i]!;
      for (let b = 0; b < k; b++) XtX[a]![b]! += X[i]![a]! * X[i]![b]!;
    }
  }
  const coef = solveLinear(XtX, Xty);
  if (!coef || coef.some((c) => !Number.isFinite(c))) return null;
  const fitted = X.map((row) => row.reduce((s, v, j) => s + v * coef[j]!, 0));
  const residuals = y.map((v, i) => v - fitted[i]!);
  const ybar = y.reduce((s, v) => s + v, 0) / n;
  const sst = y.reduce((s, v) => s + (v - ybar) ** 2, 0);
  const sse = residuals.reduce((s, v) => s + v * v, 0);
  const r2 = sst > 0 ? 1 - sse / sst : 0;
  const sigma = Math.sqrt(sse / Math.max(1, n - k));
  return { coef, fitted, residuals, r2, sigma, n };
}

export type SpotMonth = Record<string, { close: number; date: string }>;

/** Pure: stored daily bars → last close per UTC month. */
export function spotMonthlyMap(bars: Array<{ tsUtc: number; close: number }>): SpotMonth {
  const out: SpotMonth = {};
  const sorted = [...bars].sort((a, b) => a.tsUtc - b.tsUtc);
  for (const b of sorted) {
    if (!Number.isFinite(b.close) || b.close <= 0) continue;
    const iso = new Date(b.tsUtc).toISOString();
    if (Number.isNaN(new Date(b.tsUtc).getTime())) continue;
    out[iso.slice(0, 7)] = { close: b.close, date: iso.slice(0, 10) };
  }
  return out;
}

/**
 * Pure: for each month, the last value dated on or before that month's end.
 * Carries the last print forward — some CPI series are quarterly.
 */
export function carryForwardByMonth(
  points: SeriesPt[],
  months: string[]
): Map<string, number | null> {
  const sorted = points
    .filter((p) => Number.isFinite(p.value) && typeof p.date === "string")
    .sort((a, b) => a.date.localeCompare(b.date));
  const out = new Map<string, number | null>();
  let idx = -1;
  for (const m of months) {
    const end = `${m}-31`;
    while (idx + 1 < sorted.length && sorted[idx + 1]!.date.slice(0, 10) <= end) idx++;
    out.set(m, idx >= 0 ? sorted[idx]!.value : null);
  }
  return out;
}

export interface FxModelInputs {
  spotByPair: Record<string, SpotMonth>;
  cpiByCcy: Record<string, SeriesPt[]>;
  y10ByCcy: Record<string, SeriesPt[]>;
  y2ByCcy: Record<string, SeriesPt[]>;
}

export interface FairValueRow {
  pair: string;
  base: string;
  quote: string;
  spot: number | null;
  spotDate: string | null;
  fair: number | null;
  /** (spot / fair − 1) × 100, percent. Positive = spot above fair value. */
  gapPct: number | null;
  /** Latest residual divided by the regression residual standard deviation. */
  z: number | null;
  r2: number | null;
  months: number;
  betaInflation: number | null;
  betaYield: number | null;
  cpiRatio: number | null;
  y10DiffPp: number | null;
  note: string | null;
}

export interface RatesMispricingRow {
  pair: string;
  base: string;
  quote: string;
  spot: number | null;
  spotDate: string | null;
  implied: number | null;
  /** (spot / rates-implied − 1) × 100, percent. */
  gapPct: number | null;
  z: number | null;
  r2: number | null;
  months: number;
  diff2yPp: number | null;
  beta: number | null;
  note: string | null;
}

export interface ValuationReport {
  fairValue: { asof: string; rows: FairValueRow[]; notes: string[] };
  ratesMispricing: { asof: string; rows: RatesMispricingRow[]; notes: string[] };
}

const MIN_BEER_MONTHS = 18;
const MIN_RATES_MONTHS = 12;

function round(v: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

/** Pure: one pair's BEER row. */
export function buildFairValueRow(
  base: string,
  quote: string,
  inputs: FxModelInputs
): FairValueRow {
  const pair = `${base}${quote}`;
  const spotMap = inputs.spotByPair[pair] ?? {};
  const months = Object.keys(spotMap).sort();
  const cpiB = inputs.cpiByCcy[base] ?? [];
  const cpiQ = inputs.cpiByCcy[quote] ?? [];
  const y10B = inputs.y10ByCcy[base] ?? [];
  const y10Q = inputs.y10ByCcy[quote] ?? [];
  const empty: FairValueRow = {
    pair,
    base,
    quote,
    spot: null,
    spotDate: null,
    fair: null,
    gapPct: null,
    z: null,
    r2: null,
    months: 0,
    betaInflation: null,
    betaYield: null,
    cpiRatio: null,
    y10DiffPp: null,
    note: null,
  };
  if (months.length === 0) {
    return { ...empty, note: "no stored daily spot bars for this pair" };
  }
  const lastMonth = months[months.length - 1]!;
  const lastSpot = spotMap[lastMonth]!;

  const missing: string[] = [];
  if (cpiB.length === 0) missing.push(`${base} CPI`);
  if (cpiQ.length === 0) missing.push(`${quote} CPI`);
  if (y10B.length === 0) missing.push(`${base} 10Y`);
  if (y10Q.length === 0) missing.push(`${quote} 10Y`);

  const cb = carryForwardByMonth(cpiB, months);
  const cq = carryForwardByMonth(cpiQ, months);
  const yb = carryForwardByMonth(y10B, months);
  const yq = carryForwardByMonth(y10Q, months);

  const obs: Array<{ spot: number; cpiRatio: number; y10Diff: number }> = [];
  for (const m of months) {
    const s = spotMap[m]!.close;
    const a = cb.get(m);
    const b = cq.get(m);
    const c = yb.get(m);
    const d = yq.get(m);
    if (s == null || a == null || b == null || c == null || d == null) continue;
    if (!(a > 0) || !(b > 0)) continue;
    obs.push({ spot: s, cpiRatio: a / b, y10Diff: c - d });
  }
  const latestMacro = obs.length
    ? {
        cpiRatio: round(obs[obs.length - 1]!.cpiRatio, 4),
        y10DiffPp: round(obs[obs.length - 1]!.y10Diff, 2),
      }
    : { cpiRatio: null, y10DiffPp: null };

  if (missing.length > 0 || obs.length < MIN_BEER_MONTHS) {
    const note =
      missing.length > 0
        ? `missing ${missing.join(", ")}`
        : `needs ${MIN_BEER_MONTHS}+ common months; have ${obs.length} (stored spot history is short)`;
    return {
      ...empty,
      spot: round(lastSpot.close, 5),
      spotDate: lastSpot.date,
      months: obs.length,
      cpiRatio: latestMacro.cpiRatio,
      y10DiffPp: latestMacro.y10DiffPp,
      note,
    };
  }

  const y = obs.map((o) => Math.log(o.spot));
  const x1 = obs.map((o) => Math.log(o.cpiRatio));
  const x2 = obs.map((o) => o.y10Diff);
  const fit = olsFit(y, [x1, x2]);
  if (!fit) {
    return {
      ...empty,
      spot: round(lastSpot.close, 5),
      spotDate: lastSpot.date,
      months: obs.length,
      cpiRatio: latestMacro.cpiRatio,
      y10DiffPp: latestMacro.y10DiffPp,
      note: "regression could not be solved (singular matrix)",
    };
  }
  const lastIdx = fit.n - 1;
  const fair = Math.exp(fit.fitted[lastIdx]!);
  const spotLast = obs[lastIdx]!.spot;
  return {
    pair,
    base,
    quote,
    spot: round(spotLast, 5),
    spotDate: lastSpot.date,
    fair: round(fair, 5),
    gapPct: round((spotLast / fair - 1) * 100, 2),
    z: fit.sigma > 0 ? round(fit.residuals[lastIdx]! / fit.sigma, 2) : null,
    r2: round(fit.r2, 3),
    months: fit.n,
    betaInflation: round(fit.coef[1]!, 2),
    betaYield: round(fit.coef[2]!, 2),
    cpiRatio: latestMacro.cpiRatio,
    y10DiffPp: latestMacro.y10DiffPp,
    note: null,
  };
}

/** Pure: one pair's FX-vs-rates mispricing row. */
export function buildRatesMispricingRow(
  base: string,
  quote: string,
  inputs: FxModelInputs
): RatesMispricingRow {
  const pair = `${base}${quote}`;
  const spotMap = inputs.spotByPair[pair] ?? {};
  const months = Object.keys(spotMap).sort();
  const y2B = inputs.y2ByCcy[base] ?? [];
  const y2Q = inputs.y2ByCcy[quote] ?? [];
  const empty: RatesMispricingRow = {
    pair,
    base,
    quote,
    spot: null,
    spotDate: null,
    implied: null,
    gapPct: null,
    z: null,
    r2: null,
    months: 0,
    diff2yPp: null,
    beta: null,
    note: null,
  };
  if (months.length === 0) {
    return { ...empty, note: "no stored daily spot bars for this pair" };
  }
  const lastMonth = months[months.length - 1]!;
  const lastSpot = spotMap[lastMonth]!;

  const missing: string[] = [];
  if (y2B.length === 0) missing.push(`${base} 2Y`);
  if (y2Q.length === 0) missing.push(`${quote} 2Y`);

  const bMap = carryForwardByMonth(y2B, months);
  const qMap = carryForwardByMonth(y2Q, months);
  const obs: Array<{ spot: number; diff: number }> = [];
  for (const m of months) {
    const s = spotMap[m]!.close;
    const a = bMap.get(m);
    const b = qMap.get(m);
    if (s == null || a == null || b == null) continue;
    obs.push({ spot: s, diff: a - b });
  }
  const latestDiff = obs.length ? round(obs[obs.length - 1]!.diff, 2) : null;

  if (missing.length > 0 || obs.length < MIN_RATES_MONTHS) {
    const note =
      missing.length > 0
        ? `missing ${missing.join(", ")}`
        : `needs ${MIN_RATES_MONTHS}+ common months; have ${obs.length}`;
    return {
      ...empty,
      spot: round(lastSpot.close, 5),
      spotDate: lastSpot.date,
      months: obs.length,
      diff2yPp: latestDiff,
      note,
    };
  }

  const y = obs.map((o) => Math.log(o.spot));
  const x = obs.map((o) => o.diff);
  const fit = olsFit(y, [x]);
  if (!fit) {
    return {
      ...empty,
      spot: round(lastSpot.close, 5),
      spotDate: lastSpot.date,
      months: obs.length,
      diff2yPp: latestDiff,
      note: "regression could not be solved (singular matrix)",
    };
  }
  const lastIdx = fit.n - 1;
  const implied = Math.exp(fit.fitted[lastIdx]!);
  const spotLast = obs[lastIdx]!.spot;
  return {
    pair,
    base,
    quote,
    spot: round(spotLast, 5),
    spotDate: lastSpot.date,
    implied: round(implied, 5),
    gapPct: round((spotLast / implied - 1) * 100, 2),
    z: fit.sigma > 0 ? round(fit.residuals[lastIdx]! / fit.sigma, 2) : null,
    r2: round(fit.r2, 3),
    months: fit.n,
    diff2yPp: latestDiff,
    beta: round(fit.coef[1]!, 3),
    note: null,
  };
}

function toPts(series: unknown): SeriesPt[] {
  if (!Array.isArray(series)) return [];
  return (series as Array<{ date: string; value: number }>)
    .filter((p) => p && typeof p.date === "string" && Number.isFinite(p.value))
    .map((p) => ({ date: p.date, value: p.value }));
}

export const FAIR_VALUE_NOTES = [
  "Fair value (BEER): log spot regressed on ln(CPI_base / CPI_quote) and the 10Y yield differential (base − quote), monthly closes, intercept included.",
  "Gap % = spot vs fitted fair value. z = latest residual / residual standard deviation. This is a statistical equilibrium, not a forecast: with ~2 years of stored daily bars the sample is short, so read R² and the month count.",
  "CPI: OECD national CPI for GBP/JPY/AUD/CAD/NZD/CHF, FRED for USD/EUR. It is carried forward from the last print (quarterly where no monthly series exists).",
  "10Y yields: FRED for USD/GBP/JPY/AUD/CAD/NZD/CHF; EUR uses the ECB AAA euro-area spot curve, 10Y (official daily government spot proxy, not the benchmark 10Y yield).",
];

export const RATES_MISPRICING_NOTES = [
  "FX vs rates mispricing: log spot regressed on the 2Y yield differential (base − quote), monthly closes.",
  "2Y legs: USD FRED DGS2, EUR ECB AAA curve, GBP BoE nominal gilt curve, JPY MOF JGB, CAD BoC benchmark. AUD/NZD/CHF use a 3M interbank proxy (labelled) because no free 2Y series exists.",
  "Gap % = spot vs rates-implied spot; z = latest residual / residual standard deviation; R² shows how much of the move the rate spread explained.",
];

/** Gather stored bars + FRED + G10 2Y legs and build both tables. Never throws. */
export async function getFxValuation(): Promise<ValuationReport> {
  const asof = new Date().toISOString().slice(0, 10);
  const [twoYear, fredByCcy, official] = await Promise.all([
    getAllTwoYearSeries().catch(() => ({}) as Record<string, TwoYearSeries>),
    Promise.all(
      CURRENCIES.map(async (ccy) => {
        const ids = FRED_SERIES[ccy] ?? {};
        const [cpi, y10] = await Promise.all([
          ids.cpi ? fetchFredSeries(ids.cpi).catch(() => []) : Promise.resolve([]),
          ids.yield10y ? fetchFredSeries(ids.yield10y).catch(() => []) : Promise.resolve([]),
        ]);
        return [ccy, { cpi: toPts(cpi), y10: toPts(y10) }] as const;
      })
    ),
    getOfficialFundamentals().catch(() => null),
  ]);
  const cpiByCcy: Record<string, SeriesPt[]> = {};
  const y10ByCcy: Record<string, SeriesPt[]> = {};
  const y2ByCcy: Record<string, SeriesPt[]> = {};
  for (const [ccy, v] of fredByCcy) {
    cpiByCcy[ccy] = v.cpi;
    y10ByCcy[ccy] = v.y10;
  }
  if (official) {
    for (const ccy of CURRENCIES) {
      const offCpi = official.byCcy[ccy]?.cpi?.points;
      if (offCpi && offCpi.length) {
        cpiByCcy[ccy] = offCpi.map((p) => ({ date: p.date, value: p.value }));
      }
    }
    const eur10y = official.byCcy.EUR?.yield10y?.points;
    if (eur10y && eur10y.length) {
      y10ByCcy.EUR = eur10y.map((p) => ({ date: p.date, value: p.value }));
    }
  }
  for (const ccy of CURRENCIES) {
    y2ByCcy[ccy] = toPts(twoYear[ccy]?.points ?? []);
  }
  const spotByPair: Record<string, SpotMonth> = {};
  const from = new Date(Date.now() - 900 * 24 * 60 * 60 * 1000);
  await Promise.all(
    FX_PAIRS.map(async (p) => {
      const bars = await getPriceBars(p.symbol, "1d", from, new Date(), 3000).catch(() => []);
      spotByPair[p.pair] = spotMonthlyMap(bars);
    })
  );
  const inputs: FxModelInputs = { spotByPair, cpiByCcy, y10ByCcy, y2ByCcy };
  return {
    fairValue: {
      asof,
      rows: FX_PAIRS.map((p) => buildFairValueRow(p.base, p.quote, inputs)),
      notes: FAIR_VALUE_NOTES,
    },
    ratesMispricing: {
      asof,
      rows: FX_PAIRS.map((p) => buildRatesMispricingRow(p.base, p.quote, inputs)),
      notes: RATES_MISPRICING_NOTES,
    },
  };
}
