// ─── Heuristic helpers (verbatim port of quant_brain.py lines 644-795) ────────
//
// Each function below mirrors a Python `_helper` method. The logic is
// preserved exactly so behaviour stays consistent across the two engines.

import type {
  AssetClass,
  Complexity,
  IdeaType,
  TimeHorizon,
} from "@/types/quant-mind";
import {
  ASSET_CLASS_KEYWORDS,
  COMPLEX_TERMS,
  INTRADAY_TERMS,
  KNOWN_INDICATORS,
  POSITION_TERMS,
  SIMPLE_TERMS,
  TRADING_TERMS_FOR_CONFIDENCE,
} from "./keywords";

// ─── generateIdeaTitle (lines 644-661) ────────────────────────────────────────
//   title = description[:60].strip()
//   title = re.sub(r'\s+', ' ', title)
//   if not title.endswith('.'): title += '...'
//   type_prefix = {idea_type → "Strategy: ", ...}
//   return type_prefix.get(idea_type, "") + title

const TYPE_PREFIX: Record<string, string> = {
  strategy_hypothesis: "Strategy: ",
  market_anomaly: "Anomaly: ",
  factor_signal: "Signal: ",
  risk_model: "Risk Model: ",
  execution_algo: "Execution: ",
  market_structure: "Structure: ",
  general_insight: "Insight: ",
};

export function generateIdeaTitle(
  description: string,
  ideaType: IdeaType
): string {
  let title = description.slice(0, 60).trim();
  title = title.replace(/\s+/g, " ");
  if (!title.endsWith(".")) {
    title += "...";
  }
  return (TYPE_PREFIX[ideaType] ?? "") + title;
}

// ─── calculateConfidence (lines 663-700) ──────────────────────────────────────
//   length_score   = min(0.3, len(description) / 500)
//   keyword_score  = min(0.25, sum(0.03 for t in trading_terms if t in desc_lower))
//   relevance_score= min(0.2, article.relevance_score * 0.4)
//   recency_score  = 0.1 (max if <72h, scales linearly down to 0)
//   type_score     = type_weights.get(idea_type, 0.05)
//   return min(0.95, length + keyword + relevance + recency + type)

const TYPE_WEIGHTS: Record<string, number> = {
  strategy_hypothesis: 0.15,
  market_anomaly: 0.12,
  factor_signal: 0.12,
  risk_model: 0.08,
  execution_algo: 0.08,
  market_structure: 0.1,
  general_insight: 0.05,
};

interface ArticleMeta {
  relevanceScore: number;
  fetchedAt: string;
}

export function calculateConfidence(
  description: string,
  article: ArticleMeta,
  ideaType: IdeaType
): number {
  // Factor 1: Description length
  const lengthScore = Math.min(0.3, description.length / 500);

  // Factor 2: Keyword density (18 trading terms, +0.03 each, cap 0.25)
  const descLower = description.toLowerCase();
  const termHits = TRADING_TERMS_FOR_CONFIDENCE.filter((t) =>
    descLower.includes(t.toLowerCase())
  ).length;
  const keywordScore = Math.min(0.25, termHits * 0.03);

  // Factor 3: Source relevance
  const relevanceScore = Math.min(0.2, article.relevanceScore * 0.4);

  // Factor 4: Recency
  let recencyScore = 0.1;
  if (article.fetchedAt) {
    try {
      // Python: replace 'Z' with '+00:00' before parsing
      const fetched = new Date(article.fetchedAt.replace("Z", "+00:00"));
      if (!isNaN(fetched.getTime())) {
        const ageHours =
          (Date.now() - fetched.getTime()) / 3_600_000;
        recencyScore = Math.max(0, 0.1 * (1 - Math.min(1, ageHours / 72)));
      }
    } catch {
      // Ignore — keep default recency_score = 0.1
    }
  }

  // Factor 5: Idea-type weight
  const typeScore = TYPE_WEIGHTS[ideaType] ?? 0.05;

  return Math.min(
    0.95,
    lengthScore + keywordScore + relevanceScore + recencyScore + typeScore
  );
}

// ─── estimateComplexity (lines 702-712) ──────────────────────────────────────
export function estimateComplexity(description: string): Complexity {
  const descLower = description.toLowerCase();
  if (COMPLEX_TERMS.some((t) => descLower.includes(t))) return "high";
  if (SIMPLE_TERMS.some((t) => descLower.includes(t))) return "low";
  return "medium";
}

// ─── estimateTimeHorizon (lines 714-721) ──────────────────────────────────────
export function estimateTimeHorizon(description: string): TimeHorizon {
  const descLower = description.toLowerCase();
  if (INTRADAY_TERMS.some((t) => descLower.includes(t))) return "intraday";
  if (POSITION_TERMS.some((t) => descLower.includes(t))) return "position";
  return "swing";
}

// ─── estimateAssetClasses (lines 723-747) ─────────────────────────────────────
//   classes = []
//   for asset_class, kws in ASSET_CLASS_KEYWORDS.items():
//       if any(t in desc_lower for t in kws): classes.append(asset_class)
//   if not classes: fallback on source_name keywords (forex/crypto/commodit/kitco)
//   else: append('equities')
interface ArticleSourceMeta {
  sourceName: string;
}

export function estimateAssetClasses(
  article: ArticleSourceMeta,
  description: string
): AssetClass[] {
  const descLower = description.toLowerCase();
  const sourceLower = article.sourceName.toLowerCase();
  const classes: AssetClass[] = [];

  if (ASSET_CLASS_KEYWORDS.forex.some((t) => descLower.includes(t)))
    classes.push("forex");
  if (ASSET_CLASS_KEYWORDS.equities.some((t) => descLower.includes(t)))
    classes.push("equities");
  if (ASSET_CLASS_KEYWORDS.crypto.some((t) => descLower.includes(t)))
    classes.push("crypto");
  if (ASSET_CLASS_KEYWORDS.commodities.some((t) => descLower.includes(t)))
    classes.push("commodities");
  if (ASSET_CLASS_KEYWORDS.bonds.some((t) => descLower.includes(t)))
    classes.push("bonds");

  if (classes.length === 0) {
    if (sourceLower.includes("forex")) classes.push("forex");
    else if (sourceLower.includes("crypto") || sourceLower.includes("coin"))
      classes.push("crypto");
    else if (
      sourceLower.includes("commodit") ||
      sourceLower.includes("kitco")
    )
      classes.push("commodities");
    else classes.push("equities");
  }
  return classes;
}

// ─── extractIndicators (lines 749-755) ───────────────────────────────────────
export function extractIndicators(description: string): string[] {
  const descLower = description.toLowerCase();
  return KNOWN_INDICATORS.filter((ind) =>
    descLower.includes(ind.toLowerCase())
  );
}

// ─── extractEntryConditions (lines 757-770) ──────────────────────────────────
//   patterns (note Python's last pattern has `[.]+` not `[^.]+` — preserved)
export function extractEntryConditions(description: string): string[] {
  const patterns: RegExp[] = [
    /enter (?:when|if|on)[^.]+/gi,
    /buy (?:when|if|on)[^.]+/gi,
    /sell (?:when|if|on)[^.]+/gi,
    /long (?:when|if|on)[^.]+/gi,
    /short (?:when|if|on)[^.]+/gi, // BATCH-QMIND-3 fix: was `[.]+` (literal dots) — never matched. Now `[^.]+` like the other 4 patterns.
  ];
  const conditions: string[] = [];
  for (const p of patterns) {
    const matches = description.match(p);
    if (matches) conditions.push(...matches);
  }
  return conditions.slice(0, 3);
}

// ─── extractExitConditions (lines 772-784) ───────────────────────────────────
export function extractExitConditions(description: string): string[] {
  const patterns: RegExp[] = [
    /exit (?:when|if|on)[^.]+/gi,
    /(?:take profit|tp)[^.]+/gi,
    /stop loss[^.]+/gi,
    /trailing stop[^.]+/gi,
  ];
  const conditions: string[] = [];
  for (const p of patterns) {
    const matches = description.match(p);
    if (matches) conditions.push(...matches);
  }
  return conditions.slice(0, 3);
}

// ─── extractRiskNotes (lines 786-795) ────────────────────────────────────────
export function extractRiskNotes(description: string): string[] {
  const notes: string[] = [];
  const descLower = description.toLowerCase();
  if (descLower.includes("risk"))
    notes.push("Risk management considerations identified in source");
  if (descLower.includes("drawdown")) notes.push("Drawdown risk noted");
  if (descLower.includes("slippage")) notes.push("Slippage risk noted");
  return notes.length > 0
    ? notes
    : ["Risk parameters to be defined during backtest design"];
}
