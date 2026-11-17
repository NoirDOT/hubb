// ─── Relevance scoring (faithful port of quant_brain.py lines 471-485) ────────
//
// Python's `calculate_relevance(self, article)` reads `article.content_text`
// and `article.word_count`. We accept these directly as parameters so the
// function is pure & easily unit-testable.
//
// Logic:
//   text_lower = content_text.lower()
//   keyword_matches = sum(1 for kw in trading_keywords if kw.lower() in text_lower)
//   normalized_score = keyword_matches / len(trading_keywords)
//   if word_count < min_article_length: normalized_score *= 0.5
//   return min(1.0, normalized_score)

import { TRADING_KEYWORDS } from "./keywords";

export function calculateRelevance(
  contentText: string,
  wordCount: number,
  minArticleLength = 500
): number {
  const textLower = contentText.toLowerCase();
  const keywordMatches = TRADING_KEYWORDS.reduce(
    (acc, kw) => (kw.toLowerCase() && textLower.includes(kw.toLowerCase()) ? acc + 1 : acc),
    0
  );

  const kwCount = Math.max(1, TRADING_KEYWORDS.length);
  let normalizedScore = keywordMatches / kwCount;

  if (wordCount < minArticleLength) {
    normalizedScore *= 0.5;
  }

  return Math.min(1.0, normalizedScore);
}
