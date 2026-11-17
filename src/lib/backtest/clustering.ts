// ============================================================
// QuantForge – Trade Clustering (K-Means from scratch)
//
// For each trade we extract a feature vector:
//   • R-multiple (netPnl / assumed risk)
//   • hold time (holdingBars)
//   • entry hour
//   • day of week
//   • direction (long=1 / short=0)
//   • instrument (deterministic hash → [0, 1))
//   • ATR at entry (looked up from the symbol's bar series)
//   • RSI at entry (looked up from the symbol's bar series)
//
// We then run a hand-rolled k-means clustering (k=4 by default) with
// k-means++ initialization, z-score normalization, and a deterministic
// seed so the same input always produces the same clusters.
//
// For each cluster we report: size, centroid (de-normalized back to
// original units for readability), avg R-multiple, win rate, total P&L,
// and the 3 dominant features that distinguish it from the overall mean.
//
// NO external ML library is used — the implementation is fully self-contained.
// ============================================================

import type { Trade, OHLCVBar } from '@/lib/backtest/types';
import { getSymbolData } from '@/lib/backtest/data';
import { rsi as rsiCalc, atr as atrCalc, isValid } from '@/lib/indicators';

// ── Public types ─────────────────────────────────────────────

export interface TradeClusterCentroid {
  rMultiple: number;
  holdTime: number;
  entryHour: number;
  dayOfWeek: number;
  direction: number;
  instrument: number;
  atrAtEntry: number;
  rsiAtEntry: number;
}

export interface TradeCluster {
  id: number;
  size: number;
  centroid: TradeClusterCentroid;
  /** Average R-multiple of trades in this cluster. */
  avgR: number;
  /** Fraction of trades in this cluster that were winning (netPnl > 0). */
  winRate: number;
  /** Total realized P&L across trades in this cluster. */
  pnl: number;
  /** Top 3 features that distinguish this cluster from the overall mean. */
  dominantFeatures: { name: string; value: number }[];
}

export interface TradeClusterResult {
  clusters: TradeCluster[];
  summary: string;
  /** Number of trades clustered. */
  totalTrades: number;
  /** Number of clusters used. */
  k: number;
  /** Number of iterations until convergence. */
  iterations: number;
}

// ── Feature definitions ───────────────────────────────────────

interface FeatureVector {
  rMultiple: number;
  holdTime: number;
  entryHour: number;
  dayOfWeek: number;
  direction: number;
  instrument: number;
  atrAtEntry: number;
  rsiAtEntry: number;
}

const FEATURE_KEYS: (keyof FeatureVector)[] = [
  'rMultiple',
  'holdTime',
  'entryHour',
  'dayOfWeek',
  'direction',
  'instrument',
  'atrAtEntry',
  'rsiAtEntry',
];

// ── Helpers ──────────────────────────────────────────────────

function mean(arr: number[]): number {
  if (arr.length === 0) return 0;
  return arr.reduce((s, v) => s + v, 0) / arr.length;
}

/** Deterministic string → [0, 1) hash so each instrument gets a stable numeric value. */
function stringHash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  }
  return ((h >>> 0) % 1000) / 1000;
}

// ── Per-symbol indicator cache (ATR + RSI lookup at trade entry date) ──

interface SymbolIndicators {
  byDate: Map<string, { rsi: number; atr: number }>;
}

const symbolIndicatorCache = new Map<string, SymbolIndicators>();

function getSymbolIndicators(symbol: string): SymbolIndicators {
  const cached = symbolIndicatorCache.get(symbol);
  if (cached) return cached;
  const bars: OHLCVBar[] = getSymbolData(symbol, 400, '1d');
  const closes = bars.map((b) => b.close);
  const rsiArr = rsiCalc(closes, 14);
  const atrArr = atrCalc(bars, 14);
  const byDate = new Map<string, { rsi: number; atr: number }>();
  bars.forEach((b, i) => {
    byDate.set(b.date, {
      rsi: isValid(rsiArr[i]) ? rsiArr[i] : 50,
      atr: isValid(atrArr[i]) ? atrArr[i] : 0,
    });
  });
  const result: SymbolIndicators = { byDate };
  symbolIndicatorCache.set(symbol, result);
  return result;
}

function lookupEntryIndicator(
  symbol: string,
  entryDate: string,
): { rsi: number; atr: number } {
  let ctx: SymbolIndicators;
  try {
    ctx = getSymbolIndicators(symbol);
  } catch {
    return { rsi: 50, atr: 0 };
  }
  if (ctx.byDate.has(entryDate)) return ctx.byDate.get(entryDate)!;
  // Try date-only portion (handles intraday trade dates).
  const datePart = entryDate.split(' ')[0];
  if (ctx.byDate.has(datePart)) return ctx.byDate.get(datePart)!;
  return { rsi: 50, atr: 0 };
}

function extractFeatures(trades: Trade[]): FeatureVector[] {
  return trades.map((t) => {
    const d = new Date(t.entryDate);
    const ind = lookupEntryIndicator(t.symbol, t.entryDate);
    // R-multiple proxy: netPnl / notional $1000 risk (1% of $100k default
    // capital). The actual risk-per-trade is rarely stored on the Trade
    // itself — we use a constant denominator so R is comparable across
    // trades with different sizing, and only the relative magnitude
    // matters for clustering.
    const rMultiple = t.netPnl / 1000;
    return {
      rMultiple,
      holdTime: t.holdingBars,
      entryHour: isNaN(d.getTime()) ? 0 : d.getHours(),
      dayOfWeek: isNaN(d.getTime()) ? 0 : d.getDay(),
      direction: t.direction === 'long' ? 1 : 0,
      instrument: stringHash(t.symbol),
      atrAtEntry: ind.atr,
      rsiAtEntry: ind.rsi,
    };
  });
}

// Normalize features to zero mean / unit variance so each dimension
// contributes equally to the Euclidean distance k-means uses.
function normalize(features: FeatureVector[]): {
  normalized: number[][];
  means: Record<keyof FeatureVector, number>;
  stds: Record<keyof FeatureVector, number>;
} {
  const means = {} as Record<keyof FeatureVector, number>;
  const stds = {} as Record<keyof FeatureVector, number>;
  for (const key of FEATURE_KEYS) {
    const vals = features.map((f) => f[key]);
    const m = mean(vals);
    const variance = mean(vals.map((v) => (v - m) * (v - m)));
    const s = Math.sqrt(variance);
    means[key] = m;
    stds[key] = s > 1e-9 ? s : 1; // Guard against zero-variance features.
  }
  const normalized = features.map((f) =>
    FEATURE_KEYS.map((key) => (f[key] - means[key]) / stds[key]),
  );
  return { normalized, means, stds };
}

function distance(a: number[], b: number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    sum += d * d;
  }
  return Math.sqrt(sum);
}

// ── K-means from scratch (with k-means++ initialization) ─────

/**
 * Run k-means clustering on a set of feature vectors.
 *
 * Returns cluster assignments (one per input point) and the final centroids.
 *
 * Implementation notes:
 *   • k-means++ initialization gives stable, well-spread starting centroids.
 *   • A seeded PRNG (mulberry32) makes the result deterministic.
 *   • The loop stops early when no point changes cluster (convergence) or
 *     after `maxIter` iterations.
 *   • Empty clusters are left at their previous position.
 */
function kMeans(
  points: number[][],
  k: number,
  maxIter: number = 100,
  seed: number = 42,
): { assignments: number[]; centroids: number[][]; iterations: number } {
  const n = points.length;
  if (n === 0) return { assignments: [], centroids: [], iterations: 0 };
  if (k <= 1 || n <= k) {
    // Trivial case: one cluster containing everything.
    const dim = points[0].length;
    const centroid = points
      .reduce(
        (acc, p) => acc.map((v, i) => v + p[i]),
        new Array(dim).fill(0),
      )
      .map((v) => v / n);
    return {
      assignments: new Array(n).fill(0),
      centroids: [centroid],
      iterations: 1,
    };
  }

  // Seeded PRNG (mulberry32) so cluster results are reproducible.
  let rngState = seed >>> 0;
  const rng = (): number => {
    rngState = (rngState + 0x6d2b79f5) | 0;
    let t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  // K-means++ initialization.
  const centroids: number[][] = [];
  const firstIdx = Math.floor(rng() * n);
  centroids.push([...points[firstIdx]]);
  while (centroids.length < k) {
    // Probability ∝ squared distance to nearest existing centroid.
    const dists = points.map((p) => {
      let min = Infinity;
      for (const c of centroids) {
        const d = distance(p, c);
        if (d < min) min = d;
      }
      return min * min;
    });
    const total = dists.reduce((s, d) => s + d, 0);
    if (total <= 0) {
      // All points identical to existing centroids — pick a random duplicate.
      centroids.push([...points[Math.floor(rng() * n)]]);
      continue;
    }
    const target = rng() * total;
    let cum = 0;
    let chosen = 0;
    for (let i = 0; i < n; i++) {
      cum += dists[i];
      if (cum >= target) {
        chosen = i;
        break;
      }
    }
    centroids.push([...points[chosen]]);
  }

  const assignments = new Array<number>(n).fill(-1);
  const dim = points[0].length;
  let iterations = 0;
  let changed = true;
  while (changed && iterations < maxIter) {
    iterations++;
    changed = false;

    // Assignment step: each point goes to its nearest centroid.
    for (let i = 0; i < n; i++) {
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let c = 0; c < k; c++) {
        const d = distance(points[i], centroids[c]);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = c;
        }
      }
      if (assignments[i] !== bestIdx) {
        assignments[i] = bestIdx;
        changed = true;
      }
    }

    // Update step: each centroid becomes the mean of its assigned points.
    const sums: number[][] = Array.from({ length: k }, () =>
      new Array(dim).fill(0),
    );
    const counts = new Array<number>(k).fill(0);
    for (let i = 0; i < n; i++) {
      const c = assignments[i];
      counts[c]++;
      for (let d = 0; d < dim; d++) sums[c][d] += points[i][d];
    }
    for (let c = 0; c < k; c++) {
      if (counts[c] > 0) {
        for (let d = 0; d < dim; d++) {
          centroids[c][d] = sums[c][d] / counts[c];
        }
      }
      // Empty cluster: leave the centroid where it was.
    }
  }

  return { assignments, centroids, iterations };
}

// ── Main entry point ─────────────────────────────────────────

/**
 * Cluster trades using k-means (k=4 by default).
 *
 * The function is fully self-contained — no external ML library is used.
 * Features are z-score normalized before clustering so each dimension
 * contributes equally to the Euclidean distance metric. After clustering,
 * centroids are de-normalized back to original units for readability.
 */
export function clusterTrades(
  trades: Trade[],
  options: { k?: number; maxIter?: number; seed?: number } = {},
): TradeClusterResult {
  const k = options.k ?? 4;
  const maxIter = options.maxIter ?? 100;
  const seed = options.seed ?? 42;

  if (!trades || trades.length === 0) {
    return {
      clusters: [],
      summary: 'No trades to cluster.',
      totalTrades: 0,
      k,
      iterations: 0,
    };
  }

  const features = extractFeatures(trades);
  const { normalized, means, stds } = normalize(features);
  const { assignments, centroids, iterations } = kMeans(
    normalized,
    k,
    maxIter,
    seed,
  );

  // Overall mean for dominant-features detection.
  const overallMean = FEATURE_KEYS.reduce((acc, key) => {
    acc[key] = means[key];
    return acc;
  }, {} as Record<keyof FeatureVector, number>);

  const clusters: TradeCluster[] = [];
  for (let c = 0; c < centroids.length; c++) {
    const indices = assignments
      .map((a, i) => (a === c ? i : -1))
      .filter((i) => i >= 0);
    if (indices.length === 0) continue;

    const clusterTradesList = indices.map((i) => trades[i]);
    const clusterFeatures = indices.map((i) => features[i]);
    const rMultiples = clusterFeatures.map((f) => f.rMultiple);
    const pnl = clusterTradesList.reduce((s, t) => s + t.netPnl, 0);
    const winRate =
      clusterTradesList.length > 0
        ? clusterTradesList.filter((t) => t.netPnl > 0).length /
          clusterTradesList.length
        : 0;
    const avgR = mean(rMultiples);

    // De-normalize centroid back to original units.
    const centroid: TradeClusterCentroid = {
      rMultiple:
        centroids[c][FEATURE_KEYS.indexOf('rMultiple')] * stds.rMultiple +
        means.rMultiple,
      holdTime:
        centroids[c][FEATURE_KEYS.indexOf('holdTime')] * stds.holdTime +
        means.holdTime,
      entryHour:
        centroids[c][FEATURE_KEYS.indexOf('entryHour')] * stds.entryHour +
        means.entryHour,
      dayOfWeek:
        centroids[c][FEATURE_KEYS.indexOf('dayOfWeek')] * stds.dayOfWeek +
        means.dayOfWeek,
      direction:
        centroids[c][FEATURE_KEYS.indexOf('direction')] * stds.direction +
        means.direction,
      instrument:
        centroids[c][FEATURE_KEYS.indexOf('instrument')] * stds.instrument +
        means.instrument,
      atrAtEntry:
        centroids[c][FEATURE_KEYS.indexOf('atrAtEntry')] * stds.atrAtEntry +
        means.atrAtEntry,
      rsiAtEntry:
        centroids[c][FEATURE_KEYS.indexOf('rsiAtEntry')] * stds.rsiAtEntry +
        means.rsiAtEntry,
    };

    // Dominant features: where the centroid differs most from the overall
    // mean, in standard-deviation units.
    const diffs: { name: string; value: number }[] = FEATURE_KEYS.map((key) => {
      const std = stds[key] > 1e-9 ? stds[key] : 1;
      const diff = (centroid[key] - overallMean[key]) / std;
      return { name: key, value: diff };
    });
    diffs.sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
    const dominantFeatures = diffs.slice(0, 3).map((d) => ({
      name: d.name,
      value: d.value,
    }));

    clusters.push({
      id: c,
      size: indices.length,
      centroid,
      avgR,
      winRate,
      pnl,
      dominantFeatures,
    });
  }

  // Largest cluster first for readability.
  clusters.sort((a, b) => b.size - a.size);

  const summaryParts: string[] = [];
  summaryParts.push(
    `Clustered ${trades.length} trades into ${clusters.length} groups (k=${k}, ${iterations} iterations).`,
  );
  const topCluster = clusters[0];
  if (topCluster) {
    summaryParts.push(
      `Largest cluster #${topCluster.id}: ${topCluster.size} trades, win rate ${(topCluster.winRate * 100).toFixed(1)}%, P&L $${topCluster.pnl.toFixed(0)}.`,
    );
  }
  const profitable = clusters.filter((c) => c.pnl > 0).length;
  summaryParts.push(
    `${profitable}/${clusters.length} cluster(s) are profitable.`,
  );

  return {
    clusters,
    summary: summaryParts.join(' '),
    totalTrades: trades.length,
    k,
    iterations,
  };
}

/** Test/helper: clear the per-symbol indicator cache. */
export function clearClusterCache(): void {
  symbolIndicatorCache.clear();
}
