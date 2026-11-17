// ─────────────────────────────────────────────────────────────────────────────
// quant-mind/factor-archetypes.ts — Vector Embeddings & Factor Clustering
//
// Defines six factor archetypes that broadly cover the trading-strategy
// universe. Each archetype has an id, name, description, keyword list, and a
// list of related concepts (the "vector" surface used for tag-overlap
// cosine similarity).
//
// Two pure helpers power the cluster-ideas API:
//
//   classifyIdeaToArchetype(idea)
//     Keyword-matches the idea's title/description/tags against each
//     archetype's keyword list AND computes a cosine-similarity score on
//     tag overlap. Returns the best archetype, a 0-1 confidence, and the
//     matched keywords.
//
//   deduplicateIdeas(ideas)
//     For each pair of ideas, computes a similarity score. Two ideas are
//     flagged as duplicates when:
//       • same archetype (after classification)
//       • tag-overlap Jaccard > 0.60
//       • same source domain (extracted from source_url)
//     Returns the de-duplicated list plus the flagged duplicate pairs.
//
// All functions are pure (no Prisma, no Next.js) so they can be unit-tested
// or invoked from any context. The API route owns the DB reads + writes.
// ─────────────────────────────────────────────────────────────────────────────

import type { QmTradingIdea } from "@/types/quant-mind";

// ── Archetype types ────────────────────────────────────────────────────────

export type ArchetypeId =
  | "volatility_momentum"
  | "liquidity_sweeps"
  | "carry"
  | "mean_reversion"
  | "breakout"
  | "macro_trend";

export interface FactorArchetype {
  id: ArchetypeId;
  name: string;
  description: string;
  /** Lowercase keyword surface used for case-insensitive substring matching. */
  keywords: string[];
  /** Canonical concepts that, when present in an idea's tag list, add to the
   *  cosine-similarity score against this archetype. */
  relatedConcepts: string[];
}

// ── The six factor archetypes ───────────────────────────────────────────────
//
// The keyword lists are deliberately broad — they cover both retail/trading-
// education vocabulary ("liquidity sweep", "stop run", "ICT") and the
// institutional/quant vocabulary ("vol-of-vol", "VIX roll", "FX carry basket")
// so the classifier works on whatever source domain the idea came from.

export const FACTOR_ARCHETYPES: FactorArchetype[] = [
  {
    id: "volatility_momentum",
    name: "Volatility Momentum",
    description:
      "Strategies that trade the direction or persistence of volatility itself — " +
      "vol-of-vol breakouts, VIX roll, ATR expansion, regime-of-volatility " +
      "transitions, and momentum that emerges from compressed→expanded regimes.",
    keywords: [
      "volatility", "vix", "atr", "vol-of-vol", "implied vol", "realized vol",
      "vol regime", "vol expansion", "vol contraction", "keltner", "bollinger width",
      "squezze", "squeeze", "regime switch", "garch", "var", "vol risk premium",
      "vrp", "term structure", "contango", "backwardation",
    ],
    relatedConcepts: [
      "volatility", "vix", "atr", "implied_vol", "realized_vol", "regime_switch",
      "vol_expansion", "garch", "vol_risk_premium",
    ],
  },
  {
    id: "liquidity_sweeps",
    name: "Liquidity Sweeps",
    description:
      "Strategies that trade stop runs and liquidity grabs — overnight high/low " +
      "sweeps, prior-day-high/low breaks that reverse, ICT-style judas swings, " +
      "and equal-highs/lows stop clusters.",
    keywords: [
      "liquidity", "sweep", "stop run", "stop hunt", "stop grab", "liquidity grab",
      "judas", "asian range", "asian high", "asian low", "pdh", "pdl",
      "prior day high", "prior day low", "session high", "session low",
      "equal highs", "equal lows", "ict", "smart money", "bsl", "ssl",
      "buy-side liquidity", "sell-side liquidity", "inducement",
    ],
    relatedConcepts: [
      "liquidity", "stop_run", "ict", "asian_range", "session_highs", "session_lows",
      "smart_money", "inducement", "stop_hunt",
    ],
  },
  {
    id: "carry",
    name: "Carry",
    description:
      "Yield-bearing strategies — FX carry baskets, swap-rate carry, dividend " +
      "carry, futures-roll carry, and yield-curve steepener/flattener trades.",
    keywords: [
      "carry", "yield", "swap", "funding rate", "roll yield", "dividend", "coupon",
      "interest rate differential", "ird", "funding", "basis", "steepener",
      "flattener", "curve", "duration", "convexity", "treasury", "bond carry",
      "fx carry", "positive carry", "negative carry",
    ],
    relatedConcepts: [
      "carry", "yield", "swap", "funding", "roll_yield", "dividend", "steepener",
      "flattener", "yield_curve",
    ],
  },
  {
    id: "mean_reversion",
    name: "Mean Reversion",
    description:
      "Strategies that fade extremes — RSI oversold/overbought, Bollinger band " +
      "touches, z-score reversion to the mean, pairs/stat-arb convergence, and " +
      "ORB fades.",
    keywords: [
      "mean reversion", "reversion", "revert", "rsi", "oversold", "overbought",
      "bollinger", "z-score", "z score", "zscore", "statistical", "stat arb",
      "pairs trading", "pairs", "cointegration", "convergence", "divergence",
      "revert to mean", "fade", "fading", "exhaustion", "orb fade",
    ],
    relatedConcepts: [
      "mean_reversion", "rsi", "oversold", "overbought", "bollinger", "z_score",
      "stat_arb", "pairs", "cointegration", "convergence",
    ],
  },
  {
    id: "breakout",
    name: "Breakout",
    description:
      "Strategies that trade the continuation of a range break — Donchian, ORB " +
      "breakouts, opening-range breakouts, volume thrust breakouts, and flag " +
      "continuations.",
    keywords: [
      "breakout", "break out", "donchian", "channel breakout", "opening range",
      "orb", "thrust", "range break", "consolidation break", "flag", "pennant",
      "continuation", "high break", "low break", "range expansion",
      "volume breakout", "momentum breakout",
    ],
    relatedConcepts: [
      "breakout", "donchian", "opening_range", "orb", "thrust", "continuation",
      "range_break", "momentum_breakout",
    ],
  },
  {
    id: "macro_trend",
    name: "Macro Trend",
    description:
      "Strategies that ride multi-week or multi-month macro trends — EMA cross " +
      "trend systems, MA crossovers, momentum factors on macro instruments " +
      "(gold, equity index, FX), and CTAs.",
    keywords: [
      "trend", "ema", "sma", "moving average", "ma cross", "crossover",
      "trend following", "macro", "cta", "momentum factor", "trend filter",
      "regime filter", "adx", "directional movement", "trend strength",
      "golden cross", "death cross", "supertrend", "macro trend",
      "long-term trend", "multi-week",
    ],
    relatedConcepts: [
      "trend", "ema", "sma", "moving_average", "crossover", "macro", "cta",
      "momentum_factor", "adx", "supertrend",
    ],
  },
];

const ARCHETYPE_BY_ID: Record<ArchetypeId, FactorArchetype> = FACTOR_ARCHETYPES.reduce(
  (acc, a) => {
    acc[a.id] = a;
    return acc;
  },
  {} as Record<ArchetypeId, FactorArchetype>,
);

export function getArchetypeById(id: ArchetypeId): FactorArchetype {
  return ARCHETYPE_BY_ID[id];
}

// ── Helpers ────────────────────────────────────────────────────────────────

/**
 * Lowercase, de-duplicate, and tokenize a tag list. Trims whitespace and
 * strips empty strings so two tag sets with the same entries in different
 * orders produce the same set.
 */
function normalizeTags(tags: string[] | undefined | null): string[] {
  if (!Array.isArray(tags)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of tags) {
    if (typeof t !== "string") continue;
    const norm = t.trim().toLowerCase();
    if (norm.length === 0) continue;
    if (seen.has(norm)) continue;
    seen.add(norm);
    out.push(norm);
  }
  return out;
}

/**
 * Cosine similarity between two sparse tag vectors. The tags are first
 * converted to set-membership vectors over the union of the two tag sets —
 * a 1 if the tag is present, 0 otherwise. Cosine similarity on a binary
 * vector reduces to |A ∩ B| / sqrt(|A| * |B|) which is exactly the
 * Otsuka / cosine-on-binary formulation.
 *
 * Returns 0 when either set is empty (the spec calls this out: "vector
 * embeddings" with no embedding model fall back to tag-overlap cosine).
 */
export function tagCosineSimilarity(a: string[], b: string[]): number {
  const setA = new Set(a.map((t) => t.toLowerCase()));
  const setB = new Set(b.map((t) => t.toLowerCase()));
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const t of setA) if (setB.has(t)) intersection++;
  if (intersection === 0) return 0;
  return intersection / Math.sqrt(setA.size * setB.size);
}

/**
 * Jaccard similarity — used for the deduplication threshold because it is
 * more aggressive than cosine when sets are very different sizes. Returns
 * |A ∩ B| / |A ∪ B|.
 */
export function tagJaccardSimilarity(a: string[], b: string[]): number {
  const setA = new Set(a.map((t) => t.toLowerCase()));
  const setB = new Set(b.map((t) => t.toLowerCase()));
  if (setA.size === 0 && setB.size === 0) return 0;
  let intersection = 0;
  for (const t of setA) if (setB.has(t)) intersection++;
  const union = setA.size + setB.size - intersection;
  if (union === 0) return 0;
  return intersection / union;
}

/**
 * Extract the source domain from a URL. Returns the bare hostname (no
 * scheme, no path) lowercased, or "" if the URL is malformed or absent.
 *
 * Two ideas are considered "same source domain" for dedup purposes when this
 * returns the same string.
 */
export function extractSourceDomain(url: string | undefined | null): string {
  if (!url || typeof url !== "string") return "";
  try {
    const u = new URL(url);
    return (u.hostname ?? "").toLowerCase().replace(/^www\./, "");
  } catch {
    // Not a valid URL — fall back to a heuristic: take everything before the
    // first "/" after stripping the scheme. If that fails, return the raw
    // value lowercased so identical malformed URLs still match each other.
    const stripped = url.replace(/^\w+:\/\//, "").split("/")[0];
    return (stripped || url).toLowerCase().replace(/^www\./, "");
  }
}

// ── Classification ──────────────────────────────────────────────────────────

export interface IdeaForClassification {
  title?: string;
  description?: string;
  tags?: string[];
}

export interface ClassificationResult {
  archetype: FactorArchetype;
  confidence: number;
  matchedKeywords: string[];
  /** Cosine similarity on the tag-overlap "vector" — surfaced for transparency. */
  tagSimilarity: number;
  /** Number of keyword hits found in the idea's title+description. */
  keywordHits: number;
}

/**
 * Classify a single idea into the closest matching factor archetype.
 *
 * The classifier blends two signals:
 *
 *   1. Keyword matching — count how many of each archetype's keywords appear
 *      in the title + description (case-insensitive substring). Each hit
 *      contributes 1.0 to the archetype's raw score.
 *
 *   2. Tag-overlap cosine — compute the cosine similarity between the idea's
 *      tag list and each archetype's `relatedConcepts` list. This is the
 *      "vector embedding" component — without a learned embedding model, we
 *      use tag overlap as the sparse vector and compute cosine directly.
 *
 * Final score = keywordHits + tagSimilarity. Confidence is the score
 * normalized so the best archetype always wins, with a floor of 0.55 when
 * only tag overlap fires (no keyword hits) and a ceiling of 1.0 when both
 * fire strongly.
 *
 * Falls back to "macro_trend" when no signal is present (the broadest
 * archetype — most ideas about markets are at least tangent to a trend).
 */
export function classifyIdeaToArchetype(
  idea: IdeaForClassification,
): ClassificationResult {
  const title = (idea.title ?? "").toLowerCase();
  const description = (idea.description ?? "").toLowerCase();
  const haystack = `${title} ${description}`;
  const ideaTags = normalizeTags(idea.tags);

  let bestArchetype: FactorArchetype = FACTOR_ARCHETYPES[5]; // macro_trend fallback
  let bestScore = 0;
  let bestKeywordHits = 0;
  let bestTagSimilarity = 0;
  let bestMatched: string[] = [];

  for (const archetype of FACTOR_ARCHETYPES) {
    const matchedKeywords: string[] = [];
    let hits = 0;
    for (const kw of archetype.keywords) {
      if (haystack.includes(kw)) {
        hits++;
        matchedKeywords.push(kw);
      }
    }

    const tagSim = tagCosineSimilarity(ideaTags, archetype.relatedConcepts);

    // Blend: keywords weigh 1.0 each, tag cosine weighs up to 1.5 (so a
    // strong tag-overlap signal alone can drive classification).
    const score = hits + tagSim * 1.5;

    if (score > bestScore) {
      bestScore = score;
      bestArchetype = archetype;
      bestKeywordHits = hits;
      bestTagSimilarity = tagSim;
      bestMatched = matchedKeywords;
    }
  }

  // Confidence: map the raw score to 0-1.
  //   • 0 keyword hits + 0 tag overlap → 0.30 (low-confidence fallback)
  //   • 1+ keyword hits OR tag similarity > 0.3 → 0.55-1.0
  //   • 3+ keyword hits → 0.85+
  let confidence: number;
  if (bestScore === 0) {
    confidence = 0.3;
  } else {
    // Logistic-ish mapping: conf = 0.55 + 0.45 * (1 - exp(-0.5 * score))
    confidence = 0.55 + 0.45 * (1 - Math.exp(-0.5 * bestScore));
  }
  // Clamp to [0, 1]
  confidence = Math.max(0, Math.min(1, confidence));

  return {
    archetype: bestArchetype,
    confidence: Number(confidence.toFixed(3)),
    matchedKeywords: bestMatched,
    tagSimilarity: Number(bestTagSimilarity.toFixed(3)),
    keywordHits: bestKeywordHits,
  };
}

// ── Deduplication ──────────────────────────────────────────────────────────

export interface DuplicatePair {
  a: QmTradingIdea;
  b: QmTradingIdea;
  similarity: number;
  archetype: ArchetypeId;
  /** Tag-overlap Jaccard score (0-1). */
  tagOverlap: number;
  /** True when the two ideas share the same source domain. */
  sameSourceDomain: boolean;
  reason: string;
}

export interface DedupResult {
  unique: QmTradingIdea[];
  duplicates: DuplicatePair[];
}

// The 60% tag-overlap threshold from the spec.
const DEDUP_TAG_OVERLAP_THRESHOLD = 0.6;

/**
 * Remove duplicate ideas from a list.
 *
 * Two ideas are flagged as duplicates when ALL of the following hold:
 *   1. They classify to the SAME factor archetype (semantic similarity).
 *   2. Their tag-overlap Jaccard similarity is > 0.60 (structural similarity).
 *   3. They share the same source domain (extracted from source_url).
 *
 * When a duplicate pair is detected, the SECOND idea (in array order) is
 * removed from the unique list and the pair is added to the duplicates list
 * with a similarity score (mean of tag overlap + archetype match bonus).
 *
 * The function is O(n^2) over the idea list — acceptable for the small idea
 * counts the QuantMind pipeline produces (typically < 200 ideas).
 *
 * Returns both the deduplicated unique list and the full list of detected
 * duplicate pairs (the spec asks for both).
 */
export function deduplicateIdeas(ideas: QmTradingIdea[]): DedupResult {
  // Precompute the classification + domain for each idea so we don't redo it
  // inside the O(n^2) loop.
  const enriched: Array<{
    idea: QmTradingIdea;
    archetype: ArchetypeId;
    tags: string[];
    domain: string;
  }> = ideas.map((idea) => {
    const result = classifyIdeaToArchetype({
      title: idea.title,
      description: idea.description,
      tags: idea.tags,
    });
    return {
      idea,
      archetype: result.archetype.id,
      tags: normalizeTags(idea.tags),
      domain: extractSourceDomain(idea.source_url),
    };
  });

  const duplicates: DuplicatePair[] = [];
  const removedIndices = new Set<number>();

  for (let i = 0; i < enriched.length; i++) {
    if (removedIndices.has(i)) continue;
    for (let j = i + 1; j < enriched.length; j++) {
      if (removedIndices.has(j)) continue;

      const a = enriched[i];
      const b = enriched[j];

      // (1) Same archetype — fast reject when archetypes differ.
      if (a.archetype !== b.archetype) continue;

      // (3) Same source domain — fast reject when domains differ. (We do
      // (3) before (2) because string equality is cheaper than Jaccard.)
      // Empty domains on BOTH sides counts as a match — but we only dedup
      // when both are empty if all three signals agree, the duplicate is
      // structural rather than domain-confirmed. To be safe, we require
      // either (both empty) OR (both non-empty AND equal).
      const bothEmpty = a.domain.length === 0 && b.domain.length === 0;
      const sameDomain =
        bothEmpty || (a.domain.length > 0 && a.domain === b.domain);
      if (!sameDomain) continue;

      // (2) Tag-overlap Jaccard > 0.60.
      const tagOverlap = tagJaccardSimilarity(a.tags, b.tags);
      if (tagOverlap <= DEDUP_TAG_OVERLAP_THRESHOLD) continue;

      // We have a duplicate pair. Compute the final similarity score as a
      // blend of tag overlap (60% weight) + a same-archetype bonus (40%
      // weight, always 1.0 here since we already matched the archetype).
      const similarity = Number((0.6 * tagOverlap + 0.4).toFixed(3));

      duplicates.push({
        a: a.idea,
        b: b.idea,
        similarity,
        archetype: a.archetype,
        tagOverlap: Number(tagOverlap.toFixed(3)),
        sameSourceDomain: !bothEmpty,
        reason:
          `Same archetype (${a.archetype}) + ` +
          `tag overlap ${(tagOverlap * 100).toFixed(0)}% > 60% + ` +
          (bothEmpty
            ? "both ideas have no source URL"
            : `same source domain (${a.domain})`),
      });

      // Mark the later idea as removed — keep the first one.
      removedIndices.add(j);
    }
  }

  const unique: QmTradingIdea[] = enriched
    .filter((_, idx) => !removedIndices.has(idx))
    .map((e) => e.idea);

  return { unique, duplicates };
}
