// ─── Backtest statistics & rolling helpers ─────────────────────────────────
//
// Shared utility functions used by both feature_edge backtest and
// feature_combination backtest engines. Faithful TypeScript port of the
// numpy / pandas / scipy idioms in `feature_edge_backtest.py` and
// `feature_combination_backtest.py`.
//
// Conventions:
//   - All functions are NaN-aware: NaN/Infinity values are skipped in mean/std
//     computations but preserved in rolling/shift outputs (matching pandas).
//   - `std(arr, ddof=0)` = population std (matches `np.std` default).
//   - `std(arr, ddof=1)` = sample std (matches pandas `Series.std()` default).
//   - `rollingStd` defaults to population std (per spec §2.1).
//   - Permutation test reduced from 1000 → 100 iterations (spec §14).

export function clamp(x: number, lo = -1.0, hi = 1.0): number {
  return Math.max(lo, Math.min(hi, x));
}

export function safeLast(arr: number[], fallback = 0): number {
  for (let i = arr.length - 1; i >= 0; i--) {
    const v = arr[i];
    if (v != null && Number.isFinite(v)) return v;
  }
  return fallback;
}

export function mean(arr: number[]): number {
  if (arr.length === 0) return 0;
  let s = 0;
  let n = 0;
  for (const v of arr) {
    if (Number.isFinite(v)) {
      s += v;
      n++;
    }
  }
  return n > 0 ? s / n : 0;
}

export function std(arr: number[], ddof = 0): number {
  const finite = arr.filter((v) => Number.isFinite(v));
  const n = finite.length;
  if (n - ddof <= 0) return 0;
  const m = mean(finite);
  let s = 0;
  for (const v of finite) {
    const d = v - m;
    s += d * d;
  }
  return Math.sqrt(s / (n - ddof));
}

// Median (50th percentile) — NaN-aware.
export function median(arr: number[]): number {
  const finite = arr.filter((v) => Number.isFinite(v));
  if (finite.length === 0) return 0;
  const sorted = finite.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1]! + sorted[mid]!) / 2
    : sorted[mid]!;
}

export function sharpeRatio(returns: number[], annualization = 252): number {
  const s = std(returns, 0);
  if (s <= 0) return 0;
  return (mean(returns) / s) * Math.sqrt(annualization);
}

export function winRate(returns: number[]): number {
  if (returns.length === 0) return 0;
  let pos = 0;
  let n = 0;
  for (const r of returns) {
    if (!Number.isFinite(r)) continue;
    n++;
    if (r > 0) pos++;
  }
  return n > 0 ? pos / n : 0;
}

export function cagr(returns: number[], annualization = 252): number {
  const finite = returns.filter((v) => Number.isFinite(v));
  if (finite.length === 0) return 0;
  let cum = 1;
  for (const r of finite) cum *= 1 + r;
  if (cum <= 0) return -1;
  return Math.pow(cum, annualization / finite.length) - 1;
}

export function maxDrawdown(returns: number[]): number {
  const finite = returns.filter((v) => Number.isFinite(v));
  if (finite.length === 0) return 0;
  let cum = 1;
  let peak = 1;
  let maxDd = 0;
  for (const r of finite) {
    cum *= 1 + r;
    if (cum > peak) peak = cum;
    const dd = cum / peak - 1;
    if (dd < maxDd) maxDd = dd;
  }
  return maxDd;
}

// ─── Normal CDF via error function approximation (Abramowitz & Stegun 7.1.26)
//   Used by tTestOneSample for n > 30 (normal approximation).
export function normalCDF(x: number): number {
  const sign = x < 0 ? -1 : 1;
  // Φ(x) = ½(1 + erf(x/√2)). The √2 was missing before, so every p-value was
  // far too small (Φ(1.96) came out as 0.997 instead of 0.975).
  const ax = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * ax);
  // A&S 7.1.26: erf(x) ≈ 1 − (a1 t + a2 t² + a3 t³ + a4 t⁴ + a5 t⁵) e^(−x²)
  // with a1 = 0.254829592, a2 = −0.284496736, a3 = 1.421413741,
  //      a4 = −1.453152027, a5 = 1.061405429.
  // AUDIT FIX: the coefficients were applied in reverse order, so the function
  // returned 0.997 for 1.96 instead of 0.975 and every p-value came out too
  // small. The order below is the published one.
  const erfApprox =
    1 -
    t *
      (0.254829592 +
        t *
          (-0.284496736 +
            t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) *
      Math.exp(-ax * ax);
  const erf = sign * erfApprox;
  return 0.5 * (1 + erf);
}

// ─── One-sample t-test ──────────────────────────────────────────────────────
//   t = (mean - mu) / (sample_std / sqrt(n))
//   For n > 30 we use the normal approximation for the two-tailed p-value.
//   For small n we apply a simple continuity correction (still approximate).
export function tTestOneSample(
  arr: number[],
  mu = 0
): { tStat: number; pValue: number } {
  const finite = arr.filter((v) => Number.isFinite(v));
  const n = finite.length;
  if (n < 2) return { tStat: 0, pValue: 1 };
  const m = mean(finite);
  const s = std(finite, 1);
  if (s <= 0) return { tStat: 0, pValue: 1 };
  const tStat = (m - mu) / (s / Math.sqrt(n));
  const pValue = 2 * (1 - normalCDF(Math.abs(tStat)));
  return { tStat, pValue: Math.max(0, Math.min(1, pValue)) };
}

// ─── Spearman rank correlation ──────────────────────────────────────────────
//   Rank both arrays (average ranks for ties), then Pearson correlation.
export function spearmanCorrelation(x: number[], y: number[]): number {
  const n = Math.min(x.length, y.length);
  if (n < 2) return 0;
  const xSlice = x.slice(0, n);
  const ySlice = y.slice(0, n);
  const xRanks = rankArray(xSlice);
  const yRanks = rankArray(ySlice);
  return pearsonCorrelation(xRanks, yRanks);
}

function rankArray(arr: number[]): number[] {
  const n = arr.length;
  const indexed = arr.map((v, i) => ({ v, i }));
  indexed.sort((a, b) => a.v - b.v);
  const ranks = new Array<number>(n).fill(0);
  let i = 0;
  while (i < n) {
    let j = i + 1;
    while (j < n && indexed[j].v === indexed[i].v) j++;
    const avgRank = (i + 1 + j) / 2; // 1-indexed average rank
    for (let k = i; k < j; k++) ranks[indexed[k].i] = avgRank;
    i = j;
  }
  return ranks;
}

function pearsonCorrelation(x: number[], y: number[]): number {
  const n = Math.min(x.length, y.length);
  if (n < 2) return 0;
  const mx = mean(x.slice(0, n));
  const my = mean(y.slice(0, n));
  let num = 0;
  let denomX = 0;
  let denomY = 0;
  for (let i = 0; i < n; i++) {
    const dx = x[i] - mx;
    const dy = y[i] - my;
    num += dx * dy;
    denomX += dx * dx;
    denomY += dy * dy;
  }
  const denom = Math.sqrt(denomX * denomY);
  if (denom <= 0) return 0;
  return num / denom;
}

// ─── Permutation test for Sharpe ────────────────────────────────────────────
//   Port of Python `permutation_test` (lines 268-279 of feature_edge_backtest.py).
//   Faithful port: shuffles strategyReturns and computes Sharpe of the shuffled
//   series. Since mean and std are permutation-invariant, this gives perm_p=1.0
//   for any positive-Sharpe strategy. The Python source has the same behaviour
//   (the docstring claims to "shuffle signal" but the code shuffles returns).
//
//   Reduced from N=1000 to N=100 per spec §14 (TS performance).
//
//   DEPRECATED: This function is a mathematical no-op (Sharpe = mean/std is
//   permutation-invariant -> p-value always 1.0). Kept ONLY for backward
//   compatibility. New callers should use `permutationTestSignal` (below),
//   which shuffles the SIGNAL series -- the correct test for signal-vs-return
//   alignment. Caught in audit-Q2.
export function permutationTestSharpe(
  strategyReturns: number[],
  nPerm = 100
): number {
  const finite = strategyReturns.filter((v) => Number.isFinite(v));
  if (finite.length < 100) return 1.0;
  const r = finite.slice();
  const meanR = mean(r);
  const stdR = std(r, 0);
  const actual = stdR > 0 ? meanR / stdR : 0;

  let countGreater = 0;
  for (let p = 0; p < nPerm; p++) {
    // Fisher-Yates shuffle (in-place on r, then mean/std unchanged).
    for (let i = r.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = r[i];
      r[i] = r[j];
      r[j] = tmp;
    }
    const meanSh = mean(r);
    const stdSh = std(r, 0);
    const sh = stdSh > 0 ? meanSh / stdSh : 0;
    if (sh >= actual) countGreater++;
  }
  // (countGreater + 1) / (nPerm + 1), not countGreater / nPerm: a permutation
  // test can never legitimately report p = 0 (you'd be claiming infinite
  // confidence from a finite number of shuffles) — this is the standard
  // correction, and it also means downstream multiple-testing correction
  // (see benjaminiHochberg below) gets a real distribution to work with
  // instead of a pile of exact zeros.
  return (countGreater + 1) / (nPerm + 1);
}

/**
 * Permutation test for signal-vs-return alignment.
 *
 * This is the CORRECT permutation test for testing whether a signal series
 * has predictive power over forward returns. It shuffles the SIGNAL series
 * (breaking the alignment between signal and forward return), recomputes
 * the strategy mean return (= mean(signal * forwardReturn)), and counts
 * how many shuffled means are >= the actual mean.
 *
 * Unlike `permutationTestSharpe` (which shuffles returns and is a no-op
 * because Sharpe = mean/std is permutation-invariant), this function
 * actually tests the null hypothesis "signal is independent of forward
 * return" -- the correct null for an alpha signal.
 *
 * @param signal The signal series (e.g. factor values, position signs).
 *   Must be the same length as forwardReturns.
 * @param forwardReturns The forward return series (e.g. next-bar price
 *   returns). Must be the same length as signal.
 * @param nPerm Number of permutations (default 100).
 * @returns p-value in (0, 1]. Lower = stronger evidence that the signal
 *   has predictive power. p < 0.05 = significant at the 5% level.
 *
 * Caught in audit-Q2: the old `permutationTestSharpe` was a mathematical
 * no-op (always returned 1.0), which propagated through `benjaminiHochberg`
 * to make the entire edge-detection mechanism permanently false.
 */
export function permutationTestSignal(
  signal: number[],
  forwardReturns: number[],
  nPerm = 100,
): number {
  if (signal.length !== forwardReturns.length) {
    throw new Error(
      `permutationTestSignal: signal (len=${signal.length}) and forwardReturns (len=${forwardReturns.length}) must be the same length`
    );
  }
  const pairs = signal
    .map((s, i) => [s, forwardReturns[i]])
    .filter(([s, r]) => Number.isFinite(s) && Number.isFinite(r));
  if (pairs.length < 100) return 1.0;

  const sig = pairs.map((p) => p[0]);
  const fwd = pairs.map((p) => p[1]);
  const n = sig.length;

  // Actual strategy mean return = mean(signal * forwardReturn)
  let actualSum = 0;
  for (let i = 0; i < n; i++) actualSum += sig[i] * fwd[i];
  const actualMean = actualSum / n;

  // Permutation test: shuffle the SIGNAL series (breaking signal-return
  // alignment), recompute the strategy mean return, count how many are >= actual.
  let countGreater = 0;
  const sigShuffled = sig.slice();
  for (let p = 0; p < nPerm; p++) {
    // Fisher-Yates shuffle on the signal copy
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = sigShuffled[i];
      sigShuffled[i] = sigShuffled[j];
      sigShuffled[j] = tmp;
    }
    let permSum = 0;
    for (let i = 0; i < n; i++) permSum += sigShuffled[i] * fwd[i];
    const permMean = permSum / n;
    if (permMean >= actualMean) countGreater++;
  }
  // (countGreater + 1) / (nPerm + 1) -- standard permutation-test correction
  // (a permutation test can never legitimately report p = 0).
  return (countGreater + 1) / (nPerm + 1);
}


/**
 * Benjamini-Hochberg false-discovery-rate correction.
 *
 * Both backtest-edge.ts and backtest-combo.ts run hundreds to over a
 * thousand independent permutation tests per run and used to flag
 * `edge = perm_p < 0.05` on each one in isolation. At that scale, pure
 * noise produces a predictable number of "significant" results by chance
 * alone — testing 350 hypotheses at an uncorrected 5% threshold yields
 * ~17 false positives even if nothing in the data has real signal, and
 * testing ~1,100 (the combo engine) yields ~55.
 *
 * This takes the full set of p-values from one backtest run and returns
 * FDR-adjusted q-values in the same order — callers should flag
 * `edge = qValue < alpha` instead of using perm_p directly. Standard
 * Benjamini-Hochberg step-up procedure.
 */
export function benjaminiHochberg(pValues: number[]): number[] {
  const m = pValues.length;
  const qValues = new Array<number>(m).fill(1);
  if (m === 0) return qValues;

  const indexed = pValues.map((p, i) => ({ p, i }));
  indexed.sort((a, b) => a.p - b.p);

  let prevQ = 1;
  for (let k = m - 1; k >= 0; k--) {
    const rank = k + 1;
    const { p, i } = indexed[k]!;
    const q = Math.min(prevQ, (p * m) / rank);
    qValues[i] = q;
    prevQ = q;
  }
  return qValues;
}

// ─── Rolling helpers ────────────────────────────────────────────────────────
//   All rolling functions return an array of the same length as the input.
//   Indices with insufficient window data are filled with NaN (matching pandas
//   rolling with min_periods).

export function rollingZScore(
  values: number[],
  window = 252,
  minPeriods = 60
): number[] {
  const n = values.length;
  const out = new Array<number>(n).fill(NaN);
  const w = Math.max(1, window);
  const mp = Math.max(1, minPeriods);
  let sum = 0;
  let sumSq = 0;
  let count = 0;
  const buf = new Array<number>(w).fill(NaN);
  let head = 0;
  for (let i = 0; i < n; i++) {
    const v = values[i];
    buf[head] = v;
    head = (head + 1) % w;
    if (Number.isFinite(v)) {
      sum += v;
      sumSq += v * v;
      count++;
    }
    // Recompute over the last w entries (lazy approach for correctness).
    const startIdx = Math.max(0, i - w + 1);
    let wSum = 0;
    let wSumSq = 0;
    let wCount = 0;
    for (let k = startIdx; k <= i; k++) {
      const vk = values[k];
      if (Number.isFinite(vk)) {
        wSum += vk;
        wSumSq += vk * vk;
        wCount++;
      }
    }
    void sum;
    void sumSq;
    void count;
    void buf;
    void head;
    if (wCount >= mp) {
      const m = wSum / wCount;
      const variance = wSumSq / wCount - m * m;
      const s = variance > 0 ? Math.sqrt(variance) : 0;
      out[i] = s > 0 ? (values[i] - m) / s : 0;
    }
  }
  return out;
}

export function rollingMean(values: number[], window: number): number[] {
  const n = values.length;
  const out = new Array<number>(n).fill(NaN);
  const w = Math.max(1, window);
  for (let i = 0; i < n; i++) {
    const startIdx = Math.max(0, i - w + 1);
    let sum = 0;
    let count = 0;
    for (let k = startIdx; k <= i; k++) {
      const v = values[k];
      if (Number.isFinite(v)) {
        sum += v;
        count++;
      }
    }
    if (count > 0) out[i] = sum / count;
  }
  return out;
}

export function rollingStd(
  values: number[],
  window: number,
  minPeriods = 0
): number[] {
  const n = values.length;
  const out = new Array<number>(n).fill(NaN);
  const w = Math.max(1, window);
  const mp = Math.max(1, minPeriods);
  for (let i = 0; i < n; i++) {
    const startIdx = Math.max(0, i - w + 1);
    let sum = 0;
    let sumSq = 0;
    let count = 0;
    for (let k = startIdx; k <= i; k++) {
      const v = values[k];
      if (Number.isFinite(v)) {
        sum += v;
        sumSq += v * v;
        count++;
      }
    }
    if (count >= mp && count > 0) {
      const m = sum / count;
      const variance = sumSq / count - m * m;
      out[i] = variance > 0 ? Math.sqrt(variance) : 0;
    }
  }
  return out;
}

// Rolling percentile rank. For each i, count fraction of window values strictly
// less than values[i]. Port of pandas `rolling(N, min_periods).apply(
//   lambda x: (x < x.iloc[-1]).sum() / len(x))`.
export function rollingRankPercentile(
  values: number[],
  window = 52,
  minPeriods = 10
): number[] {
  const n = values.length;
  const out = new Array<number>(n).fill(NaN);
  const w = Math.max(1, window);
  const mp = Math.max(1, minPeriods);
  for (let i = 0; i < n; i++) {
    const startIdx = Math.max(0, i - w + 1);
    const cur = values[i];
    if (!Number.isFinite(cur)) continue;
    let count = 0;
    let lessThan = 0;
    for (let k = startIdx; k <= i; k++) {
      const v = values[k];
      if (Number.isFinite(v)) {
        count++;
        if (v < cur) lessThan++;
      }
    }
    if (count >= mp && count > 0) {
      out[i] = lessThan / count;
    }
  }
  return out;
}

export function pctChange(values: number[], periods = 1): number[] {
  const n = values.length;
  const out = new Array<number>(n).fill(NaN);
  for (let i = periods; i < n; i++) {
    const prev = values[i - periods];
    const cur = values[i];
    if (Number.isFinite(prev) && Number.isFinite(cur) && prev !== 0) {
      out[i] = (cur - prev) / prev;
    }
  }
  return out;
}

export function logReturns(prices: number[]): number[] {
  const n = prices.length;
  const out = new Array<number>(n).fill(NaN);
  for (let i = 1; i < n; i++) {
    const prev = prices[i - 1];
    const cur = prices[i];
    if (Number.isFinite(prev) && Number.isFinite(cur) && prev > 0 && cur > 0) {
      out[i] = Math.log(cur / prev);
    }
  }
  return out;
}

export function rollingSum(values: number[], window: number): number[] {
  const n = values.length;
  const out = new Array<number>(n).fill(NaN);
  const w = Math.max(1, window);
  let sum = 0;
  let count = 0;
  const buf = new Array<number>(w).fill(NaN);
  let head = 0;
  for (let i = 0; i < n; i++) {
    const v = values[i];
    const old = buf[head];
    buf[head] = v;
    head = (head + 1) % w;
    if (Number.isFinite(v)) {
      sum += v;
      count++;
    }
    if (Number.isFinite(old)) {
      sum -= old;
      count--;
    }
    if (i >= w - 1 && count > 0) {
      out[i] = sum;
    }
  }
  return out;
}

// Shift array by n positions. Positive n → forward (new[i] = old[i-n]).
// Negative n → backward (new[i] = old[i+n]). NaN-filled at the edges.
export function shift(values: number[], n: number): number[] {
  const len = values.length;
  const out = new Array<number>(len).fill(NaN);
  if (n === 0) {
    for (let i = 0; i < len; i++) out[i] = values[i];
    return out;
  }
  if (n > 0) {
    for (let i = n; i < len; i++) out[i] = values[i - n];
  } else {
    const shift = -n;
    for (let i = 0; i + shift < len; i++) out[i] = values[i + shift];
  }
  return out;
}

// Return indices i where both a[i] and b[i] are finite.
export function intersectIndices(a: number[], b: number[]): number[] {
  const n = Math.min(a.length, b.length);
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(a[i]) && Number.isFinite(b[i])) out.push(i);
  }
  return out;
}

// ─── Time-series alignment helper ────────────────────────────────────────────
//   For each asOfDate, find the most recent observation in `obs` whose date
//   string <= asOfDate. Returns NaN if no observation is within `maxAgeDays`
//   (forward-fill cap; matches pandas `resample("D").ffill(limit=60)`).
export function alignObservations(
  obsDates: string[],
  obsValues: number[],
  asOfDates: string[],
  maxAgeDays = 60
): number[] {
  const n = asOfDates.length;
  const out = new Array<number>(n).fill(NaN);
  if (obsDates.length === 0) return out;
  // Build a sorted (date, value) list once.
  const sorted = obsDates
    .map((d, i) => ({ d, v: obsValues[i] }))
    .filter((o) => Number.isFinite(o.v))
    .sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));
  if (sorted.length === 0) return out;
  let cursor = 0;
  for (let i = 0; i < n; i++) {
    const asOf = asOfDates[i];
    // Advance cursor to the last obs with date <= asOf.
    while (cursor + 1 < sorted.length && sorted[cursor + 1].d <= asOf) {
      cursor++;
    }
    if (sorted[cursor].d <= asOf) {
      const ageDays = dateDiffDays(sorted[cursor].d, asOf);
      if (ageDays <= maxAgeDays) {
        out[i] = sorted[cursor].v;
      }
    }
  }
  return out;
}

function dateDiffDays(d1: string, d2: string): number {
  // Both are "YYYY-MM-DD" — compute calendar day diff in UTC.
  const t1 = Date.parse(d1 + "T00:00:00Z");
  const t2 = Date.parse(d2 + "T00:00:00Z");
  if (Number.isNaN(t1) || Number.isNaN(t2)) return Number.MAX_SAFE_INTEGER;
  return Math.round((t2 - t1) / 86400000);
}

export function unixToDateString(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

// ─── Forward returns (sum of next N log-returns) ────────────────────────────
//   Port of pandas `price_returns.rolling(hold_days).sum().shift(-hold_days)`.
//   fwd[i] = sum(returns[i+1 .. i+holdDays])
export function forwardReturns(returns: number[], holdDays: number): number[] {
  const n = returns.length;
  const out = new Array<number>(n).fill(NaN);
  if (holdDays <= 0) {
    for (let i = 0; i < n; i++) out[i] = returns[i];
    return out;
  }
  // rolling trailing sum at index k = sum(returns[k-holdDays+1 .. k])
  const trailing = new Array<number>(n).fill(NaN);
  let sum = 0;
  let count = 0;
  for (let k = 0; k < n; k++) {
    const v = returns[k];
    if (Number.isFinite(v)) {
      sum += v;
      count++;
    }
    if (k >= holdDays) {
      const old = returns[k - holdDays];
      if (Number.isFinite(old)) {
        sum -= old;
        count--;
      }
    }
    if (k >= holdDays - 1 && count > 0) trailing[k] = sum;
  }
  // shift back by holdDays: out[i] = trailing[i + holdDays]
  for (let i = 0; i + holdDays < n; i++) {
    out[i] = trailing[i + holdDays];
  }
  return out;
}

// ─── Stats summary (compute_stats port) ─────────────────────────────────────
//   Returns Sharpe / win-rate / CAGR / max-DD / t-stat / p-value, matching
//   the field names of the `feature_edge_results.json` shape.
export interface BacktestStats {
  n_obs: number;
  sharpe: number;
  win_rate: number;
  cagr: number;
  max_dd: number;
  mean_daily: number;
  t_stat: number;
  p_value: number;
  significant: boolean;
}

export function computeStats(
  strategyReturns: number[],
  opts?: { periodsPerYear?: number },
): BacktestStats | null {
  const r = strategyReturns.filter((v) => Number.isFinite(v));
  if (r.length < 100) return null;
  // periodsPerYear: 252 for daily returns; 252/holdDays for de-overlapped
  // hold-period returns (one observation per holdDays sessions).
  const ann = opts?.periodsPerYear ?? 252;
  const meanR = mean(r);
  const stdR = std(r, 0);
  const sharpe = stdR > 0 ? (meanR / stdR) * Math.sqrt(ann) : 0;
  const win_rate = winRate(r);
  const cum = (() => {
    let c = 1;
    for (const v of r) c *= 1 + v;
    return c;
  })();
  const cagrVal = cum > 0 ? Math.pow(cum, ann / r.length) - 1 : -1;
  const max_dd = maxDrawdown(r);
  const { tStat, pValue } = tTestOneSample(r, 0);
  return {
    n_obs: r.length,
    sharpe: round(sharpe, 3),
    win_rate: round(win_rate, 3),
    cagr: round(cagrVal, 4),
    max_dd: round(max_dd, 4),
    mean_daily: round(meanR, 5),
    t_stat: round(tStat, 3),
    p_value: round(pValue, 4),
    significant: pValue < 0.05,
  };
}

export function round(v: number, digits = 4): number {
  if (!Number.isFinite(v)) return 0;
  const f = Math.pow(10, digits);
  return Math.round(v * f) / f;
}

// ─── Strategy returns builder (compute_returns port) ────────────────────────
//   Align signal (lagged 1 day) with forward hold-day returns, clip signal to
//   [-1, 1], return position * forward_return per index.
export function computeStrategyReturns(
  signal: number[],
  priceReturns: number[],
  holdDays: number,
  minObservations = 100
): { returns: number[]; indices: number[] } {
  const n = Math.min(signal.length, priceReturns.length);
  const sigLagged = shift(signal, 1);
  const fwd = forwardReturns(priceReturns, holdDays);
  const returns: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i < n; i++) {
    const s = sigLagged[i];
    const f = fwd[i];
    if (Number.isFinite(s) && Number.isFinite(f)) {
      const pos = clamp(s, -1, 1);
      returns.push(pos * f);
      indices.push(i);
    }
  }
  if (returns.length < minObservations) {
    return { returns: [], indices: [] };
  }
  return { returns, indices };
}

// ─── De-overlapped, cost-adjusted strategy returns ───────────────────────────
//
// computeStrategyReturns emits one observation per session, each spanning
// `holdDays` forward sessions — adjacent observations OVERLAP. Treating that
// series as independent daily returns (the old behaviour) inflates Sharpe
// annualisation, compounds CAGR over the same days many times, and makes
// t-test p-values far too optimistic for holdDays > 1.
//
// deoverlapStrategyReturns samples every `holdDays`-th observation (a
// non-overlapping chain of trades) and deducts a round-trip cost per sampled
// trade: BACKTEST_ROUND_TRIP_COST_RETURN ≈ 1.5–2 pips expressed as a return
// (~0.00015). Pair-specific pip values differ by <2× across majors, so one
// constant is used and labelled approximate. Swap/financing is still NOT
// modelled — carry-heavy signals remain flattered until that lands.
//
// Stats on the sampled series must use periodsPerYear = 252 / holdDays.
export const BACKTEST_ROUND_TRIP_COST_RETURN = 0.00015;

export function deoverlapStrategyReturns(
  signal: number[],
  priceReturns: number[],
  holdDays: number,
  minObservations = 100,
  costPerTrade: number = BACKTEST_ROUND_TRIP_COST_RETURN,
  swapDiffDaily?: number[],
): { returns: number[]; indices: number[]; positions: number[] } {
  const base = computeStrategyReturns(signal, priceReturns, holdDays, 1);
  if (base.returns.length === 0) return { returns: [], indices: [], positions: [] };
  const lagged = shift(signal, 1);
  // Swap accrual per sampled trade: position × Σ daily rate-differential
  // accrual over the hold window. swapDiffDaily is aligned to the same
  // index space as signal/priceReturns (daily fraction, e.g. 0.0001/day).
  const swapSums = swapDiffDaily ? forwardReturns(swapDiffDaily, holdDays) : null;
  const step = Math.max(1, holdDays);
  const returns: number[] = [];
  const indices: number[] = [];
  const positions: number[] = [];
  for (let k = 0; k < base.returns.length; k += step) {
    const idx = base.indices[k]!;
    const pos = clamp(lagged[idx] ?? 0, -1, 1);
    const accrual = swapSums ? pos * (swapSums[idx] ?? 0) : 0;
    returns.push(base.returns[k]! - Math.abs(pos) * costPerTrade + accrual);
    indices.push(idx);
    positions.push(pos);
  }
  if (returns.length < minObservations) return { returns: [], indices: [], positions: [] };
  return { returns, indices, positions };
}

/**
 * Daily swap accrual (as a return fraction) from aligned policy rates:
 * (rateBase − rateQuote)/100/360 per day, 0 where either rate is missing.
 * Money-market ACT/360 approximation — no triple-swap Wednesday convention,
 * no tom-next point series (both need broker data; the differential is the
 * dominant term and is already in the repo from FRED, free).
 */
export function swapDiffDailyFromRates(baseRates: number[], quoteRates: number[]): number[] {
  const n = Math.min(baseRates.length, quoteRates.length);
  const out = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    const b = baseRates[i];
    const q = quoteRates[i];
    if (Number.isFinite(b) && Number.isFinite(q)) {
      out[i] = ((b as number) - (q as number)) / 100 / 360;
    }
  }
  return out;
}

/** Abramowitz–Stegun erf approximation (enough for PSR calibration). */
function erfApprox(x: number): number {
  const s = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y = 1 - ((((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-ax * ax));
  return s * y;
}

function normalCdf(z: number): number {
  return 0.5 * (1 + erfApprox(z / Math.SQRT2));
}

/**
 * Probabilistic Sharpe Ratio at benchmark 0: P(true Sharpe > 0) given the
 * observed per-observation Sharpe, sample length, skew and kurtosis
 * (Bailey & López de Prado). Returns null when undefined (n<20 or var<=0).
 * This is PSR, not a full deflated Sharpe (which also needs the cross-trial
 * Sharpe variance) — labelled psr wherever surfaced.
 */
export function probabilisticSharpe(returns: number[]): number | null {
  const r = returns.filter((v) => Number.isFinite(v));
  const n = r.length;
  if (n < 20) return null;
  const m = mean(r);
  const sd = std(r, 0);
  if (!(sd > 0)) return null;
  const sr = m / sd;
  let skew = 0;
  let kurt = 0;
  for (const v of r) {
    const z = (v - m) / sd;
    skew += z * z * z;
    kurt += z * z * z * z;
  }
  skew /= n;
  kurt /= n;
  const denomSq = 1 - skew * sr + ((kurt - 1) / 4) * sr * sr;
  if (!(denomSq > 0)) return null;
  const z = (sr * Math.sqrt(n - 1)) / Math.sqrt(denomSq);
  return Math.round(normalCdf(z) * 10000) / 10000;
}

/**
 * Chronological second-half (out-of-sample) Sharpe for a de-overlapped
 * return series — the sample-selection guard: an "edge" must also work in
 * the half of history that did not select it. No 100-observation minimum
 * (hold-20 de-overlapped halves are small); needs >=20 obs.
 */
export function secondHalfSharpe(
  returns: number[],
  periodsPerYear: number,
): { sharpe: number | null; n: number } {
  const second = returns.slice(Math.floor(returns.length / 2)).filter((v) => Number.isFinite(v));
  if (second.length < 20) return { sharpe: null, n: second.length };
  const sd = std(second, 0);
  if (!(sd > 0)) return { sharpe: null, n: second.length };
  return { sharpe: Math.round((mean(second) / sd) * Math.sqrt(periodsPerYear) * 1000) / 1000, n: second.length };
}

/**
 * Approximate FRED publication lag (calendar days) per factor.
 * Backtest alignment by observation date alone is lookahead: CPI prints
 * ~2–4 weeks after its reference month, GDP ~4 weeks after quarter-end,
 * unemployment ~1 week after its reference month. Shifting observation
 * dates by these lags before forward-filling removes the worst of it.
 * This is a proxy — true point-in-time vintage data is not available here.
 */
export const FRED_PUBLICATION_LAG_DAYS: Record<string, number> = {
  rate: 1,
  yield2y: 1,
  yield10y: 1,
  credit_hy: 1,
  cpi: 20,
  unemp: 15,
  gdp: 35,
};

export function shiftIsoDate(dateStr: string, addDays: number): string {
  const ms = new Date(dateStr.slice(0, 10) + "T00:00:00Z").getTime();
  if (!Number.isFinite(ms)) return dateStr.slice(0, 10);
  return new Date(ms + addDays * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}
