// ─── Intermarket Correlation Heatmap ─────────────────────────────────────────
//
// Computes the Pearson correlation matrix across a curated set of "risk tone"
// macro assets (real yields, DXY, gold, WTI crude, VIX, S&P 500). The
// correlation is computed from daily returns over the lookback period.
//
// We also surface a stability matrix — the standard deviation of overlapping
// rolling 30-day correlations across the lookback window. A pair with |corr| = 0.8
// but stability = 0.4 is a *fragile* relationship; a pair with |corr| = 0.6
// and stability = 0.05 is a *reliable* one.
//
// Asset key mapping (the function accepts canonical short keys and resolves
// them to the correct Yahoo ticker or FRED series ID):
//
//   "real_yield" → FRED DFII10  (10-yr Treasury Inflation-Indexed yield)
//   "dxy"        → DX-Y.NYB     (US Dollar Index futures)
//   "gold"       → GC=F         (COMEX gold futures)
//   "wti"        → CL=F         (NYMEX WTI crude futures)
//   "vix"        → ^VIX         (CBOE Volatility Index)
//   "spx"        → ^GSPC        (S&P 500 cash index)
//
// The function returns:
//   { assets, matrix, labels, significant, strength, stability, n }
//
//   • matrix[i][j]      = Pearson correlation between asset i and asset j
//                         over the full lookback period (daily returns).
//   • significant[i][j] = |corr| > 0.7 (the "strong" threshold).
//   • strength[i][j]   = "strong" | "moderate" | "weak" per the spec tiers.
//   • stability[i][j]  = std dev of rolling 30-day correlations across the
//                         lookback window (lower = more stable relationship).
//   • n                 = number of daily observations used.
//
// The function never throws — failed asset fetches are dropped from the
// matrix, and if ALL assets fail to fetch, an empty result is returned.

import { fetchYahooCandles } from "./yahoo-fetch";
import { fetchFredSeries } from "./fred";

// ── Public types ────────────────────────────────────────────────────────────

export type CorrelationStrength = "strong" | "moderate" | "weak";

export interface CorrelationMatrix {
  /** Canonical asset keys (in the order they appear in the matrix). */
  assets: string[];
  /** Human-readable asset labels (parallel to `assets`). */
  labels: string[];
  /** NxN Pearson correlation matrix over the lookback period. */
  matrix: number[][];
  /** NxN boolean matrix — true when |corr| > 0.7 (the "strong" tier). */
  significant: boolean[][];
  /** NxN tier classification ("strong" | "moderate" | "weak"). */
  strength: CorrelationStrength[][];
  /** NxN stability — std dev of rolling 30-day correlations. */
  stability: number[][];
  /** Number of daily return observations used. */
  n: number;
}

// ── Asset definitions ───────────────────────────────────────────────────────

interface AssetDef {
  key: string;
  label: string;
  source: "yahoo" | "fred";
  /** Yahoo ticker or FRED series ID. */
  identifier: string;
}

const ASSET_REGISTRY: Record<string, AssetDef> = {
  real_yield: {
    key: "real_yield",
    label: "Real Yield (10Y TIPS)",
    source: "fred",
    identifier: "DFII10",
  },
  dxy: {
    key: "dxy",
    label: "US Dollar Index (DXY)",
    source: "yahoo",
    identifier: "DX-Y.NYB",
  },
  gold: {
    key: "gold",
    label: "Gold (GC=F)",
    source: "yahoo",
    identifier: "GC=F",
  },
  wti: {
    key: "wti",
    label: "WTI Crude (CL=F)",
    source: "yahoo",
    identifier: "CL=F",
  },
  vix: {
    key: "vix",
    label: "VIX",
    source: "yahoo",
    identifier: "^VIX",
  },
  spx: {
    key: "spx",
    label: "S&P 500",
    source: "yahoo",
    identifier: "^GSPC",
  },
};

export const DEFAULT_INTERMARKET_ASSETS = [
  "real_yield",
  "dxy",
  "gold",
  "wti",
  "vix",
  "spx",
];

// ── Internal helpers ───────────────────────────────────────────────────────

interface DailyClose {
  date: string; // YYYY-MM-DD
  close: number;
}

function strengthOf(corr: number): CorrelationStrength {
  const a = Math.abs(corr);
  if (a > 0.7) return "strong";
  if (a >= 0.4) return "moderate";
  return "weak";
}

/**
 * Pearson correlation between two equal-length arrays.
 * Returns 0 when either array has zero variance (the correlation is undefined).
 */
export function pearsonCorrelation(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  if (n < 2) return 0;
  let sa = 0;
  let sb = 0;
  for (let i = 0; i < n; i++) {
    sa += a[i];
    sb += b[i];
  }
  const ma = sa / n;
  const mb = sb / n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    const xa = a[i] - ma;
    const xb = b[i] - mb;
    num += xa * xb;
    da += xa * xa;
    db += xb * xb;
  }
  if (da === 0 || db === 0) return 0;
  const denom = Math.sqrt(da * db);
  return num / denom;
}

/** Sample standard deviation. */
function stdDev(values: number[]): number {
  if (values.length < 2) return 0;
  const m = values.reduce((s, v) => s + v, 0) / values.length;
  const variance =
    values.reduce((s, v) => s + (v - m) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance);
}

/**
 * Compute daily log-returns from a close-price series. We use log-returns
 * because they're additive — which gives Pearson a more meaningful "co-
 * movement" interpretation across assets with very different volatilities
 * (VIX vs S&P for example).
 */
function dailyReturns(prices: DailyClose[]): number[] {
  const returns: number[] = [];
  for (let i = 1; i < prices.length; i++) {
    const prev = prices[i - 1].close;
    const curr = prices[i].close;
    if (prev > 0 && curr > 0 && Number.isFinite(prev) && Number.isFinite(curr)) {
      returns.push(Math.log(curr / prev));
    }
  }
  return returns;
}

/** Align two return series by date — only keeps dates present in both. */
function alignByDate(
  a: DailyClose[],
  b: DailyClose[]
): { a: number[]; b: number[] } {
  const map = new Map<string, number>();
  for (const p of a) map.set(p.date, p.close);
  const out: { a: number[]; b: number[] } = { a: [], b: [] };
  // Walk b and keep only the dates that exist in a, in b's order.
  // We need to compute returns inside the aligned set so the return-pair
  // indices correspond.
  const aligned: { date: string; aClose: number; bClose: number }[] = [];
  for (const p of b) {
    const ac = map.get(p.date);
    if (ac != null) aligned.push({ date: p.date, aClose: ac, bClose: p.close });
  }
  for (let i = 1; i < aligned.length; i++) {
    const prev = aligned[i - 1];
    const curr = aligned[i];
    if (prev.aClose > 0 && prev.bClose > 0 && curr.aClose > 0 && curr.bClose > 0) {
      out.a.push(Math.log(curr.aClose / prev.aClose));
      out.b.push(Math.log(curr.bClose / prev.bClose));
    }
  }
  return out;
}

// ── Price fetcher ───────────────────────────────────────────────────────────

async function fetchDailyCloses(
  def: AssetDef,
  lookbackDays: number
): Promise<DailyClose[]> {
  // Pad the request window by 7 days on each side so we still get a full
  // `lookbackDays` of returns after weekend/holiday gaps align across assets.
  const period2 = new Date();
  const period1 = new Date(period2.getTime() - (lookbackDays + 7) * 86400000);

  if (def.source === "yahoo") {
    const candles = await fetchYahooCandles(def.identifier, {
      period1,
      period2,
      interval: "1d",
    });
    return candles
      .filter((c) => Number.isFinite(c.close) && c.close > 0)
      .map((c) => ({
        date: new Date(c.timestamp * 1000).toISOString().slice(0, 10),
        close: c.close,
      }));
  }

  // FRED series — fetch ~lookbackDays of daily observations.
  const obsStart = period1.toISOString().slice(0, 10);
  const series = await fetchFredSeries(def.identifier, {
    observationStart: obsStart,
  });
  return series
    .filter((o) => Number.isFinite(o.value))
    .map((o) => ({ date: o.date, close: o.value }));
}

// ── Public function ─────────────────────────────────────────────────────────

/**
 * Compute the Pearson correlation matrix across the requested asset set over
 * the last `lookbackDays` calendar days. Also computes a stability matrix
 * (std dev of rolling 30-day correlations) — requires ≥ 60 days of history
 * to produce a meaningful value (otherwise returns 0 for every cell).
 *
 * Unknown asset keys are silently dropped. If every key is unknown or every
 * fetch fails, the function returns an empty CorrelationMatrix.
 */
export async function computeCorrelationMatrix(
  assets: string[],
  lookbackDays: number = 30
): Promise<CorrelationMatrix> {
  // Resolve asset keys → definitions. Drop unknowns.
  const defs = assets
    .map((a) => ASSET_REGISTRY[a])
    .filter((d): d is AssetDef => Boolean(d));

  if (defs.length === 0) {
    return {
      assets: [],
      labels: [],
      matrix: [],
      significant: [],
      strength: [],
      stability: [],
      n: 0,
    };
  }

  // Fetch all assets in parallel.
  const fetched = await Promise.all(
    defs.map(async (d) => ({ def: d, prices: await fetchDailyCloses(d, lookbackDays) }))
  );

  // Drop assets that returned no usable prices.
  const usable = fetched.filter((f) => f.prices.length >= 2);
  if (usable.length === 0) {
    return {
      assets: [],
      labels: [],
      matrix: [],
      significant: [],
      strength: [],
      stability: [],
      n: 0,
    };
  }

  // Find the longest aligned-return length across all pairs — we'll truncate
  // each pair's returns to the most recent N observations so the matrix is
  // comparable across pairs (different assets may have different publish
  // calendars; e.g. VIX vs gold).
  // Approach: compute pairwise aligned returns and truncate to the minimum
  // length across the matrix.

  const nAssets = usable.length;
  const matrix: number[][] = Array.from({ length: nAssets }, () =>
    new Array<number>(nAssets).fill(0)
  );
  const stability: number[][] = Array.from({ length: nAssets }, () =>
    new Array<number>(nAssets).fill(0)
  );

  let minN = Infinity;
  const alignedCache = new Map<string, { a: number[]; b: number[] }>();

  for (let i = 0; i < nAssets; i++) {
    for (let j = i; j < nAssets; j++) {
      if (i === j) {
        matrix[i][j] = 1;
        stability[i][j] = 0;
        continue;
      }
      const aligned = alignByDate(usable[i].prices, usable[j].prices);
      alignedCache.set(`${i}:${j}`, aligned);
      if (aligned.a.length < minN) minN = aligned.a.length;
      const corr = pearsonCorrelation(aligned.a, aligned.b);
      matrix[i][j] = corr;
      matrix[j][i] = corr;
    }
  }

  if (!Number.isFinite(minN)) minN = 0;

  // Stability: rolling 30-day correlations across the aligned return series.
  // Requires at least 60 observations (one full 30-day window + 1 step).
  for (let i = 0; i < nAssets; i++) {
    for (let j = i + 1; j < nAssets; j++) {
      const aligned = alignedCache.get(`${i}:${j}`);
      if (!aligned || aligned.a.length < 60) {
        stability[i][j] = 0;
        stability[j][i] = 0;
        continue;
      }
      const rollingCorrs: number[] = [];
      const ROLLING = 30;
      for (let k = ROLLING; k <= aligned.a.length; k++) {
        const aSlice = aligned.a.slice(k - ROLLING, k);
        const bSlice = aligned.b.slice(k - ROLLING, k);
        rollingCorrs.push(pearsonCorrelation(aSlice, bSlice));
      }
      const sd = stdDev(rollingCorrs);
      stability[i][j] = sd;
      stability[j][i] = sd;
    }
  }

  const significant: boolean[][] = matrix.map((row) =>
    row.map((v) => Math.abs(v) > 0.7)
  );
  const strength: CorrelationStrength[][] = matrix.map((row) =>
    row.map((v) => strengthOf(v))
  );

  return {
    assets: usable.map((u) => u.def.key),
    labels: usable.map((u) => u.def.label),
    matrix,
    significant,
    strength,
    stability,
    n: minN,
  };
}
