// ─── USD factor: how much of each pair's move is one dollar bet ──────────────
//
// One common dollar factor is measured from the stored daily bars of the seven
// majors: for BASE/USD a +1% pair move is a +1% USD move, for USD/QUOTE it is
// −1%. The factor is the average of those legs per day. Then each pair's daily
// returns are regressed on the factor.
//
//   beta — pair % move for a +1% dollar move (sign says the direction)
//   r2   — share of the pair's daily variance that the one dollar factor
//          explains. The rest is the other currency's own news.
//   n    — days in the regression window
//
// A stacked bet is the same measurement on a basket of the trader's core
// pairs: average their returns, then regress that basket on the factor. When
// the stacked r2 is high, several "different" trades are one dollar position.
//
// Free data only (stored QmPriceBar daily closes). Too few days -> nulls,
// never invented.

import { getPriceBars, type Bar } from "./price-bars";
import { FX_PAIRS } from "./fx-universe";

/** Days needed before a regression is reported. */
export const MIN_REGRESSION_N = 20;

/** One leg per day above this size is treated as a data error, not a move. */
const MAX_DAILY_MOVE_PCT = 25;

/** Pure: daily % closes per UTC date. */
export function dailyReturnsPct(bars: Bar[]): Map<string, number> {
  const sorted = [...bars].sort((a, b) => a.tsUtc - b.tsUtc);
  const out = new Map<string, number>();
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1]!;
    const cur = sorted[i]!;
    if (!(prev.close > 0) || !Number.isFinite(cur.close)) continue;
    const pct = (cur.close / prev.close - 1) * 100;
    if (!Number.isFinite(pct) || Math.abs(pct) > MAX_DAILY_MOVE_PCT) continue;
    out.set(new Date(cur.tsUtc).toISOString().slice(0, 10), pct);
  }
  return out;
}

/** Pure: the USD leg of a pair move. Null when USD is not in the pair. */
export function usdLegReturn(base: string, quote: string, pct: number): number | null {
  if (!Number.isFinite(pct)) return null;
  if (quote.toUpperCase() === "USD") return pct;
  if (base.toUpperCase() === "USD") return -pct;
  return null;
}

export interface PairSeries {
  pair: string;
  base: string;
  quote: string;
  /** Daily % returns keyed by UTC date. */
  returns: Map<string, number>;
}

function round(v: number, digits = 3): number {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

/** Pure: average dollar-leg return per date, from the USD pairs only. */
export function buildUsdFactorSeries(series: PairSeries[]): Map<string, number> {
  const acc = new Map<string, { sum: number; n: number }>();
  for (const s of series) {
    for (const [date, pct] of s.returns) {
      const leg = usdLegReturn(s.base, s.quote, pct);
      if (leg == null) continue;
      const cur = acc.get(date) ?? { sum: 0, n: 0 };
      cur.sum += leg;
      cur.n += 1;
      acc.set(date, cur);
    }
  }
  const out = new Map<string, number>();
  for (const [date, v] of acc) {
    if (v.n > 0) out.set(date, v.sum / v.n);
  }
  return out;
}

export interface UsdRegression {
  /** Pair % move for a +1% dollar move. */
  beta: number;
  alpha: number;
  /** Share of variance explained by the dollar factor (0..1). */
  r2: number;
  n: number;
}

/** Pure OLS: y = alpha + beta·x, with r2. Too few days -> null. */
export function regressOnUsd(
  usdRets: number[],
  pairRets: number[]
): UsdRegression | null {
  const n = Math.min(usdRets.length, pairRets.length);
  if (n < MIN_REGRESSION_N) return null;
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < n; i++) {
    sx += usdRets[i]!;
    sy += pairRets[i]!;
  }
  const mx = sx / n;
  const my = sy / n;
  let cov = 0;
  let varx = 0;
  let vary = 0;
  for (let i = 0; i < n; i++) {
    const dx = usdRets[i]! - mx;
    const dy = pairRets[i]! - my;
    cov += dx * dy;
    varx += dx * dx;
    vary += dy * dy;
  }
  if (!(varx > 1e-12)) return null;
  const beta = cov / varx;
  const alpha = my - beta * mx;
  const r2 = vary > 1e-12 ? (cov * cov) / (varx * vary) : 0;
  if (!Number.isFinite(beta) || !Number.isFinite(alpha) || !Number.isFinite(r2)) return null;
  return {
    beta: round(beta),
    alpha: round(alpha, 4),
    r2: round(Math.max(0, Math.min(1, r2))),
    n,
  };
}

export interface UsdFactorRow {
  pair: string;
  base: string;
  quote: string;
  beta: number | null;
  r2: number | null;
  /** r2 as a percent — the share of the pair's move that is one dollar bet. */
  usdSharePct: number | null;
  /** All of the pair's daily volatility, annualised (%). */
  pairVolPct: number | null;
  /** Volatility left after the dollar factor (annualised, %). */
  ownVolPct: number | null;
  /** True when USD is neither leg of the pair. */
  crossWithoutUsd: boolean;
  n: number;
}

export interface UsdStackedRow {
  pairs: string[];
  beta: number | null;
  r2: number | null;
  usdSharePct: number | null;
  n: number;
}

export interface UsdFactorReport {
  asof: string;
  windowDays: number;
  /** Last measured 1-day move of the dollar factor (%). */
  usdMove1dPct: number | null;
  rows: UsdFactorRow[];
  stacked: UsdStackedRow | null;
  sources: string[];
}

function annVolPct(rets: number[]): number | null {
  if (rets.length < MIN_REGRESSION_N) return null;
  const m = rets.reduce((s, x) => s + x, 0) / rets.length;
  const sd = Math.sqrt(rets.reduce((s, x) => s + (x - m) ** 2, 0) / (rets.length - 1));
  return round(sd * Math.sqrt(252), 2);
}

/** Pure builder: align each pair with the factor, regress, rank by dollar share. */
export function buildUsdFactor(opts: {
  series: PairSeries[];
  windowDays?: number;
  /** Basket used for the stacked measurement. */
  stackedPairs?: string[];
}): UsdFactorReport {
  const windowDays = opts.windowDays ?? 60;
  const factor = buildUsdFactorSeries(opts.series);
  const dates = [...factor.keys()].sort().slice(-windowDays);
  const inWindow = new Set(dates);
  const latestDate = dates[dates.length - 1] ?? null;

  const rows: UsdFactorRow[] = [];
  for (const s of opts.series) {
    const xs: number[] = [];
    const ys: number[] = [];
    for (const d of dates) {
      const y = s.returns.get(d);
      const x = factor.get(d);
      if (y == null || x == null) continue;
      xs.push(x);
      ys.push(y);
    }
    const reg = regressOnUsd(xs, ys);
    const vol = annVolPct(ys);
    rows.push({
      pair: s.pair,
      base: s.base,
      quote: s.quote,
      beta: reg?.beta ?? null,
      r2: reg?.r2 ?? null,
      usdSharePct: reg ? Math.round(reg.r2 * 1000) / 10 : null,
      pairVolPct: vol,
      ownVolPct: vol != null && reg ? round(vol * Math.sqrt(1 - reg.r2), 2) : null,
      crossWithoutUsd: s.base !== "USD" && s.quote !== "USD",
      n: reg?.n ?? 0,
    });
  }
  rows.sort((a, b) => (b.r2 ?? -1) - (a.r2 ?? -1));

  let stacked: UsdStackedRow | null = null;
  const basketCodes = (opts.stackedPairs ?? []).map((p) => p.toUpperCase());
  const basket = opts.series.filter((s) => basketCodes.includes(s.pair));
  if (basket.length >= 2) {
    const xs: number[] = [];
    const ys: number[] = [];
    for (const d of dates) {
      const legRets: number[] = [];
      for (const s of basket) {
        const r = s.returns.get(d);
        if (r != null) legRets.push(r);
      }
      const x = factor.get(d);
      if (x == null || legRets.length === 0) continue;
      xs.push(x);
      ys.push(legRets.reduce((a, b) => a + b, 0) / legRets.length);
    }
    const reg = regressOnUsd(xs, ys);
    stacked = {
      pairs: basket.map((s) => s.pair),
      beta: reg?.beta ?? null,
      r2: reg?.r2 ?? null,
      usdSharePct: reg ? Math.round(reg.r2 * 1000) / 10 : null,
      n: reg?.n ?? 0,
    };
  }

  return {
    asof: latestDate ?? new Date().toISOString().slice(0, 10),
    windowDays,
    usdMove1dPct: latestDate ? round(factor.get(latestDate)!, 3) : null,
    rows,
    stacked,
    sources: ["stored QmPriceBar daily closes (Yahoo), 28 G8 crosses"],
  };
}

/**
 * Gather the 28 crosses from stored daily bars, then build the report.
 * Never throws; a pair without bars simply has no row numbers.
 */
export async function getUsdFactorReport(opts?: {
  windowDays?: number;
  stackedPairs?: string[];
}): Promise<UsdFactorReport> {
  const windowDays = opts?.windowDays ?? 60;
  const now = new Date();
  const from = new Date(now.getTime() - (windowDays + 30) * 86400000);
  const series: PairSeries[] = [];
  for (const p of FX_PAIRS) {
    const bars = await getPriceBars(p.symbol, "1d", from, now, windowDays + 30).catch(() => []);
    series.push({ pair: p.pair, base: p.base, quote: p.quote, returns: dailyReturnsPct(bars) });
  }
  return buildUsdFactor({
    series,
    windowDays,
    stackedPairs: opts?.stackedPairs ?? ["EURUSD", "GBPUSD", "AUDCHF"],
  });
}
