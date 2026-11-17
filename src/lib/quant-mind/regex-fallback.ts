// ─── Regex-based fallback idea extraction (port of quant_brain.py 508-543) ────
//
// When the LLM is unavailable or returns nothing, the Python source uses
// 3 regex patterns to surface potential ideas. Each match becomes a
// TradingIdea with heuristic-derived title/confidence/complexity/etc.

import type {
  BacktestStatus,
  IdeaType,
  QmTradingIdea,
  SourceType,
} from "@/types/quant-mind";
import { hashString } from "./dedupe";
import {
  calculateConfidence,
  estimateAssetClasses,
  estimateComplexity,
  estimateTimeHorizon,
  extractEntryConditions,
  extractExitConditions,
  extractIndicators,
  extractRiskNotes,
  generateIdeaTitle,
} from "./heuristics";

interface ArticleForRegex {
  url: string;
  title: string;
  sourceName: string;
  sourceType: SourceType;
  contentText: string;
  relevanceScore: number;
  fetchedAt: string;
}

interface PatternSpec {
  pattern: RegExp;
  ideaType: IdeaType;
}

// Python patterns (lines 510-512):
//   (?:when|if)\s+(.+?)\s+(?:then|enter|buy|sell|long|short)   → strategy_hypothesis
//   (?:anomaly|inefficiency|mispricing|arbitrage)\s+(?:in|of)\s+(.+?)\s*(?:\.|,)  → market_anomaly
//   (.+?)\s+(?:predicts|correlates with|leads to)\s+(.+?)\s*(?:returns|performance) → factor_signal
const PATTERNS: PatternSpec[] = [
  {
    pattern: /(?:when|if)\s+(.+?)\s+(?:then|enter|buy|sell|long|short)/gi,
    ideaType: "strategy_hypothesis",
  },
  {
    pattern:
      /(?:anomaly|inefficiency|mispricing|arbitrage)\s+(?:in|of)\s+(.+?)\s*(?:\.|,)/gi,
    ideaType: "market_anomaly",
  },
  {
    pattern:
      /(.+?)\s+(?:predicts|correlates with|leads to)\s+(.+?)\s*(?:returns|performance)/gi,
    ideaType: "factor_signal",
  },
];

/**
 * Extract trading ideas via regex patterns. Faithful port of the fallback
 * branch of `extract_trading_ideas_from_text` (quant_brain.py lines 508-543).
 *
 * For each match:
 *   - description = ' '.join(match) when tuple, else match
 *   - skip if len(description) <= 20
 *   - id = `${hashString(article.url)}_${idea_id}` (Python uses `hash(article.url)`)
 *   - build QmTradingIdea using the heuristic helpers
 */
export function regexExtractIdeas(article: ArticleForRegex): QmTradingIdea[] {
  const text = article.contentText || "";
  const ideas: QmTradingIdea[] = [];
  const urlHash = hashString(article.url);

  let ideaId = 0;
  for (const { pattern, ideaType } of PATTERNS) {
    // Reset lastIndex because we re-use the same regex objects with /g flag
    pattern.lastIndex = 0;

    let m: RegExpExecArray | null;
    while ((m = pattern.exec(text)) !== null) {
      // Python: if isinstance(match, tuple): description = ' '.join(match) else match
      let description: string;
      if (m.length > 2) {
        // Tuple match — join groups 1+ (skipping index 0 = full match)
        description = m.slice(1).filter(Boolean).join(" ");
      } else {
        description = m[1] ?? m[0];
      }

      // Python: if len(description) > 20
      if (description.length > 20) {
        ideaId += 1;
        const descriptionTrimmed = description.slice(0, 500);
        ideas.push({
          id: `${urlHash}_${ideaId}`,
          title: generateIdeaTitle(descriptionTrimmed, ideaType),
          description: descriptionTrimmed,
          idea_type: ideaType,
          source_url: article.url,
          source_title: article.title,
          confidence: calculateConfidence(
            descriptionTrimmed,
            {
              relevanceScore: article.relevanceScore,
              fetchedAt: article.fetchedAt,
            },
            ideaType
          ),
          complexity: estimateComplexity(descriptionTrimmed),
          time_horizon: estimateTimeHorizon(descriptionTrimmed),
          asset_classes: estimateAssetClasses(
            { sourceName: article.sourceName },
            descriptionTrimmed
          ),
          key_indicators: extractIndicators(descriptionTrimmed),
          entry_conditions: extractEntryConditions(descriptionTrimmed),
          exit_conditions: extractExitConditions(descriptionTrimmed),
          risk_considerations: extractRiskNotes(descriptionTrimmed),
          backtest_status: "not_tested" as BacktestStatus,
          tags: ["regex-extracted", article.sourceName, article.sourceType],
          created_at: new Date().toISOString(),
          notes: "",
        });
      }

      // Guard against zero-length match infinite loop
      if (m.index === pattern.lastIndex) {
        pattern.lastIndex++;
      }
    }
  }

  return ideas;
}
