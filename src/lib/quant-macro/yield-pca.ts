// ─── Yield Curve PCA Decomposition ──────────────────────────────────────────
//
// Decomposes the Treasury yield curve (2Y, 5Y, 10Y, 30Y) into its three
// principal components:
//
//   • Level     — 1st PC, parallel shift (all tenors move together)
//   • Slope     — 2nd PC, short vs long end (steepening / flattening)
//   • Curvature — 3rd PC, belly vs wings (barbell / butterfly)
//
// The PCA is implemented FROM SCRATCH (no mathjs / ml-pca / numericjs):
//   1. Center the data matrix X (subtract per-column mean).
//   2. Build the 4×4 covariance matrix C = Xᵀ·X / (N−1).
//   3. Power-iteration on C with deflation to extract the top 3
//      eigenvalue / eigenvector pairs.
//
// We then classify the current regime using the three component scores:
//   high level + positive slope          → "growth expansion"
//   low level + negative slope           → "liquidity crunch"
//   high curvature                       → "stagflationary steepening"
//   otherwise                            → "neutral"
//
// "high" / "low" / "positive" / "negative" thresholds are derived from the
// rolling z-score of the component history (|z| > 0.5 → "high"/"low",
// sign-matched against the slope direction).
//
// The function is PURE — it takes YieldData[] and returns PcaResult. The API
// route fetches FRED series (DGS2, DGS5, DGS10, DGS30) and assembles the
// YieldData[] before calling this.

// ── Public types ────────────────────────────────────────────────────────────

export interface YieldData {
  date: string; // YYYY-MM-DD
  y2: number;
  y5: number;
  y10: number;
  y30: number;
}

export type Tenor = "2y" | "5y" | "10y" | "30y";

export interface PcaComponent {
  /** Display name ("level" | "slope" | "curvature"). */
  name: "level" | "slope" | "curvature";
  /** Fraction of total variance explained (0-1, sum of all components ≤ 1). */
  variance: number;
  /** Per-tenor loading of the eigenvector. Sign is relative — the convention
   *  we adopt is "long-end positive" so the level loading is +1 across all
   *  tenors and the slope loading rises from short → long. */
  loadings: Record<Tenor, number>;
}

export interface PcaHistoryPoint {
  date: string;
  level: number;
  slope: number;
  curvature: number;
}

export interface PcaResult {
  /** Top 3 principal components (level, slope, curvature). */
  components: PcaComponent[];
  /** Human-readable regime label. */
  classification: string;
  /** Current (latest observation) scores for each PC. */
  currentValues: {
    level: number;
    slope: number;
    curvature: number;
  };
  /** Per-date component scores (oldest → newest). */
  history: PcaHistoryPoint[];
}

// ── Internal config ─────────────────────────────────────────────────────────

const TENORS: Tenor[] = ["2y", "5y", "10y", "30y"];
const NUM_COMPONENTS = 3;
const POWER_ITER_MAX = 1000;
const POWER_ITER_TOL = 1e-9;

// ── Linear-algebra helpers (pure, no external deps) ─────────────────────────

type Vec = number[];
type Mat = number[][];

function matZero(rows: number, cols: number): Mat {
  return Array.from({ length: rows }, () => new Array<number>(cols).fill(0));
}

function matTranspose(m: Mat): Mat {
  const r = m.length;
  const c = m[0]?.length ?? 0;
  const out = matZero(c, r);
  for (let i = 0; i < r; i++) {
    for (let j = 0; j < c; j++) out[j][i] = m[i][j];
  }
  return out;
}

function matMulVec(m: Mat, v: Vec): Vec {
  const r = m.length;
  const c = m[0]?.length ?? 0;
  if (v.length !== c) throw new Error("matMulVec: dimension mismatch");
  const out = new Array<number>(r).fill(0);
  for (let i = 0; i < r; i++) {
    let s = 0;
    for (let j = 0; j < c; j++) s += m[i][j] * v[j];
    out[i] = s;
  }
  return out;
}

function vecNorm(v: Vec): number {
  let s = 0;
  for (const x of v) s += x * x;
  return Math.sqrt(s);
}

function vecNormalize(v: Vec): Vec {
  const n = vecNorm(v);
  if (n === 0 || !Number.isFinite(n)) return v.slice();
  return v.map((x) => x / n);
}

function dot(a: Vec, b: Vec): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

/** Outer product: v · vᵀ — returns an n×n matrix. */
function outerProduct(v: Vec): Mat {
  const n = v.length;
  const out = matZero(n, n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) out[i][j] = v[i] * v[j];
  }
  return out;
}

function matSub(a: Mat, b: Mat): Mat {
  const r = a.length;
  const c = a[0]?.length ?? 0;
  const out = matZero(r, c);
  for (let i = 0; i < r; i++) {
    for (let j = 0; j < c; j++) out[i][j] = a[i][j] - b[i][j];
  }
  return out;
}

function matTrace(m: Mat): number {
  let s = 0;
  for (let i = 0; i < m.length; i++) s += m[i][i];
  return s;
}

// ── PCA core: power iteration with deflation ───────────────────────────────
//
// Power iteration finds the dominant eigenpair of a symmetric matrix by
// repeatedly applying the matrix to a unit vector — the result converges to
// the eigenvector of the largest-magnitude eigenvalue. We then "deflate" the
// matrix by subtracting the rank-1 contribution of that eigenpair and repeat
// to get the next eigenpair.
//
// We seed the initial vector deterministically (1, 1, 1, 1 / norm) so the
// output is stable across runs — pure power iteration with a random seed
// would give sign-flipped eigenvectors depending on the RNG.

interface Eigenpair {
  value: number;
  vector: Vec; // unit-normalized
}

function powerIteration(
  cov: Mat,
  maxIter: number = POWER_ITER_MAX,
  tol: number = POWER_ITER_TOL
): Eigenpair | null {
  const n = cov.length;
  if (n === 0) return null;

  // Deterministic seed (avoids RNG drift). For a 4×4 covariance matrix this
  // converges in ~5-15 iterations regardless of the seed, so we use 1,1,1,1.
  let v = vecNormalize(new Array<number>(n).fill(1));
  let eigenvalue = 0;

  for (let iter = 0; iter < maxIter; iter++) {
    const w = matMulVec(cov, v);
    const norm = vecNorm(w);
    if (norm === 0 || !Number.isFinite(norm)) {
      // Degenerate matrix — the deflated residual is ~0, no more components.
      return null;
    }
    const vNext = w.map((x) => x / norm);

    // Convergence test: cosine of the angle between successive iterates.
    const cos = dot(v, vNext);
    if (Math.abs(cos - 1) < tol) {
      eigenvalue = norm; // ||C·v|| = λ when v is a unit eigenvector
      v = vNext;
      break;
    }
    v = vNext;
  }

  if (eigenvalue === 0) {
    // Fallback: estimate eigenvalue as vᵀ·C·v (Rayleigh quotient).
    eigenvalue = dot(v, matMulVec(cov, v));
  }

  return { value: eigenvalue, vector: v };
}

/**
 * Extract the top-k eigenpairs of a symmetric covariance matrix via power
 * iteration with Hotelling deflation. Returns the eigenpairs in descending
 * eigenvalue order.
 */
function topKEigenpairs(cov: Mat, k: number): Eigenpair[] {
  const out: Eigenpair[] = [];
  let residual = cov.map((row) => row.slice());
  for (let i = 0; i < k; i++) {
    const pair = powerIteration(residual);
    if (!pair || pair.value <= 1e-12) break; // no more signal
    out.push(pair);
    // Deflate: residual − λ·v·vᵀ
    residual = matSub(residual, outerProduct(pair.vector).map((r) => r.map((x) => x * pair.value)));
  }
  return out;
}

// ── Centering + covariance ─────────────────────────────────────────────────

function columnMeans(matrix: Mat): Vec {
  const rows = matrix.length;
  const cols = matrix[0]?.length ?? 0;
  const means = new Array<number>(cols).fill(0);
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) means[j] += matrix[i][j];
  }
  if (rows > 0) for (let j = 0; j < cols; j++) means[j] /= rows;
  return means;
}

function centerMatrix(matrix: Mat): { centered: Mat; means: Vec } {
  const means = columnMeans(matrix);
  const rows = matrix.length;
  const cols = matrix[0]?.length ?? 0;
  const centered = matZero(rows, cols);
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) centered[i][j] = matrix[i][j] - means[j];
  }
  return { centered, means };
}

/** Sample covariance matrix C = Xᵀ·X / (N−1). */
function covariance(centered: Mat): Mat {
  const n = centered.length;
  const m = centered[0]?.length ?? 0;
  const xt = matTranspose(centered);
  // C[i][j] = sum_k xt[i][k] * centered[k][j] / (n-1)
  const c = matZero(m, m);
  for (let i = 0; i < m; i++) {
    for (let j = 0; j < m; j++) {
      let s = 0;
      for (let k = 0; k < n; k++) s += xt[i][k] * centered[k][j];
      c[i][j] = n > 1 ? s / (n - 1) : 0;
    }
  }
  return c;
}

// ── Sign convention ─────────────────────────────────────────────────────────
//
// Eigenvectors are sign-ambiguous (v and −v both solve C·v = λ·v). The
// conventional "level / slope / curvature" interpretation assumes:
//   • Level:    all loadings same sign → we force the LONG-end (30y) positive.
//   • Slope:    short end and long end with opposite signs → we force the
//                LONG-end positive (so positive slope = upward-sloping curve).
//   • Curvature: middle (5y/10y) opposite sign from wings → we force the
//                middle (10y) positive (so positive curvature = hump in belly).
//
// This produces a stable sign convention that matches the textbook
// interpretation of the three yield-curve PCs.

function canonicalizeSign(
  vector: Vec,
  tenorIdx: number
): Vec {
  const sign = vector[tenorIdx] >= 0 ? 1 : -1;
  if (sign === 1) return vector.slice();
  return vector.map((x) => -x);
}

// ── Classification ─────────────────────────────────────────────────────────

function zScore(series: number[], value: number): number | null {
  if (series.length < 5) return null;
  const mean = series.reduce((s, v) => s + v, 0) / series.length;
  const variance =
    series.reduce((s, v) => s + (v - mean) ** 2, 0) /
    (series.length - 1);
  const std = Math.sqrt(variance);
  if (!Number.isFinite(std) || std === 0) return null;
  return (value - mean) / std;
}

interface ClassificationInput {
  level: number;
  slope: number;
  curvature: number;
  levelHistory: number[];
  slopeHistory: number[];
  curvatureHistory: number[];
}

function classify(input: ClassificationInput): string {
  const levelZ = zScore(input.levelHistory, input.level);
  const slopeZ = zScore(input.slopeHistory, input.slope);
  const curvZ = zScore(input.curvatureHistory, input.curvature);

  const highLevel = levelZ != null && levelZ > 0.5;
  const lowLevel = levelZ != null && levelZ < -0.5;
  const positiveSlope = input.slope > 0 && (slopeZ == null || slopeZ > -0.5);
  const negativeSlope = input.slope < 0 && (slopeZ == null || slopeZ < 0.5);
  const highCurvature = curvZ != null && Math.abs(curvZ) > 0.75;

  // High curvature dominates — a curve with a pronounced belly/wings
  // divergence is the most distinctive of the three regimes.
  if (highCurvature) return "stagflationary steepening";

  if (highLevel && positiveSlope) return "growth expansion";
  if (lowLevel && negativeSlope) return "liquidity crunch";

  // Partial signals → softer labels.
  if (positiveSlope && !lowLevel) return "reflation steepening";
  if (negativeSlope && !highLevel) return "curve flattening";

  return "neutral";
}

// ── Public function ────────────────────────────────────────────────────────

/**
 * Decompose a Treasury yield curve series into level / slope / curvature via
 * principal component analysis (power iteration, no external dependencies).
 *
 * The input is the daily yield observations across the 2Y / 5Y / 10Y / 30Y
 * tenors. The function returns the three top principal components, their
 * variance-explained fractions, the current (latest) component scores, the
 * full per-date history of component scores, and a regime classification.
 *
 * Returns a degenerate "no data" result when fewer than 5 observations are
 * provided — PCA on 1-4 rows is numerically unstable and economically
 * meaningless.
 */
export function decomposeYieldCurve(yields: YieldData[]): PcaResult {
  const empty: PcaResult = {
    components: [],
    classification: "insufficient data",
    currentValues: { level: 0, slope: 0, curvature: 0 },
    history: [],
  };

  if (yields.length < 5) return empty;

  // Build the N×4 data matrix. Filter out any rows with non-finite yields.
  const clean = yields.filter((y) =>
    Number.isFinite(y.y2) &&
    Number.isFinite(y.y5) &&
    Number.isFinite(y.y10) &&
    Number.isFinite(y.y30)
  );
  if (clean.length < 5) return empty;

  const matrix: Mat = clean.map((y) => [y.y2, y.y5, y.y10, y.y30]);
  const { centered } = centerMatrix(matrix);
  const cov = covariance(centered);

  // Extract the top 3 eigenpairs (level, slope, curvature).
  const eigenpairs = topKEigenpairs(cov, NUM_COMPONENTS);
  if (eigenpairs.length === 0) return empty;

  // Sign-canonicalize each eigenvector. The order of tenors in the matrix is
  // 2Y, 5Y, 10Y, 30Y — indices 0/1/2/3.
  const signedPairs = eigenpairs.map((p, i) => {
    // Level (1st PC) → force 30y positive (index 3).
    // Slope (2nd PC) → force 30y positive (index 3).
    // Curvature (3rd PC) → force 10y positive (index 2).
    const anchorIdx = i === 2 ? 2 : 3;
    return { ...p, vector: canonicalizeSign(p.vector, anchorIdx) };
  });

  // Total variance = trace(C) (sum of all eigenvalues of a symmetric matrix).
  const totalVar = matTrace(cov);
  const varianceSum = signedPairs.reduce((s, p) => s + p.value, 0);
  // Use whichever denominator is larger — trace is more accurate when we
  // haven't extracted every eigenvalue, but if power iteration found most of
  // them, the sum is also fine. We take the max to never report >100%.
  const denom = Math.max(totalVar, varianceSum, 1e-12);

  const components: PcaComponent[] = signedPairs.map((p, i) => {
    const name = (["level", "slope", "curvature"] as const)[i];
    const loadings: Record<Tenor, number> = {
      "2y": p.vector[0],
      "5y": p.vector[1],
      "10y": p.vector[2],
      "30y": p.vector[3],
    };
    return {
      name,
      variance: Math.max(0, Math.min(1, p.value / denom)),
      loadings,
    };
  });

  // Project each (centered) observation onto each eigenvector to get the
  // per-date component scores.
  const levelHist: number[] = [];
  const slopeHist: number[] = [];
  const curvHist: number[] = [];
  const history: PcaHistoryPoint[] = clean.map((y, i) => {
    const row = centered[i];
    const level = dot(row, signedPairs[0]?.vector ?? []);
    const slope = dot(row, signedPairs[1]?.vector ?? []);
    const curvature = dot(row, signedPairs[2]?.vector ?? []);
    levelHist.push(level);
    slopeHist.push(slope);
    curvHist.push(curvature);
    return { date: y.date, level, slope, curvature };
  });

  const latest = history[history.length - 1];
  const currentValues = latest
    ? { level: latest.level, slope: latest.slope, curvature: latest.curvature }
    : { level: 0, slope: 0, curvature: 0 };

  const classification = classify({
    level: currentValues.level,
    slope: currentValues.slope,
    curvature: currentValues.curvature,
    levelHistory: levelHist,
    slopeHistory: slopeHist,
    curvatureHistory: curvHist,
  });

  return { components, classification, currentValues, history };
}
