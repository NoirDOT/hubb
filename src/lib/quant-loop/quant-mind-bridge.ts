// ─────────────────────────────────────────────────────────────────────────────
// quant-loop/quant-mind-bridge.ts — Bridge QuantLoop ↔ QuantMind.
//
// The primary integration point between QuantMind's AI-driven market intelligence
// and QuantLoop's hypothesis generation. QuantMind surfaces high-confidence
// research ideas (QmIdea rows) that haven't yet been tested by the loop.
//
// Flow:
//   QuantMind (ideas) → quant-mind-bridge → research-agent (prompt enrichment)
//
// This is the key "bridge" the user asked about: QuantLoop gets its research
// ideas FROM QuantMind. Without this, the loop generates hypotheses in a vacuum.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db";
import type { MechanismFamily, RegimeLabel } from "./types";

// ── Types ───────────────────────────────────────────────────────────────────

export interface QuantMindIdea {
  id: string;
  title: string;
  description: string;
  ideaType: string;
  confidence: number;
  complexity: string;
  timeHorizon: string;
  assetClasses: string[];
  keyIndicators: string[];
  entryConditions: string[];
  exitConditions: string[];
  riskConsiderations: string[];
  backtestStatus: string;
  sourceUrl: string;
  sourceTitle: string;
  /** Inferred mechanism family from ideaType / keyIndicators */
  inferredFamily: MechanismFamily;
  /** Has this idea already been used as source for a QlHypothesis? */
  alreadyUsedInLoop: boolean;
}

export interface BridgeResult {
  ideas: QuantMindIdea[];
  totalAvailable: number;
  filteredBy: {
    minConfidence: number;
    regimeLabel: RegimeLabel | null;
    targetFamily: MechanismFamily | null;
    excludeUsed: boolean;
  };
}

// ── Idea type → Mechanism family mapping ────────────────────────────────────
//
// QuantMind's ideaType taxonomy doesn't directly map to QuantLoop's mechanism
// families. We do a best-effort mapping here so the Thompson sampler can
// prioritize families that have fresh ideas from QuantMind.

const IDEA_TYPE_TO_FAMILY: Record<string, MechanismFamily> = {
  momentum: "momentum",
  trend_following: "trend",
  trend: "trend",
  mean_reversion: "mean_reversion",
  reversion: "mean_reversion",
  breakout: "breakout",
  carry: "carry",
  reversal: "reversal",
  stat_arb: "stat_arb",
  statistical: "stat_arb",
  liquidity: "liquidity",
  macro: "carry",
  sentiment: "reversal",
  ict: "breakout",
  ict_concept: "breakout",
  ict_model: "trend",
  pattern: "breakout",
  seasonal: "carry",
};

/**
 * Infer the mechanism family from an idea's type and indicators.
 */
function inferFamily(ideaType: string, keyIndicators: string[]): MechanismFamily {
  // 1. Direct mapping from ideaType
  const lower = ideaType.toLowerCase().replace(/\s+/g, "_");
  if (IDEA_TYPE_TO_FAMILY[lower]) {
    return IDEA_TYPE_TO_FAMILY[lower];
  }

  // 2. Heuristic from key indicators
  const indicators = keyIndicators.map((k) => k.toLowerCase()).join(" ");
  if (indicators.includes("ema") || indicators.includes("trend") || indicators.includes("moving_avg")) return "trend";
  if (indicators.includes("rsi") || indicators.includes("reversion") || indicators.includes("bollinger")) return "mean_reversion";
  if (indicators.includes("momentum") || indicators.includes("roc")) return "momentum";
  if (indicators.includes("breakout") || indicators.includes("range") || indicators.includes("donchian")) return "breakout";
  if (indicators.includes("carry") || indicators.includes("yield") || indicators.includes("swap")) return "carry";
  if (indicators.includes("volume") || indicators.includes("liquidity") || indicators.includes("spread")) return "liquidity";
  if (indicators.includes("correlation") || indicators.includes("cointegration") || indicators.includes("pair")) return "stat_arb";

  // 3. Default
  return "default";
}

// ── Public API ──────────────────────────────────────────────────────────────

/**
 * Fetch fresh, high-confidence ideas from QuantMind that haven't been
 * consumed by the loop yet.
 *
 * This is the main entry point called by research-agent.ts to enrich
 * the hypothesis generation prompt with real QuantMind research.
 *
 * @param minConfidence Minimum confidence threshold (0-1). Default 0.6.
 * @param regimeLabel Optional regime filter — only ideas relevant to this regime.
 * @param targetFamily Optional family filter — only ideas mapping to this family.
 * @param limit Max ideas to return. Default 10.
 * @param excludeUsed If true, exclude ideas already used as sourceIdeaId. Default true.
 */
// Regime-relevant keyword map — used to downweight ideas that don't match
// the current regime. We downweight (NOT exclude) so the LLM still sees them
// but ranked lower. Hard exclusion would starve the loop in regime transitions.
const REGIME_KEYWORDS: Record<RegimeLabel, string[]> = {
  RISK_ON: ["trend", "momentum", "breakout", "growth", "risk_on", "expansion", "bull"],
  RISK_OFF: ["safe", "defensive", "carry", "yield", "risk_off", "flight", "haven", "contraction", "bear"],
  NEUTRAL: [], // neutral = no downweighting
  ANY: [], // ANY = no downweighting (covered by all regimes)
};

// Default stale-idea decay window (days). Ideas older than this get progressively
// downweighted (0.7 floor) so a 6-month-old idea doesn't outrank a fresh one.
const STALE_DECAY_DAYS = 90;
const STALE_DECAY_FLOOR = 0.7;

// Regime-mismatch downweight multiplier — applied to effectiveConfidence when
// the idea's text doesn't mention any regime-relevant keywords.
const REGIME_MISMATCH_MULTIPLIER = 0.5;

// How old an idea's prior failure can be (in days) before we allow retry in a
// different regime. Within this window, failed ideas are excluded permanently
// from any regime to avoid tight retry loops. After it, they're eligible again.
const FAILED_IDEA_RETRY_BLOCK_DAYS = 7;

export async function getFreshIdeas(opts: {
  minConfidence?: number;
  regimeLabel?: RegimeLabel | null;
  targetFamily?: MechanismFamily | null;
  limit?: number;
  excludeUsed?: boolean;
} = {}): Promise<BridgeResult> {
  const minConfidence = opts.minConfidence ?? 0.6;
  const limit = opts.limit ?? 10;
  const excludeUsed = opts.excludeUsed ?? true;

  // 1. Fetch QmIdea rows above the confidence threshold
  const ideas = await db.qmIdea.findMany({
    where: {
      confidence: { gte: minConfidence },
      // Exclude ideas that have already PASSED — they've graduated, no need to retry.
      backtestStatus: { not: "passed" },
    },
    orderBy: [
      { confidence: "desc" },
      { createdAt: "desc" },
    ],
    take: limit * 3, // over-fetch, we'll filter + re-rank below
  });

  // 2. Build a REGIME-AWARE excludeUsed set.
  //    - Ideas that have EVER PASSED in any regime → excluded permanently.
  //    - Ideas that FAILED in the SAME regime as opts.regimeLabel within the
  //      retry-block window → excluded for this call.
  //    - Ideas that FAILED in a DIFFERENT regime → eligible (they may work here).
  //    - Ideas that FAILED > FAILED_IDEA_RETRY_BLOCK_DAYS ago in any regime → eligible.
  let passedIdeaIds: Set<string> = new Set();
  let recentlyFailedInThisRegime: Set<string> = new Set();
  if (excludeUsed) {
    const cutoff = new Date(Date.now() - FAILED_IDEA_RETRY_BLOCK_DAYS * 24 * 60 * 60 * 1000);
    const usedRows = await db.qlHypothesis.findMany({
      where: {
        sourceIdeaId: { not: null },
        // Only consider hypotheses with a known outcome (not "pending")
        status: { in: ["passed", "failed", "validated", "rejected"] },
      },
      select: {
        sourceIdeaId: true,
        status: true,
        regimeTags: true,
        createdAt: true,
      },
    });
    for (const r of usedRows) {
      if (!r.sourceIdeaId) continue;
      if (r.status === "passed" || r.status === "validated") {
        passedIdeaIds.add(r.sourceIdeaId);
        continue;
      }
      // Failed/rejected — only block retry if same regime AND recent
      if (opts.regimeLabel && r.createdAt >= cutoff) {
        const tags = (r.regimeTags ?? "").toLowerCase();
        if (tags.includes(opts.regimeLabel.toLowerCase())) {
          recentlyFailedInThisRegime.add(r.sourceIdeaId);
        }
      }
    }
  }

  // 3. Convert to QuantMindIdea + apply family filter + compute effectiveConfidence
  type ScoredIdea = QuantMindIdea & { effectiveConfidence: number };
  const scored: ScoredIdea[] = [];
  for (const idea of ideas) {
    // Skip ideas that have ever passed
    if (excludeUsed && passedIdeaIds.has(idea.id)) continue;
    // Skip ideas that recently failed in THIS regime
    if (excludeUsed && recentlyFailedInThisRegime.has(idea.id)) continue;

    // Parse JSON fields
    const assetClasses = safeParseArray(idea.assetClasses);
    const keyIndicators = safeParseArray(idea.keyIndicators);
    const entryConditions = safeParseArray(idea.entryConditions);
    const exitConditions = safeParseArray(idea.exitConditions);
    const riskConsiderations = safeParseArray(idea.riskConsiderations);

    // Infer mechanism family
    const inferredFamily = inferFamily(idea.ideaType, keyIndicators);

    // Apply family filter (hard filter — family mismatch is structural)
    if (opts.targetFamily && inferredFamily !== opts.targetFamily) continue;

    // Compute effectiveConfidence with TWO downweights:
    //   (a) regime mismatch → ×0.5 (idea still surfaces, but ranked lower)
    //   (b) staleness → linear decay from 1.0 at age=0 to 0.7 at age=STALE_DECAY_DAYS
    let effectiveConfidence = idea.confidence;

    if (opts.regimeLabel) {
      const text = `${idea.description} ${keyIndicators.join(" ")}`.toLowerCase();
      const keywords = REGIME_KEYWORDS[opts.regimeLabel] ?? [];
      if (keywords.length > 0 && !keywords.some((kw) => text.includes(kw))) {
        effectiveConfidence *= REGIME_MISMATCH_MULTIPLIER;
      }
    }

    const ageDays = (Date.now() - idea.createdAt.getTime()) / (24 * 60 * 60 * 1000);
    if (ageDays > 0) {
      const decay =
        1 - (1 - STALE_DECAY_FLOOR) * Math.min(1, ageDays / STALE_DECAY_DAYS);
      effectiveConfidence *= decay;
    }

    scored.push({
      id: idea.id,
      title: idea.title,
      description: idea.description,
      ideaType: idea.ideaType,
      confidence: idea.confidence,
      complexity: idea.complexity,
      timeHorizon: idea.timeHorizon,
      assetClasses,
      keyIndicators,
      entryConditions,
      exitConditions,
      riskConsiderations,
      backtestStatus: idea.backtestStatus,
      sourceUrl: idea.sourceUrl,
      sourceTitle: idea.sourceTitle,
      inferredFamily,
      alreadyUsedInLoop: passedIdeaIds.has(idea.id) || recentlyFailedInThisRegime.has(idea.id),
      effectiveConfidence,
    });
  }

  // 4. Re-sort by effectiveConfidence (so regime-matched + fresh ideas surface first)
  scored.sort((a, b) => b.effectiveConfidence - a.effectiveConfidence);

  // 5. Trim to limit
  const result: QuantMindIdea[] = scored.slice(0, limit).map(({ effectiveConfidence, ...rest }) => rest);

  return {
    ideas: result,
    totalAvailable: ideas.length,
    filteredBy: {
      minConfidence,
      regimeLabel: opts.regimeLabel ?? null,
      targetFamily: opts.targetFamily ?? null,
      excludeUsed,
    },
  };
}

/**
 * Get a single idea by ID (used when linking a hypothesis to its source idea).
 */
export async function getIdeaById(id: string): Promise<QuantMindIdea | null> {
  const idea = await db.qmIdea.findUnique({ where: { id } });
  if (!idea) return null;

  const keyIndicators = safeParseArray(idea.keyIndicators);
  return {
    id: idea.id,
    title: idea.title,
    description: idea.description,
    ideaType: idea.ideaType,
    confidence: idea.confidence,
    complexity: idea.complexity,
    timeHorizon: idea.timeHorizon,
    assetClasses: safeParseArray(idea.assetClasses),
    keyIndicators,
    entryConditions: safeParseArray(idea.entryConditions),
    exitConditions: safeParseArray(idea.exitConditions),
    riskConsiderations: safeParseArray(idea.riskConsiderations),
    backtestStatus: idea.backtestStatus,
    sourceUrl: idea.sourceUrl,
    sourceTitle: idea.sourceTitle,
    inferredFamily: inferFamily(idea.ideaType, keyIndicators),
    alreadyUsedInLoop: false, // not checked for single lookup
  };
}

/**
 * Count how many fresh ideas are available per mechanism family.
 * Useful for the Thompson sampler — families with more fresh ideas
 * should get higher exploration priority.
 */
export async function getIdeaCountByFamily(): Promise<Record<MechanismFamily, number>> {
  const result: Record<string, number> = {};
  const ideas = await db.qmIdea.findMany({
    where: { confidence: { gte: 0.5 } },
    select: { ideaType: true, keyIndicators: true },
  });

  for (const idea of ideas) {
    const indicators = safeParseArray(idea.keyIndicators);
    const family = inferFamily(idea.ideaType, indicators);
    result[family] = (result[family] ?? 0) + 1;
  }

  return result as Record<MechanismFamily, number>;
}

// ── Helpers ─────────────────────────────────────────────────────────────────

function safeParseArray(json: string | null): string[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
