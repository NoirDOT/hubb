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
import { db } from "@/lib/db";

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

// ─── Scaling, tuning and shrinkage ──────────────────────────────────────────
//
// The six features live on very different scales (term premium ~2, 3m2y gap
// ~150bp, CPI ~3%). A single ridge penalty on raw units therefore hits some
// features hard and others not at all. We centre and scale by the TRAIN
// window only, so no test month touches the numbers.

export interface FeatureScaler {
  mean: number[];
  sd: number[];
}

export function fitScaler(X: number[][]): FeatureScaler {
  const d = X[0]?.length ?? 0;
  const mean = new Array(d).fill(0);
  const sd = new Array(d).fill(0);
  for (const r of X) for (let j = 0; j < d; j++) mean[j] += r[j] / X.length;
  for (const r of X) for (let j = 0; j < d; j++) sd[j] += (r[j] - mean[j]) ** 2 / X.length;
  return { mean, sd: sd.map((v) => Math.sqrt(v) || 1) };
}

export function applyScaler(x: number[], s: FeatureScaler): number[] {
  return x.map((v, j) => (v - s.mean[j]) / s.sd[j]);
}

/** Turn a scaled fit back into raw-unit coefficients, so callers keep raw x. */
export function unscaleBeta(beta: number[], s: FeatureScaler): number[] {
  const out = [beta[0] - beta.slice(1).reduce((acc, b, j) => acc + (b * s.mean[j]) / s.sd[j], 0)];
  for (let j = 0; j < s.mean.length; j++) out.push((beta[j + 1] ?? 0) / s.sd[j]);
  return out.map((v) => Math.round(v * 1e8) / 1e8);
}

/** Fit ridge on scaled features and return raw-unit coefficients. */
export function fitRidgeScaled(rows: MonthlyRow[], lambda: number): { beta: number[]; scaler: FeatureScaler } {
  const scaler = fitScaler(rows.map((r) => r.x));
  const Xs = rows.map((r) => applyScaler(r.x, scaler));
  const beta = unscaleBeta(ridgeFit(Xs, rows.map((r) => r.yNextChgBp), lambda), scaler);
  return { beta, scaler };
}

/** Penalties and shrink factors tried when the caller does not fix them. */
export const RIDGE_LAMBDA_GRID = [1, 10, 100, 1000] as const;
export const PREDICTION_SHRINK_GRID = [1, 0.5, 0.25] as const;
/** Months of train data needed before tuning is allowed. */
export const TUNE_MIN_TRAIN = 120;

export interface TunedFit {
  beta: number[];
  scaler: FeatureScaler;
  lambda: number;
  shrink: number;
  /** Expanding-window CV R² inside the train window only; null when too short. */
  cvR2: number | null;
}

/**
 * Pick lambda and shrink on the TRAIN months only, with an expanding-window
 * cross-validation. The test window never takes part, so the choice cannot
 * leak into the score. Short histories keep the defaults.
 */
export function tuneOnTrain(
  train: MonthlyRow[],
  opts?: { lambda?: number; shrink?: number; minTrain?: number }
): TunedFit {
  const minTrain = opts?.minTrain ?? TUNE_MIN_TRAIN;
  const fixedLambda = opts?.lambda;
  const fixedShrink = opts?.shrink;
  const fallback = (): TunedFit => {
    const lambda = fixedLambda ?? 100;
    // A caller that pins lambda gets an unshrunk fit, as it asked for.
    const shrink = fixedShrink ?? (fixedLambda != null ? 1 : 0.5);
    return { ...fitRidgeScaled(train, lambda), lambda, shrink, cvR2: null };
  };
  // A caller who fixes lambda also fixes shrink: no tuning, no grid search.
  if (fixedLambda != null) return fallback();
  if (train.length < minTrain) return fallback();
  let best: { lambda: number; shrink: number; r2: number } | null = null;
  for (const lambda of RIDGE_LAMBDA_GRID) {
    for (const shrink of fixedShrink != null ? [fixedShrink] : PREDICTION_SHRINK_GRID) {
      let sse = 0;
      let sst = 0;
      for (let t = minTrain; t < train.length; t++) {
        const tr = train.slice(0, t);
        const { beta } = fitRidgeScaled(tr, lambda);
        const p = ridgePredict(beta, train[t].x) * shrink;
        sse += (train[t].yNextChgBp - p) ** 2;
        sst += train[t].yNextChgBp ** 2;
      }
      const r2 = sst > 0 ? 1 - sse / sst : -Infinity;
      if (!best || r2 > best.r2) best = { lambda, shrink, r2 };
    }
  }
  if (!best) return fallback();
  return {
    ...fitRidgeScaled(train, best.lambda),
    lambda: best.lambda,
    shrink: best.shrink,
    cvR2: Math.round(best.r2 * 1000) / 1000,
  };
}

export interface WalkForwardResult {
  oosR2vsZero: number | null;
  oosN: number;
}

/** Expanding-window walk-forward; R² against predicting zero change. */
export function walkForward(rows: MonthlyRow[], minTrain = 60, lambda = 100): WalkForwardResult {
  if (rows.length <= minTrain) return { oosR2vsZero: null, oosN: 0 };
  let sse = 0;
  let sst = 0;
  let n = 0;
  for (let t = minTrain; t < rows.length; t++) {
    const train = rows.slice(0, t);
    // Scale on each train window only, so the OOS read stays honest.
    const { beta } = fitRidgeScaled(train, lambda);
    const pred = ridgePredict(beta, rows[t].x);
    sse += (rows[t].yNextChgBp - pred) ** 2;
    sst += rows[t].yNextChgBp ** 2;
    n++;
  }
  return { oosR2vsZero: sst > 0 ? Math.round((1 - sse / sst) * 1000) / 1000 : null, oosN: n };
}

/** Last training month of the fixed split. Test months start the month after. */
export const HOLDOUT_TRAIN_END = "2022-12";

export interface HoldoutResult {
  trainEnd: string;
  testStart: string | null;
  testEnd: string | null;
  trainN: number;
  testN: number;
  /** R² against predicting zero change, on the test months only. */
  oosR2vsZero: number | null;
  maeModelBp: number | null;
  maeZeroBp: number | null;
  /** Share of test months where the predicted sign was right (%). */
  signHitPct: number | null;
  signN: number;
  /** Ridge penalty and shrink factor, both chosen on train months only. */
  lambda: number;
  shrink: number;
  cvR2Train: number | null;
}

/**
 * One fixed split, no walk-forward: weights come from months up to `trainEnd`
 * only, and every month after that is a test month. Nothing from the test
 * window touches the fit, so the score is a true out-of-sample read.
 */
export function trainTestSplit(
  rows: MonthlyRow[],
  opts?: { trainEnd?: string; lambda?: number; shrink?: number; minTrain?: number; tuneMinTrain?: number }
): HoldoutResult {
  const trainEnd = opts?.trainEnd ?? HOLDOUT_TRAIN_END;
  // An explicit lambda turns tuning off (the checks use this).
  const tuning = opts?.lambda == null ? { lambda: undefined, shrink: opts?.shrink } : null;
  const lambda = opts?.lambda ?? 100;
  const shrink = opts?.shrink ?? 0.5;
  const minTrain = opts?.minTrain ?? 24;
  const train = rows.filter((r) => r.month <= trainEnd);
  const test = rows.filter((r) => r.month > trainEnd);
  const base: HoldoutResult = {
    trainEnd,
    testStart: test[0]?.month ?? null,
    testEnd: test[test.length - 1]?.month ?? null,
    trainN: train.length,
    testN: test.length,
    oosR2vsZero: null,
    maeModelBp: null,
    maeZeroBp: null,
    signHitPct: null,
    signN: 0,
    lambda,
    shrink,
    cvR2Train: null,
  };
  if (train.length < minTrain || test.length === 0) return base;
  const tuned = tuning
    ? tuneOnTrain(train, { lambda: tuning.lambda, shrink: tuning.shrink, minTrain: opts?.tuneMinTrain })
    : { beta: fitRidgeScaled(train, lambda).beta, lambda, shrink: opts?.shrink ?? 1, cvR2: null };
  const beta = tuned.beta;
  let sse = 0;
  let sst = 0;
  let aeModel = 0;
  let aeZero = 0;
  let hits = 0;
  let signN = 0;
  for (const r of test) {
    const pred = ridgePredict(beta, r.x) * tuned.shrink;
    const err = r.yNextChgBp - pred;
    sse += err * err;
    sst += r.yNextChgBp * r.yNextChgBp;
    aeModel += Math.abs(err);
    aeZero += Math.abs(r.yNextChgBp);
    if (r.yNextChgBp !== 0) {
      signN += 1;
      if (Math.sign(pred) === Math.sign(r.yNextChgBp)) hits += 1;
    }
  }
  const r2 = sst > 0 ? 1 - sse / sst : null;
  return {
    ...base,
    lambda: tuned.lambda,
    shrink: tuned.shrink,
    cvR2Train: tuned.cvR2,
    oosR2vsZero: r2 != null ? Math.round(r2 * 1000) / 1000 : null,
    maeModelBp: Math.round((aeModel / test.length) * 100) / 100,
    maeZeroBp: Math.round((aeZero / test.length) * 100) / 100,
    signHitPct: signN > 0 ? Math.round((hits / signN) * 1000) / 10 : null,
    signN,
  };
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

/** Pure: parse stored coefficients JSON back into a validated number array. */
export function parseGeniusCoefficients(json: string): number[] | null {
  try {
    const v = JSON.parse(json);
    if (!Array.isArray(v) || v.length === 0 || !v.every((x) => typeof x === "number" && Number.isFinite(x))) return null;
    return v as number[];
  } catch {
    return null;
  }
}

/** Persist one trained snapshot (keyed by feature month). Never throws. */
export async function saveGeniusSnapshot(read: GeniusModelRead): Promise<boolean> {
  if (!read.asofMonth || read.predictedNextMonthChgBp == null || read.coefficients.length === 0) return false;
  try {
    await db.qmGeniusModelSnapshot.upsert({
      where: { asofMonth: read.asofMonth },
      create: {
        asofMonth: read.asofMonth,
        coefficients: JSON.stringify(read.coefficients),
        contributions: JSON.stringify(read.contributions),
        predictionBp: read.predictedNextMonthChgBp,
        oosR2: read.oosR2vsZero,
        oosN: read.oosN,
        trainN: read.trainN,
      },
      update: {
        coefficients: JSON.stringify(read.coefficients),
        contributions: JSON.stringify(read.contributions),
        predictionBp: read.predictedNextMonthChgBp,
        oosR2: read.oosR2vsZero,
        oosN: read.oosN,
        trainN: read.trainN,
      },
    });
    return true;
  } catch (e: unknown) {
    console.warn(`  [GENIUS] snapshot save failed: ${e instanceof Error ? e.message : String(e)}`);
    return false;
  }
}

/** Latest frozen snapshot, or null when nothing has been trained/stored yet. */
export async function getLatestGeniusSnapshot(): Promise<(GeniusModelRead & { trainedAt: string }) | null> {
  try {
    const row = await db.qmGeniusModelSnapshot.findFirst({ orderBy: { asofMonth: "desc" } });
    if (!row) return null;
    const coefficients = parseGeniusCoefficients(row.coefficients);
    if (!coefficients) return null;
    let contributions: GeniusModelRead["contributions"] = [];
    try {
      const parsed = JSON.parse(row.contributions);
      if (Array.isArray(parsed)) contributions = parsed;
    } catch { /* keep [] */ }
    return {
      label: "EXPERIMENTAL prototype — frozen trained weights, not a trading signal",
      asofMonth: row.asofMonth,
      predictedNextMonthChgBp: row.predictionBp,
      contributions,
      oosR2vsZero: row.oosR2,
      oosN: row.oosN,
      trainN: row.trainN,
      coefficients,
      trainedAt: row.createdAt.toISOString(),
    };
  } catch {
    return null;
  }
}

/** Fetch the free FRED inputs and build the monthly rows once. */
export const GENIUS_OBSERVATION_START = "1990-01-01";

async function loadGeniusRows(): Promise<MonthlyRow[]> {
  // Long history: the train window needs many rate cycles, not just 2019-on.
  const opts = { observationStart: GENIUS_OBSERVATION_START };
  const [tp, y10, dgs2, dgs3mo, cpi, oil] = await Promise.all([
    fetchFredSeries("THREEFYTP10", opts).catch(() => []),
    fetchFredSeries("DGS10", opts).catch(() => []),
    fetchFredSeries("DGS2", opts).catch(() => []),
    fetchFredSeries("DGS3MO", opts).catch(() => []),
    fetchFredSeries("CPIAUCSL", opts).catch(() => []),
    fetchFredSeries("DCOILWTICO", opts).catch(() => []),
  ]);
  const gapByMonth = monthlyLast(dgs2);
  const shortByMonth = monthlyLast(dgs3mo);
  const gapSeries: Pt[] = [...gapByMonth.entries()]
    .filter(([m]) => shortByMonth.has(m))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([m, v]) => ({ date: `${m}-15`, value: Math.round((v - shortByMonth.get(m)!) * 10000) / 100 }));
  return buildMonthlyRows({
    tp10: tp as Pt[],
    y10: y10 as Pt[],
    gap: gapSeries,
    cpi: cpi as Pt[],
    oil: oil as Pt[],
  });
}

/** Fixed-split score: train to 2022-12, test every month after. */
export async function getGeniusHoldout(): Promise<HoldoutResult> {
  return trainTestSplit(await loadGeniusRows());
}

export async function getGeniusModel(): Promise<GeniusModelRead> {
  const rows = await loadGeniusRows();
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
  // Same tuning as the score, so the live forecast uses picked weights only.
  const tuned = tuneOnTrain(rows);
  const beta = tuned.beta;
  const last = rows[rows.length - 1];
  const contribs = GENIUS_FEATURES.map((f, i) => ({
    feature: f,
    value: Math.round(last.x[i] * 100) / 100,
    contributionBp: Math.round(beta[i + 1] * last.x[i] * tuned.shrink * 100) / 100,
  })).sort((a, b) => Math.abs(b.contributionBp) - Math.abs(a.contributionBp));
  return {
    ...empty,
    asofMonth: last.month,
    predictedNextMonthChgBp: Math.round(ridgePredict(beta, last.x) * tuned.shrink * 100) / 100,
    contributions: contribs,
    coefficients: beta,
  };
}
