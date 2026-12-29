// ─── Genius-analyst prototype: walk-forward ridge premia model ───────────────
//
// For fun, and labelled experimental everywhere. Inspired by Bianchi-Büchner-
// Tamoni (SSRN 3232721): macro/financial features predicting bond premia with
// ML. Our honest miniature: ridge regression (expanding-window, walk-forward)
// of next month's 10Y yield change (bp) on six free FRED features — ACM term
// premium level + 3m change, 3m2y gap, CPI YoY + 3m pace, oil 3m change.
// It reports out-of-sample R² against a zero-change baseline (no cherry-
// picking) and the current forecast decomposed into feature contributions.
// This is an educational prototype, NOT a trading signal: yields are close
// to unforecastable and the OOS score below is the judge.

import { fetchFredSeries } from "./fred";

export const GENIUS_FEATURES = [
  "termPremium10y",
  "termPremiumChg3mPp",
  "gap3m2yBp",
  "cpiYoyPct",
  "cpiPace3mPct",
  "oil3mPct",
] as const;
export type GeniusFeature = (typeof GENIUS_FEATURES)[number];

export interface MonthlyRow {
  month: string;
  x: number[];
  yNextChgBp: number;
}

type Pt = { date: string; value: number };

function monthlyLast(series: Pt[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const p of series) {
    if (!Number.isFinite(p.value)) continue;
    m.set(p.date.slice(0, 7), p.value);
  }
  return m;
}

/**
 * Pure dataset builder: align monthly series, compute features at month t and
 * target = next month's 10Y yield change (bp). CPI pace/YoY need 13 months of
 * index history, handled by position in the aligned CPI array.
 */
export function buildMonthlyRows(input: {
  tp10: Pt[];
  y10: Pt[];
  gap: Pt[]; // precomputed monthly 3m2y gap in bp as {date,value}
  cpi: Pt[];
  oil: Pt[];
}): MonthlyRow[] {
  const tp = monthlyLast(input.tp10);
  const y = monthlyLast(input.y10);
  const gap = monthlyLast(input.gap);
  const oilM = monthlyLast(input.oil);
  const cpiM = monthlyLast(input.cpi);
  const months = [...tp.keys()].filter((m) => y.has(m) && gap.has(m) && oilM.has(m) && cpiM.has(m)).sort();
  const cpiVals = months.map((m) => cpiM.get(m)!);
  const rows: MonthlyRow[] = [];
  for (let i = 13; i < months.length - 1; i++) {
    const m = months[i];
    const next = months[i + 1];
    if (next !== nextMonth(m)) continue;
    const tpChg3 = tp.get(m)! - tp.get(months[i - 3])!;
    const cpiNow = cpiVals[i];
    const yoy = (cpiNow / cpiVals[i - 12] - 1) * 100;
    const pace = (Math.pow(cpiNow / cpiVals[i - 3], 4) - 1) * 100;
    const oil3 = (oilM.get(m)! / oilM.get(months[i - 3])! - 1) * 100;
    rows.push({
      month: m,
      x: [tp.get(m)!, tpChg3, gap.get(m)!, yoy, pace, oil3],
      yNextChgBp: Math.round((y.get(next)! - y.get(m)!) * 10000) / 100,
    });
  }
  return rows;
}

function nextMonth(m: string): string {
  const [yy, mm] = m.split("-").map(Number);
  const d = new Date(Date.UTC(yy, mm, 1)); // mm is 1-based; Date month is 0-based -> next month
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Ridge fit with unpenalised intercept (features must already be centred by caller if desired). */
export function ridgeFit(X: number[][], y: number[], lambda = 10): number[] {
  const d = X[0]?.length ?? 0;
  const A: number[][] = Array.from({ length: d + 1 }, () => new Array(d + 1).fill(0));
  const b: number[] = new Array(d + 1).fill(0);
  for (let r = 0; r < X.length; r++) {
    const xa = [1, ...X[r]];
    for (let i = 0; i <= d; i++) {
      b[i] += xa[i] * y[r];
      for (let j = 0; j <= d; j++) A[i][j] += xa[i] * xa[j];
    }
  }
  for (let i = 1; i <= d; i++) A[i][i] += lambda;
  // Gaussian elimination with partial pivoting.
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col <= d; col++) {
    let piv = col;
    for (let r = col + 1; r <= d; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    if (Math.abs(M[piv][col]) < 1e-12) continue;
    [M[col], M[piv]] = [M[piv], M[col]];
    for (let r = 0; r <= d; r++) {
      if (r === col) continue;
      const f = M[r][col] / M[col][col];
      for (let cc = col; cc <= d + 1; cc++) M[r][cc] -= f * M[col][cc];
    }
  }
  return M.map((row, i) => Math.abs(row[i]) < 1e-12 ? 0 : row[d + 1] / row[i]);
}

export function ridgePredict(beta: number[], x: number[]): number {
  return beta.reduce((s, b, i) => s + b * (i === 0 ? 1 : x[i - 1]), 0);
}

export interface WalkForwardResult {
  oosR2vsZero: number | null;
  oosN: number;
}

/** Expanding-window walk-forward; R² against predicting zero change. */
export function walkForward(rows: MonthlyRow[], minTrain = 60, lambda = 10): WalkForwardResult {
  if (rows.length <= minTrain) return { oosR2vsZero: null, oosN: 0 };
  let sse = 0;
  let sst = 0;
  let n = 0;
  for (let t = minTrain; t < rows.length; t++) {
    const train = rows.slice(0, t);
    const beta = ridgeFit(train.map((r) => r.x), train.map((r) => r.yNextChgBp), lambda);
    const pred = ridgePredict(beta, rows[t].x);
    sse += (rows[t].yNextChgBp - pred) ** 2;
    sst += rows[t].yNextChgBp ** 2;
    n++;
  }
  return { oosR2vsZero: sst > 0 ? Math.round((1 - sse / sst) * 1000) / 1000 : null, oosN: n };
}

export interface GeniusModelRead {
  label: string;
  asofMonth: string | null;
  predictedNextMonthChgBp: number | null;
  contributions: Array<{ feature: GeniusFeature; value: number; contributionBp: number }>;
  oosR2vsZero: number | null;
  oosN: number;
  trainN: number;
  /** Frozen ridge coefficients [intercept, ...features]; empty when uncomputed. */
  coefficients: number[];
}

export const HOLDOUT_SPLIT_MONTH = "2022-12";

export interface HoldoutResult {
  splitMonth: string;
  nTrain: number;
  nTest: number;
  r2VsZero: number | null;
  maeBp: number | null;
  maeZeroBp: number | null;
  directionHitPct: number | null;
  directionN: number;
  coefficients: number[];
}

/**
 * Pure fixed-split evaluation: fit ridge ONLY on rows with month ≤ split,
 * score rows after it. No test month touches the fit — a true holdout.
 * R² is against predicting zero change; direction hit excludes zero actuals.
 */
export function trainTestSplit(rows: MonthlyRow[], splitMonth = HOLDOUT_SPLIT_MONTH, lambda = 10): HoldoutResult {
  const train = rows.filter((r) => r.month <= splitMonth);
  const test = rows.filter((r) => r.month > splitMonth);
  if (train.length === 0 || test.length === 0) {
    return { splitMonth, nTrain: train.length, nTest: test.length, r2VsZero: null, maeBp: null, maeZeroBp: null, directionHitPct: null, directionN: 0, coefficients: [] };
  }
  const beta = ridgeFit(train.map((r) => r.x), train.map((r) => r.yNextChgBp), lambda);
  let sse = 0, sst = 0, mae = 0, mae0 = 0, hits = 0, dirN = 0;
  for (const r of test) {
    const pred = ridgePredict(beta, r.x);
    sse += (r.yNextChgBp - pred) ** 2;
    sst += r.yNextChgBp ** 2;
    mae += Math.abs(r.yNextChgBp - pred);
    mae0 += Math.abs(r.yNextChgBp);
    if (r.yNextChgBp !== 0) {
      dirN++;
      if (Math.sign(pred) === Math.sign(r.yNextChgBp)) hits++;
    }
  }
  const r3 = (x: number) => Math.round(x * 1000) / 1000;
  return {
    splitMonth,
    nTrain: train.length,
    nTest: test.length,
    r2VsZero: sst > 0 ? r3(1 - sse / sst) : null,
    maeBp: Math.round((mae / test.length) * 100) / 100,
    maeZeroBp: Math.round((mae0 / test.length) * 100) / 100,
    directionHitPct: dirN > 0 ? Math.round((hits / dirN) * 1000) / 10 : null,
    directionN: dirN,
    coefficients: beta,
  };
}

async function fetchMonthlyRows(): Promise<MonthlyRow[]> {
  const [tp, y10, dgs2, dgs3mo, cpi, oil] = await Promise.all([
    fetchFredSeries("THREEFYTP10").catch(() => []),
    fetchFredSeries("DGS10").catch(() => []),
    fetchFredSeries("DGS2").catch(() => []),
    fetchFredSeries("DGS3MO").catch(() => []),
    fetchFredSeries("CPIAUCSL").catch(() => []),
    fetchFredSeries("DCOILWTICO").catch(() => []),
  ]);
  const gapByMonth = monthlyLast(dgs2);
  const shortByMonth = monthlyLast(dgs3mo);
  const gapSeries: Pt[] = [...gapByMonth.entries()]
    .filter(([m]) => shortByMonth.has(m))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([m, v]) => ({ date: `${m}-15`, value: Math.round((v - shortByMonth.get(m)!) * 10000) / 100 }));
  return buildMonthlyRows({ tp10: tp as Pt[], y10: y10 as Pt[], gap: gapSeries, cpi: cpi as Pt[], oil: oil as Pt[] });
}

/** Fixed-split holdout on live FRED history (train ≤2022-12, test 2023+). */
export async function getGeniusHoldout(): Promise<HoldoutResult> {
  const rows = await fetchMonthlyRows();
  return trainTestSplit(rows);
}

export async function getGeniusModel(): Promise<GeniusModelRead> {
  const rows = await fetchMonthlyRows();
  const wf = walkForward(rows);
  const empty: GeniusModelRead = {
    label: "EXPERIMENTAL prototype — not a trading signal",
    asofMonth: null,
    predictedNextMonthChgBp: null,
    contributions: [],
    oosR2vsZero: wf.oosR2vsZero,
    oosN: wf.oosN,
    trainN: rows.length,
    coefficients: [],
  };
  if (rows.length < 24) return empty;
  const beta = ridgeFit(rows.map((r) => r.x), rows.map((r) => r.yNextChgBp), 10);
  const last = rows[rows.length - 1];
  const contribs = GENIUS_FEATURES.map((f, i) => ({
    feature: f,
    value: Math.round(last.x[i] * 100) / 100,
    contributionBp: Math.round(beta[i + 1] * last.x[i] * 100) / 100,
  })).sort((a, b) => Math.abs(b.contributionBp) - Math.abs(a.contributionBp));
  return {
    ...empty,
    asofMonth: last.month,
    predictedNextMonthChgBp: Math.round(ridgePredict(beta, last.x) * 100) / 100,
    contributions: contribs,
    coefficients: beta,
  };
}
