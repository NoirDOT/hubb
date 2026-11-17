// ─────────────────────────────────────────────────────────────────────────────
// quant-loop/performance-decay.ts — Walk-Forward Performance Decay
//
// For each hypothesis that has been tested across MULTIPLE cycles, tracks
// the out-of-sample Sharpe ratio across cycles and flags decay:
//
//   • Sharpe declined > 30% from first to most recent → "decaying"
//   • Sharpe declined > 50%                         → recommend "demote"
//   • Sharpe stable or improving                    → "healthy"
//
// Pure helpers (computeDecayScore, recommend) operate on an in-memory cycle
// result array so they can be unit-tested. The API route owns the DB reads
// (loads QlCycleRun rows) + writes (demotes a hypothesis by setting its
// status to "decayed").
// ─────────────────────────────────────────────────────────────────────────────

// ── Public types ────────────────────────────────────────────────────────────

export interface CycleResult {
  cycleNumber: number;
  hypothesisId: string | null;
  /** Hypothesis statement (or first 80 chars) — for display. */
  hypothesisName?: string | null;
  btSharpe: number | null;
  /** ISO timestamp of cycle start. Used to sort hypotheses chronologically. */
  startedAt?: string;
  regimeLabel?: string | null;
}

export type DecayStatus = "healthy" | "decaying" | "demoted";

export interface HypothesisDecay {
  id: string;
  name: string;
  /** Number of cycles this hypothesis was tested in. */
  cyclesTested: number;
  /** Sharpe at the FIRST cycle this hypothesis appeared in. */
  firstSharpe: number | null;
  /** Sharpe at the MOST RECENT cycle. */
  lastSharpe: number | null;
  /** Decline percentage (0 = no decay, 100 = total collapse, negative = improving). */
  decayPct: number;
  status: DecayStatus;
  recommendation: "keep" | "demote";
  /** List of (cycleNumber, sharpe) pairs in chronological order — for the UI
   *  to render a decay curve per hypothesis. */
  sharpeSeries: Array<{ cycleNumber: number; sharpe: number | null }>;
}

export interface DecayReport {
  /** Aggregate 0-100 score — 0 = loop is healthy, 100 = loop is collapsing.
   *  Weighted by (decaying × 1 + demoted × 2) / total hypotheses × 50. */
  decayScore: number;
  recommendation: "keep" | "demote";
  details: {
    hypotheses: HypothesisDecay[];
    totalHypotheses: number;
    healthyCount: number;
    decayingCount: number;
    demotedCount: number;
    /** Average decay across all multi-cycle hypotheses (NaN-safe). */
    averageDecayPct: number;
  };
  summary: string;
}

// ── Constants ────────────────────────────────────────────────────────────────

const DECAY_THRESHOLD_PCT = 30; // >30% decline → "decaying"
const DEMOTE_THRESHOLD_PCT = 50; // >50% decline → "demoted" / recommend demote

// ── Pure helpers (testable in isolation) ────────────────────────────────────

/**
 * Compute the decay percentage between two Sharpe values.
 *
 *   decayPct = (first - last) / |first| * 100
 *
 * Returns 0 when either value is null/undefined or when `first` is 0
 * (can't compute a percentage of zero). Negative values indicate
 * improvement (last > first).
 */
export function computeDecayPct(
  first: number | null,
  last: number | null,
): number {
  if (first === null || last === null) return 0;
  if (!Number.isFinite(first) || !Number.isFinite(last)) return 0;
  if (first === 0) return 0;
  return Number((((first - last) / Math.abs(first)) * 100).toFixed(1));
}

/**
 * Map a decay percentage to a status label.
 *
 *   • decayPct > DEMOTE_THRESHOLD_PCT → "demoted"
 *   • decayPct > DECAY_THRESHOLD_PCT  → "decaying"
 *   • decayPct ≤ DECAY_THRESHOLD_PCT  → "healthy"
 *
 * Negative decay (improvement) is "healthy".
 */
export function statusFromDecay(decayPct: number): DecayStatus {
  if (decayPct > DEMOTE_THRESHOLD_PCT) return "demoted";
  if (decayPct > DECAY_THRESHOLD_PCT) return "decaying";
  return "healthy";
}

/**
 * Group cycle results by hypothesisId, preserving chronological order, and
 * compute the per-hypothesis decay. Only hypotheses tested in 2+ cycles
 * are included — single-cycle hypotheses have no decay curve to evaluate.
 */
export function computeDecayScore(
  historicalCycles: CycleResult[],
): DecayReport {
  // ── Group by hypothesisId ────────────────────────────────────────────────
  const byHypothesis = new Map<
    string,
    { cycles: CycleResult[]; name: string }
  >();

  for (const cycle of historicalCycles) {
    if (!cycle.hypothesisId) continue; // cycle had no hypothesis
    if (cycle.btSharpe === null || cycle.btSharpe === undefined) continue;
    if (!Number.isFinite(cycle.btSharpe)) continue;

    const existing = byHypothesis.get(cycle.hypothesisId);
    if (existing) {
      existing.cycles.push(cycle);
      // Keep the first non-empty name we see
      if (!existing.name && cycle.hypothesisName) {
        existing.name = cycle.hypothesisName;
      }
    } else {
      byHypothesis.set(cycle.hypothesisId, {
        cycles: [cycle],
        name: cycle.hypothesisName ?? cycle.hypothesisId.slice(0, 12),
      });
    }
  }

  // ── Compute decay per hypothesis (only those with 2+ cycles) ────────────
  const hypotheses: HypothesisDecay[] = [];
  for (const [id, { cycles, name }] of byHypothesis) {
    if (cycles.length < 2) continue; // need at least 2 to compute a slope

    // Sort by cycleNumber ascending (chronological) — fallback to startedAt.
    const sorted = [...cycles].sort((a, b) => {
      if (a.cycleNumber !== b.cycleNumber) return a.cycleNumber - b.cycleNumber;
      const aT = a.startedAt ? new Date(a.startedAt).getTime() : 0;
      const bT = b.startedAt ? new Date(b.startedAt).getTime() : 0;
      return aT - bT;
    });

    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    const firstSharpe = first.btSharpe;
    const lastSharpe = last.btSharpe;
    const decayPct = computeDecayPct(firstSharpe, lastSharpe);
    const status = statusFromDecay(decayPct);
    const recommendation: "keep" | "demote" =
      status === "demoted" ? "demote" : "keep";

    hypotheses.push({
      id,
      name,
      cyclesTested: sorted.length,
      firstSharpe,
      lastSharpe,
      decayPct,
      status,
      recommendation,
      sharpeSeries: sorted.map((c) => ({
        cycleNumber: c.cycleNumber,
        sharpe: c.btSharpe,
      })),
    });
  }

  // Sort hypotheses by decayPct descending — worst decay first.
  hypotheses.sort((a, b) => b.decayPct - a.decayPct);

  // ── Aggregate decay score + summary ─────────────────────────────────────
  const totalHypotheses = hypotheses.length;
  const healthyCount = hypotheses.filter((h) => h.status === "healthy").length;
  const decayingCount = hypotheses.filter((h) => h.status === "decaying").length;
  const demotedCount = hypotheses.filter((h) => h.status === "demoted").length;

  // Weighted score: each decaying hypothesis contributes 1 unit, each
  // demoted contributes 2 units. Normalize to 0-100 by dividing by total
  // hypotheses × 2 (the max possible weight if every hypothesis were demoted).
  let decayScore = 0;
  if (totalHypotheses > 0) {
    const weighted = decayingCount * 1 + demotedCount * 2;
    const maxWeighted = totalHypotheses * 2;
    decayScore = Math.round((weighted / maxWeighted) * 100);
  }

  // Average decay — guard against empty list.
  const averageDecayPct =
    totalHypotheses > 0
      ? Number(
          (hypotheses.reduce((sum, h) => sum + h.decayPct, 0) / totalHypotheses).toFixed(1),
        )
      : 0;

  const overallRecommendation: "keep" | "demote" =
    demotedCount > 0 ? "demote" : "keep";

  // Human-readable summary
  let summary: string;
  if (totalHypotheses === 0) {
    summary =
      "No multi-cycle hypotheses found — the loop needs to run at least 2 cycles " +
      "with the same hypothesis before decay analysis is meaningful.";
  } else if (demotedCount > 0) {
    summary =
      `Loop health: ${demotedCount} of ${totalHypotheses} hypotheses have decayed ` +
      `>50% (recommend demotion). ${decayingCount} more show early decay (>30%). ` +
      `Average decay: ${averageDecayPct.toFixed(1)}%. Overall decay score: ${decayScore}/100.`;
  } else if (decayingCount > 0) {
    summary =
      `Loop health: ${decayingCount} of ${totalHypotheses} hypotheses show early ` +
      `decay (>30% Sharpe decline). No hypotheses need immediate demotion. ` +
      `Average decay: ${averageDecayPct.toFixed(1)}%. Overall decay score: ${decayScore}/100.`;
  } else {
    summary =
      `Loop health: all ${totalHypotheses} multi-cycle hypotheses are stable or ` +
      `improving. Average decay: ${averageDecayPct.toFixed(1)}%. ` +
      `Overall decay score: ${decayScore}/100.`;
  }

  return {
    decayScore,
    recommendation: overallRecommendation,
    details: {
      hypotheses,
      totalHypotheses,
      healthyCount,
      decayingCount,
      demotedCount,
      averageDecayPct,
    },
    summary,
  };
}
