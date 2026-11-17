// ─── Dedupe + hashing helpers (faithful port of quant_brain.py) ──────────────
//
// Python uses Python's built-in `hash()` for idea IDs (line 527: `f"{hash(article.url)}_{idea_id}"`).
// Python's `hash()` is not stable across runs/processes (since PYTHONHASHSEED
// is random for str), so we replace it with a small stable string hash (cyrb53
// variant). For dedupe we use first 100 chars of description (line 1015).

import type { QmTradingIdea } from "@/types/quant-mind";

/**
 * Stable 32-bit string hash (cyrb53 variant). Used to mint deterministic IDs
 * from URLs (replaces Python's `hash(article.url)` which is process-random).
 *
 * Output is a base-36 string of up to ~7 chars — short and URL-safe.
 */
export function hashString(s: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  // Mix together for a single 53-bit value, then base-36 encode
  const hash = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return hash.toString(36);
}

/**
 * Remove duplicate ideas based on description similarity.
 * Faithful port of `_deduplicate_ideas` (lines 1009-1021).
 *
 *   seen_descriptions = set()
 *   unique_ideas = []
 *   for idea in ideas:
 *       desc_key = idea.description[:100].lower().strip()
 *       if desc_key not in seen_descriptions:
 *           seen_descriptions.add(desc_key)
 *           unique_ideas.append(idea)
 *   return unique_ideas
 */
export function deduplicateIdeas(ideas: QmTradingIdea[]): QmTradingIdea[] {
  const seen = new Set<string>();
  const unique: QmTradingIdea[] = [];
  for (const idea of ideas) {
    const descKey = (idea.description ?? "").slice(0, 100).toLowerCase().trim();
    if (!seen.has(descKey)) {
      seen.add(descKey);
      unique.push(idea);
    }
  }
  return unique;
}
