// ─── Small macro model: next-week direction of EURUSD ───────────────────────
//
// One script: build the data table from free sources, train two small models,
// and score them with a walk-forward test against simple baselines.
//
// Task: predict the sign of the next 5-day move of EURUSD (USD per EUR).
// Inputs, all free and fetched without an API key:
//   - EURUSD, VIX, dollar index and gold: Yahoo Finance chart JSON
//   - US 2Y and 10Y yields: US Treasury daily yield curve CSV
//   - EUR net positioning: local data/cot-data.csv (CFTC)
//
// Models:
//   1. Logistic regression (L2 regularised)
//   2. Gradient boosted decision trees (from scratch, depth 2)
//
// Test rule:
//   - Weekly rows. A row's features use data known at that week's close.
//   - The target is the next week's close direction (no future data in training).
//   - Expanding-window walk-forward: train on all past rows, test the next
//     13 weeks, then move the window forward and retrain.
//   - Compare against "always long" and "majority of last year" baselines.
//
// Run: bun scripts/macro-model.ts
// Output: prints a report and writes data/models/macro-direction-results.json

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

const START_YEAR = 2010;
const MIN_TRAIN_WEEKS = 260; // 5 years
const RETRAIN_EVERY = 13; // weeks
const HORIZON_WEEKS = 1; // next weekly close ~ 5 trading days

// ─── Small helpers ──────────────────────────────────────────────────────────

function mean(a: number[]): number {
  return a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0;
}

function stdev(a: number[]): number {
  if (a.length < 2) return 0;
  const m = mean(a);
  return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1));
}

function sigmoid(z: number): number {
  if (z >= 0) return 1 / (1 + Math.exp(-z));
  const e = Math.exp(z);
  return e / (1 + e);
}

function median(a: number[]): number {
  const b = a.filter((v) => Number.isFinite(v)).sort((x, y) => x - y);
  if (!b.length) return 0;
  const m = Math.floor(b.length / 2);
  return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2;
}

function round(n: number, dp = 4): number {
  const p = 10 ** dp;
  return Math.round(n * p) / p;
}

async function getText(url: string, timeoutMs = 30000): Promise<string> {
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; HUBB macro model script)" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`GET ${url} -> HTTP ${res.status}`);
  return res.text();
}

// ─── Free data fetchers ─────────────────────────────────────────────────────

interface DailyPoint {
  date: string; // YYYY-MM-DD
  value: number;
}

/** Yahoo daily closes as a date -> close map (oldest first). */
async function fetchYahooDaily(symbol: string): Promise<DailyPoint[]> {
  const url =
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}` +
    `?range=20y&interval=1d&includePrePost=false`;
  const json = JSON.parse(await getText(url));
  const result = json?.chart?.result?.[0];
  const ts: number[] = result?.timestamp ?? [];
  const closes: Array<number | null> = result?.indicators?.quote?.[0]?.close ?? [];
  const out: DailyPoint[] = [];
  for (let i = 0; i < ts.length; i++) {
    const c = closes[i];
    if (c == null || !Number.isFinite(c) || c <= 0) continue;
    const date = new Date(ts[i] * 1000).toISOString().slice(0, 10);
    out.push({ date, value: c });
  }
  return out;
}

/** US Treasury daily yield curve CSV for one year -> date -> { y2, y10 }. */
async function fetchTreasuryYear(year: number): Promise<Map<string, { y2: number; y10: number }>> {
  const url =
    `https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/${year}/all` +
    `?type=daily_treasury_yield_curve&field_tdr_date_value=${year}&page&_format=csv`;
  const text = await getText(url);
  const map = new Map<string, { y2: number; y10: number }>();
  const lines = text.trim().split(/\r?\n/);
  if (lines.length < 2) return map;
  const header = lines[0].split(",").map((h) => h.replace(/^"|"$/g, "").trim());
  const iDate = header.indexOf("Date");
  const i2 = header.findIndex((h) => h === "2 Yr" || h === "2 Yr ");
  const i10 = header.findIndex((h) => h === "10 Yr" || h === "10 Yr ");
  if (iDate < 0 || i2 < 0 || i10 < 0) return map;
  for (let i = 1; i < lines.length; i++) {
    const cells = lines[i].split(",").map((c) => c.replace(/^"|"$/g, "").trim());
    const rawDate = cells[iDate];
    if (!rawDate) continue;
    const m = rawDate.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (!m) continue;
    const date = `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
    const y2 = parseFloat(cells[i2]);
    const y10 = parseFloat(cells[i10]);
    if (Number.isFinite(y2) && Number.isFinite(y10)) map.set(date, { y2, y10 });
  }
  return map;
}

interface CotRow {
  date: string;
  netPct: number;
}

function loadCotEur(): CotRow[] {
  const path = new URL("../data/cot-data.csv", import.meta.url).pathname;
  const text = readFileSync(path, "utf8").trim().split(/\r?\n/);
  const rows: CotRow[] = [];
  for (let i = 1; i < text.length; i++) {
    // date,market_name,long_all,short_all,open_interest,net_lev,net_pct
    const cells = text[i].split(",");
    if (cells.length < 7) continue;
    if (!cells[1].toUpperCase().startsWith("EURO FX")) continue;
    const date = cells[0].trim();
    const netPct = Number(cells[6]);
    if (date && Number.isFinite(netPct)) rows.push({ date, netPct });
  }
  rows.sort((a, b) => a.date.localeCompare(b.date));
  return rows;
}

/** Last value in a sorted series whose date is <= target date. */
function asOfPoint(series: DailyPoint[], date: string): number | null {
  let lo = 0;
  let hi = series.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (series[mid].date <= date) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans >= 0 ? series[ans].value : null;
}

function asOfMap<T>(map: Map<string, T>, date: string): T | null {
  // Treasury maps are small; walk back up to 10 calendar days for holidays.
  const d = new Date(date + "T00:00:00Z");
  for (let back = 0; back <= 10; back++) {
    const key = new Date(d.getTime() - back * 86400_000).toISOString().slice(0, 10);
    const v = map.get(key);
    if (v != null) return v;
  }
  return null;
}

/** Last weekly close date in each ISO week from daily EURUSD points. */
function weeklyDates(points: DailyPoint[]): string[] {
  const byWeek = new Map<string, string>();
  for (const p of points) {
    const d = new Date(p.date + "T00:00:00Z");
    const day = d.getUTCDay(); // 0 Sun .. 6 Sat
    const monday = new Date(d.getTime() - ((day + 6) % 7) * 86400_000);
    const key = monday.toISOString().slice(0, 10);
    const prev = byWeek.get(key);
    if (!prev || p.date > prev) byWeek.set(key, p.date);
  }
  return [...byWeek.values()].sort();
}

// ─── Feature table ──────────────────────────────────────────────────────────

const FEATURES = [
  "eur_ret_1w",
  "eur_ret_4w",
  "eur_vol_13w",
  "vix_level",
  "vix_chg_4w",
  "us_2y",
  "us_10y",
  "slope_10y_2y",
  "dxy_ret_4w",
  "gold_ret_4w",
  "cot_net_pct",
  "cot_chg_4w",
] as const;

interface Row {
  date: string;
  x: number[]; // NaN when a feature is missing
  y: number; // 1 = up over the next week, 0 = down
  nextDate: string;
  retNext: number;
}

function buildRows(
  dates: string[],
  eurusd: DailyPoint[],
  vix: DailyPoint[],
  dxy: DailyPoint[],
  gold: DailyPoint[],
  yields: Map<string, { y2: number; y10: number }>,
  cot: CotRow[],
): Row[] {
  const close: number[] = [];
  const vixVals: number[] = [];
  const dxyVals: number[] = [];
  const goldVals: number[] = [];
  const y2Vals: number[] = [];
  const y10Vals: number[] = [];
  const cotVals: number[] = [];

  let cotIdx = -1;
  for (const date of dates) {
    const c = asOfPoint(eurusd, date);
    const v = asOfPoint(vix, date);
    const d = asOfPoint(dxy, date);
    const g = asOfPoint(gold, date);
    const y = asOfMap(yields, date);
    while (cotIdx + 1 < cot.length && cot[cotIdx + 1].date <= date) cotIdx++;
    close.push(c ?? NaN);
    vixVals.push(v ?? NaN);
    dxyVals.push(d ?? NaN);
    goldVals.push(g ?? NaN);
    y2Vals.push(y ? y.y2 : NaN);
    y10Vals.push(y ? y.y10 : NaN);
    cotVals.push(cotIdx >= 0 ? cot[cotIdx].netPct : NaN);
  }

  const ret = (arr: number[], i: number, lag: number): number => {
    if (i - lag < 0) return NaN;
    const a = arr[i - lag];
    const b = arr[i];
    if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0) return NaN;
    return b / a - 1;
  };

  const rows: Row[] = [];
  for (let i = 0; i < dates.length - HORIZON_WEEKS; i++) {
    const j = i + HORIZON_WEEKS;
    const p0 = close[i];
    const p1 = close[j];
    if (!Number.isFinite(p0) || !Number.isFinite(p1) || p0 <= 0) continue;

    const eurRet1 = ret(close, i, 1);
    const eurRet4 = ret(close, i, 4);
    const weeklyRets: number[] = [];
    for (let k = Math.max(1, i - 12); k <= i; k++) {
      const r = ret(close, k, 1);
      if (Number.isFinite(r)) weeklyRets.push(r);
    }
    const eurVol13 = weeklyRets.length >= 4 ? stdev(weeklyRets) : NaN;
    const vixLevel = vixVals[i];
    const vixPrev = i >= 4 ? vixVals[i - 4] : NaN;
    const vixChg4 = Number.isFinite(vixLevel) && Number.isFinite(vixPrev) ? vixLevel - vixPrev : NaN;
    const y2 = y2Vals[i];
    const y10 = y10Vals[i];
    const slope = Number.isFinite(y2) && Number.isFinite(y10) ? y10 - y2 : NaN;
    const dxyRet4 = ret(dxyVals, i, 4);
    const goldRet4 = ret(goldVals, i, 4);
    const cotNow = cotVals[i];
    const cotPrev = i >= 4 ? cotVals[i - 4] : NaN;
    const cotChg4 = Number.isFinite(cotNow) && Number.isFinite(cotPrev) ? cotNow - cotPrev : NaN;

    rows.push({
      date: dates[i],
      nextDate: dates[j],
      retNext: p1 / p0 - 1,
      y: p1 > p0 ? 1 : 0,
      x: [
        eurRet1,
        eurRet4,
        eurVol13,
        vixLevel,
        vixChg4,
        y2,
        y10,
        slope,
        dxyRet4,
        goldRet4,
        cotNow,
        cotChg4,
      ],
    });
  }
  return rows;
}

// ─── Preprocessing (fit on train only) ──────────────────────────────────────

interface Scaler {
  medians: number[];
  means: number[];
  stds: number[];
}

function fitScaler(X: number[][]): Scaler {
  const d = X[0].length;
  const medians = new Array(d).fill(0);
  const means = new Array(d).fill(0);
  const stds = new Array(d).fill(1);
  for (let f = 0; f < d; f++) {
    medians[f] = median(X.map((r) => r[f]));
  }
  const filled = X.map((r) => r.map((v, f) => (Number.isFinite(v) ? v : medians[f])));
  for (let f = 0; f < d; f++) {
    const col = filled.map((r) => r[f]);
    means[f] = mean(col);
    const sd = stdev(col);
    stds[f] = sd > 1e-9 ? sd : 1;
  }
  return { medians, means, stds };
}

function transform(X: number[][], s: Scaler): number[][] {
  return X.map((r) =>
    r.map((v, f) => {
      const x = Number.isFinite(v) ? v : s.medians[f];
      return (x - s.means[f]) / s.stds[f];
    }),
  );
}

// ─── Model 1: logistic regression (batch gradient descent, L2) ─────────────

interface LogisticModel {
  bias: number;
  w: number[];
  predictProb(x: number[]): number;
}

function fitLogistic(X: number[][], y: number[], lambda = 20): LogisticModel {
  const n = X.length;
  const d = X[0]?.length ?? 0;
  let bias = 0;
  const w = new Array(d).fill(0);
  const epochs = 2000;
  const lr = 0.3;
  for (let ep = 0; ep < epochs; ep++) {
    let gb = 0;
    const gw = new Array(d).fill(0);
    for (let i = 0; i < n; i++) {
      let z = bias;
      for (let j = 0; j < d; j++) z += w[j] * X[i][j];
      const err = sigmoid(z) - y[i];
      gb += err;
      for (let j = 0; j < d; j++) gw[j] += err * X[i][j];
    }
    bias -= lr * (gb / n);
    for (let j = 0; j < d; j++) {
      w[j] -= lr * (gw[j] / n + (lambda * w[j]) / n);
    }
  }
  return {
    bias,
    w,
    predictProb(x: number[]) {
      let z = bias;
      for (let j = 0; j < d; j++) z += w[j] * x[j];
      return sigmoid(z);
    },
  };
}

// ─── Model 2: gradient boosted trees (depth 2, logistic loss) ──────────────

interface TreeNode {
  leaf?: number;
  feat?: number;
  thr?: number;
  left?: TreeNode;
  right?: TreeNode;
}

interface GbtModel {
  base: number;
  lr: number;
  trees: TreeNode[];
  predictProb(x: number[]): number;
}

function buildTree(
  X: number[][],
  grad: number[],
  prob: number[],
  indices: number[],
  depth: number,
  maxDepth: number,
  minLeaf: number,
): TreeNode {
  const leafValue = (): number => {
    let g = 0;
    let h = 0;
    for (const i of indices) {
      g += grad[i];
      h += prob[i] * (1 - prob[i]);
    }
    return g / (h + 1e-6);
  };
  if (depth >= maxDepth || indices.length < minLeaf * 2) {
    return { leaf: leafValue() };
  }

  const d = X[0].length;
  let bestGain = 0;
  let bestFeat = -1;
  let bestThr = 0;

  for (let f = 0; f < d; f++) {
    const vals = indices.map((i) => X[i][f]).sort((a, b) => a - b);
    if (vals[vals.length - 1] - vals[0] < 1e-9) continue;
    // Try splits at quantile-ish midpoints (at most 16 candidates per feature).
    const step = Math.max(1, Math.floor(vals.length / 16));
    for (let k = step; k < vals.length; k += step) {
      const thr = (vals[k - 1] + vals[k]) / 2;
      if (thr === vals[k - 1]) continue;
      let gL = 0, hL = 0, gR = 0, hR = 0, nL = 0, nR = 0;
      for (const i of indices) {
        const gi = grad[i];
        const hi = prob[i] * (1 - prob[i]);
        if (X[i][f] <= thr) {
          gL += gi; hL += hi; nL++;
        } else {
          gR += gi; hR += hi; nR++;
        }
      }
      if (nL < minLeaf || nR < minLeaf) continue;
      const gain = (gL * gL) / (hL + 1e-6) + (gR * gR) / (hR + 1e-6);
      if (gain > bestGain) {
        bestGain = gain;
        bestFeat = f;
        bestThr = thr;
      }
    }
  }

  if (bestFeat < 0) return { leaf: leafValue() };
  const leftIdx: number[] = [];
  const rightIdx: number[] = [];
  for (const i of indices) {
    if (X[i][bestFeat] <= bestThr) leftIdx.push(i);
    else rightIdx.push(i);
  }
  if (leftIdx.length < minLeaf || rightIdx.length < minLeaf) return { leaf: leafValue() };
  return {
    feat: bestFeat,
    thr: bestThr,
    left: buildTree(X, grad, prob, leftIdx, depth + 1, maxDepth, minLeaf),
    right: buildTree(X, grad, prob, rightIdx, depth + 1, maxDepth, minLeaf),
  };
}

function treeValue(node: TreeNode, x: number[]): number {
  if (node.leaf !== undefined) return node.leaf;
  return x[node.feat!] <= node.thr! ? treeValue(node.left!, x) : treeValue(node.right!, x);
}

function fitGbt(
  X: number[][],
  y: number[],
  trees = 50,
  lr = 0.05,
  maxDepth = 2,
  minLeaf = 20,
): GbtModel {
  const n = X.length;
  const p0 = Math.min(0.99, Math.max(0.01, mean(y)));
  const base = Math.log(p0 / (1 - p0));
  const fitted: TreeNode[] = [];
  const indices = Array.from({ length: n }, (_, i) => i);
  const margin = new Array(n).fill(base);

  for (let m = 0; m < trees; m++) {
    const prob = margin.map(sigmoid);
    const grad = y.map((yi, i) => yi - prob[i]);
    const tree = buildTree(X, grad, prob, indices, 0, maxDepth, minLeaf);
    fitted.push(tree);
    for (let i = 0; i < n; i++) margin[i] += lr * treeValue(tree, X[i]);
  }

  return {
    base,
    lr,
    trees: fitted,
    predictProb(x: number[]) {
      let z = base;
      for (const t of fitted) z += lr * treeValue(t, x);
      return sigmoid(z);
    },
  };
}

// ─── Metrics ────────────────────────────────────────────────────────────────

interface Scored {
  date: string;
  actual: number;
  pLogistic: number;
  pGbt: number;
  pMajority: number;
  alwaysLong: number;
}

function accuracy(scores: Scored[], pick: (s: Scored) => number): number {
  return scores.length ? scores.filter((s) => pick(s) === s.actual).length / scores.length : 0;
}

function logLoss(scores: Scored[], pick: (s: Scored) => number): number {
  if (!scores.length) return 0;
  let sum = 0;
  for (const s of scores) {
    const p = Math.min(1 - 1e-6, Math.max(1e-6, pick(s)));
    sum += s.actual === 1 ? -Math.log(p) : -Math.log(1 - p);
  }
  return sum / scores.length;
}

function hitRateByClass(scores: Scored[], pick: (s: Scored) => number) {
  const up = scores.filter((s) => s.actual === 1);
  const down = scores.filter((s) => s.actual === 0);
  return {
    up: up.length ? up.filter((s) => pick(s) === 1).length / up.length : 0,
    down: down.length ? down.filter((s) => pick(s) === 0).length / down.length : 0,
  };
}

// ─── Walk-forward test ──────────────────────────────────────────────────────

interface WalkForwardResult {
  scores: Scored[];
  folds: number;
  trainStart: string;
  trainEnd: string;
  testStart: string;
  testEnd: string;
}

function walkForward(rows: Row[]): WalkForwardResult {
  const scores: Scored[] = [];
  let folds = 0;
  let i = MIN_TRAIN_WEEKS;
  while (i < rows.length) {
    const train = rows.slice(0, i);
    const test = rows.slice(i, Math.min(rows.length, i + RETRAIN_EVERY));
    if (!test.length) break;

    const trainX = train.map((r) => r.x);
    const trainY = train.map((r) => r.y);
    const scaler = fitScaler(trainX);
    const Xtr = transform(trainX, scaler);
    const Xte = transform(test.map((r) => r.x), scaler);

    const logistic = fitLogistic(Xtr, trainY);
    const gbt = fitGbt(Xtr, trainY);

    // Majority of the last 52 train weeks as a simple baseline.
    const recent = trainY.slice(-52);
    const majority = mean(recent) >= 0.5 ? 1 : 0;

    test.forEach((r, k) => {
      scores.push({
        date: r.date,
        actual: r.y,
        pLogistic: logistic.predictProb(Xte[k]),
        pGbt: gbt.predictProb(Xte[k]),
        pMajority: majority,
        alwaysLong: 1,
      });
    });

    folds++;
    i += RETRAIN_EVERY;
  }
  return {
    scores,
    folds,
    trainStart: rows[0]?.date ?? "",
    trainEnd: rows[Math.max(0, MIN_TRAIN_WEEKS - 1)]?.date ?? "",
    testStart: scores[0]?.date ?? "",
    testEnd: scores[scores.length - 1]?.date ?? "",
  };
}

// ─── Main ───────────────────────────────────────────────────────────────────

async function main() {
  console.log("Fetching free data…");

  // EURUSD daily closes define the weekly calendar.
  const [eurusd, vix, dxy, gold] = await Promise.all([
    fetchYahooDaily("EURUSD=X"),
    fetchYahooDaily("^VIX"),
    fetchYahooDaily("DX-Y.NYB"),
    fetchYahooDaily("GC=F"),
  ]);
  if (eurusd.length < 300) throw new Error("EURUSD data is too short");

  const lastYear = Number(eurusd[eurusd.length - 1].date.slice(0, 4));
  const years: number[] = [];
  for (let y = START_YEAR; y <= lastYear; y++) years.push(y);
  const yieldMaps = await Promise.all(years.map((y) => fetchTreasuryYear(y)));
  const yields = new Map<string, { y2: number; y10: number }>();
  for (const m of yieldMaps) for (const [k, v] of m) yields.set(k, v);

  const cot = loadCotEur();

  // Weekly rows start in START_YEAR.
  const allDates = weeklyDates(eurusd);
  const dates = allDates.filter((d) => d >= `${START_YEAR}-01-01`);
  const rows = buildRows(dates, eurusd, vix, dxy, gold, yields, cot);
  if (rows.length < MIN_TRAIN_WEEKS + 30) {
    throw new Error(`Not enough weekly rows: ${rows.length}`);
  }

  const wf = walkForward(rows);
  const all = wf.scores;
  const recent = all.slice(-104);

  const report = {
    task: "Next week (about 5 trading days) direction of EURUSD (USD per EUR)",
    sources: {
      prices: "Yahoo Finance chart API (EURUSD=X, ^VIX, DX-Y.NYB, GC=F)",
      yields: "US Treasury daily yield curve CSV (2Y, 10Y)",
      cot: "data/cot-data.csv (CFTC, EURO FX net position %)",
    },
    rows: rows.length,
    firstWeek: rows[0]?.date,
    lastWeek: rows[rows.length - 1]?.date,
    upShare: round(mean(rows.map((r) => r.y)), 4),
    walkForward: {
      minTrainWeeks: MIN_TRAIN_WEEKS,
      retrainEveryWeeks: RETRAIN_EVERY,
      folds: wf.folds,
      testWeeks: all.length,
      testStart: wf.testStart,
      testEnd: wf.testEnd,
    },
    features: FEATURES,
    resultsAll: {
      alwaysLong: round(accuracy(all, (s) => s.alwaysLong), 4),
      majorityLast52w: round(accuracy(all, (s) => s.pMajority), 4),
      logistic: {
        accuracy: round(accuracy(all, (s) => (s.pLogistic >= 0.5 ? 1 : 0)), 4),
        logLoss: round(logLoss(all, (s) => s.pLogistic), 4),
        hitByClass: hitRateByClass(all, (s) => (s.pLogistic >= 0.5 ? 1 : 0)),
      },
      gbt: {
        accuracy: round(accuracy(all, (s) => (s.pGbt >= 0.5 ? 1 : 0)), 4),
        logLoss: round(logLoss(all, (s) => s.pGbt), 4),
        hitByClass: hitRateByClass(all, (s) => (s.pGbt >= 0.5 ? 1 : 0)),
      },
      coinFlip: 0.5,
    },
    resultsLast2Years: {
      alwaysLong: round(accuracy(recent, (s) => s.alwaysLong), 4),
      majorityLast52w: round(accuracy(recent, (s) => s.pMajority), 4),
      logistic: {
        accuracy: round(accuracy(recent, (s) => (s.pLogistic >= 0.5 ? 1 : 0)), 4),
        logLoss: round(logLoss(recent, (s) => s.pLogistic), 4),
      },
      gbt: {
        accuracy: round(accuracy(recent, (s) => (s.pGbt >= 0.5 ? 1 : 0)), 4),
        logLoss: round(logLoss(recent, (s) => s.pGbt), 4),
      },
      weeks: recent.length,
    },
  };

  // Final full-sample logistic fit, for a look at which features carry weight.
  const scalerAll = fitScaler(rows.map((r) => r.x));
  const Xall = transform(rows.map((r) => r.x), scalerAll);
  const fullLogistic = fitLogistic(Xall, rows.map((r) => r.y));
  const coeffs = FEATURES.map((name, i) => ({
    feature: name,
    weight: round(fullLogistic.w[i], 4),
  })).sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight));
  const out = { ...report, fullSampleLogisticWeights: coeffs };

  mkdirSync(new URL("../data/models/", import.meta.url).pathname, { recursive: true });
  writeFileSync(
    new URL("../data/models/macro-direction-results.json", import.meta.url).pathname,
    JSON.stringify(out, null, 2) + "\n",
  );

  console.log("\n=== Small macro model: next-week EURUSD direction ===");
  console.log(`Rows: ${out.rows} (${out.firstWeek} to ${out.lastWeek}) · up share ${(out.upShare * 100).toFixed(1)}%`);
  console.log(`Walk-forward: ${out.walkForward.folds} folds · ${out.walkForward.testWeeks} test weeks (${out.walkForward.testStart} to ${out.walkForward.testEnd})`);
  const fmt = (n: number) => `${(n * 100).toFixed(1)}%`;
  console.log("\nAll test weeks:");
  console.log(`  Always long baseline .... ${fmt(out.resultsAll.alwaysLong)}`);
  console.log(`  Majority last 52w ....... ${fmt(out.resultsAll.majorityLast52w)}`);
  console.log(`  Logistic regression ..... ${fmt(out.resultsAll.logistic.accuracy)} (log loss ${out.resultsAll.logistic.logLoss})`);
  console.log(`  Gradient boosted trees .. ${fmt(out.resultsAll.gbt.accuracy)} (log loss ${out.resultsAll.gbt.logLoss})`);
  console.log("\nLast 2 years:");
  console.log(`  Always long baseline .... ${fmt(out.resultsLast2Years.alwaysLong)}`);
  console.log(`  Logistic regression ..... ${fmt(out.resultsLast2Years.logistic.accuracy)} (log loss ${out.resultsLast2Years.logistic.logLoss})`);
  console.log(`  Gradient boosted trees .. ${fmt(out.resultsLast2Years.gbt.accuracy)} (log loss ${out.resultsLast2Years.gbt.logLoss})`);
  console.log("\nFull-sample logistic weights (standardised, top 6):");
  for (const c of coeffs.slice(0, 6)) console.log(`  ${c.feature.padEnd(16)} ${c.weight >= 0 ? "+" : ""}${c.weight}`);
  console.log("\nWrote data/models/macro-direction-results.json");
  console.log("Note: a week has ~50/50 odds. An accuracy near baseline is weak, not a trading rule.");
}

main().catch((e) => {
  console.error("Macro model failed:", e instanceof Error ? e.message : e);
  process.exit(1);
});
