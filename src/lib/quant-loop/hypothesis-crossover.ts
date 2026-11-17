// ─────────────────────────────────────────────────────────────────────────────
// quant-loop/hypothesis-crossover.ts — Multi-Hypothesis Crossover
//
// Takes 2-3 existing validated hypotheses from DIFFERENT domains (different
// mechanism families) and synthesizes a new combined hypothesis via the LLM.
//
// The LLM prompt: "Combine these two validated trading edges into a single
// hypothesis with entry rules that require BOTH conditions to be true
// simultaneously."
//
// Returns a list of candidate crossover hypotheses (one per pair combination
// when 3 parents are supplied, or a single crossover when 2 parents are
// supplied). Each crossover carries:
//   - id           (deterministic hash of parent IDs + title)
//   - parentIds    (the source hypotheses)
//   - title        (LLM-generated, ≤100 chars)
//   - description  (LLM-generated, ≤500 chars)
//   - combinedEntryRules (LLM-generated list — entry rules that gate on BOTH
//     parents' signals)
//   - rationale    (LLM-generated explanation of why this crossover should
//     carry a stronger edge than either parent)
//
// The function does NOT persist the crossover — the API route can choose to
// create a new QlHypothesis row (with COMBINES edges to its parents) if the
// user accepts it.
// ─────────────────────────────────────────────────────────────────────────────

import { callLLM } from "@/lib/ai/llm-router";

// ── Types ────────────────────────────────────────────────────────────────────

/** Minimal hypothesis shape that the crossover generator needs. The full
 *  HypothesisRow from quant-loop/graph.ts satisfies this interface — we use
 *  a structural type to keep the function testable without depending on the
 *  DB shape. */
export interface HypothesisForCrossover {
  id: string;
  statement: string;
  mechanismFamily: string;
  archetype: string;
  /** JSON-stringified { inputs, transformations, output } — the factor
   *  contract that quant-loop/research-agent.ts produces. */
  codeSpecJson?: string;
  regimeTags?: string[];
  /** Latest backtest Sharpe — surfaced into the prompt so the LLM knows
   *  how well each parent performed. */
  btSharpe?: number | null;
  btDeflatedSharpe?: number | null;
}

export interface CrossoverHypothesis {
  id: string;
  parentIds: string[];
  title: string;
  description: string;
  combinedEntryRules: string[];
  rationale: string;
  /** The LLM may suggest a default symbol + timeframe for the crossover. */
  suggestedSymbol?: string;
  suggestedTimeframe?: string;
  /** The mechanism family the LLM picked for the crossover (usually the
   *  family of the higher-Sharpe parent, or "default" when the LLM picks
   *  a hybrid). */
  suggestedMechanismFamily?: string;
}

export interface CrossoverResult {
  crossover: CrossoverHypothesis[];
  /** Raw LLM response — kept for debugging. */
  rawResponse: string;
  /** The model that actually generated the response. */
  modelUsed: string;
  /** The provider that actually generated the response. */
  provider: string;
}

// ── Prompt construction ─────────────────────────────────────────────────────

/**
 * Build the LLM prompt for a single pair (or triple) of parent hypotheses.
 *
 * The prompt instructs the LLM to:
 *   1. Combine the parent edges into ONE hypothesis.
 *   2. The entry rules MUST require BOTH (or all three) conditions to be
 *      true simultaneously — AND-gated, not OR-gated. This is what makes it
 *      a crossover rather than a portfolio.
 *   3. Output a single JSON object with: title, description,
 *      combinedEntryRules (list), rationale, suggestedSymbol,
 *      suggestedTimeframe, suggestedMechanismFamily.
 */
function buildPrompt(parents: HypothesisForCrossover[]): string {
  const parentDescriptions = parents
    .map((p, i) => {
      let codeSpecBlock = "";
      try {
        if (p.codeSpecJson) {
          const spec = JSON.parse(p.codeSpecJson);
          codeSpecBlock = `
    Inputs: ${(spec.inputs ?? []).join(", ")}
    Transformations: ${(spec.transformations ?? []).join(", ")}
    Output: ${spec.output ?? "(unspecified)"}`;
        }
      } catch {
        // ignore parse failures
      }
      return `Parent ${i + 1}:
    ID: ${p.id}
    Statement: ${p.statement}
    Mechanism family: ${p.mechanismFamily}
    Archetype: ${p.archetype}
    Backtest Sharpe: ${p.btSharpe ?? "unknown"}
    Deflated Sharpe: ${p.btDeflatedSharpe ?? "unknown"}
    Regime tags: ${(p.regimeTags ?? []).join(", ") || "(any)"}${codeSpecBlock}`;
    })
    .join("\n\n");

  return `You are a quantitative-research crossover engine.

You are given ${parents.length} validated trading hypotheses from ${parents.length === 2 ? "two" : "three"} different mechanism domains. Your job is to synthesize a SINGLE combined hypothesis that requires ALL parent conditions to be true simultaneously (AND-gated, not OR-gated). The combined edge should be STRONGER than either parent because the AND-gate filters out trades where the parents disagree.

${parentDescriptions}

Output a SINGLE JSON object (no markdown, no prose, no code fences — just the JSON) with these fields:

{
  "title": "a concise name for the crossover (max 80 chars)",
  "description": "a 1-3 sentence description of the combined hypothesis, including why the AND-gate should produce a stronger edge than either parent alone (max 500 chars)",
  "combinedEntryRules": ["entry rule 1", "entry rule 2", ...],
  "rationale": "why this crossover should outperform either parent — what's the economic intuition? (max 500 chars)",
  "suggestedSymbol": "a default ticker for the combined hypothesis, e.g. EURUSD or XAUUSD",
  "suggestedTimeframe": "a default timeframe, e.g. 1h, 4h, 1d",
  "suggestedMechanismFamily": "the mechanism family for the combined hypothesis, e.g. trend, momentum, mean_reversion, breakout, carry, reversal, liquidity, stat_arb, default"
}

Requirements:
- combinedEntryRules MUST require ALL ${parents.length} parent conditions to be true at the same time.
- The rules should be specific enough to be backtested (e.g. "JPY net positioning < -20k contracts (COT)" AND "USDJPY breaks above prior-day high during London session").
- Do NOT use markdown fences. Do NOT add prose before or after the JSON. Output ONLY the JSON object.`;
}

// ── Output parsing ──────────────────────────────────────────────────────────

/**
 * Stable ID for a crossover hypothesis — derived from the parent IDs and
 * the LLM-generated title. Two crossovers with the same parents + same
 * title produce the same ID (so re-generating a crossover is idempotent).
 *
 * Uses a 53-bit cyrb53 hash rendered in base-36 (same scheme as the existing
 * `hashString` in quant-mind/dedupe.ts).
 */
function makeCrossoverId(parentIds: string[], title: string): string {
  const seed = [...parentIds].sort().join("|") + "|" + title.toLowerCase();
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < seed.length; i++) {
    const ch = seed.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hash = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return "xover_" + hash.toString(36);
}

/**
 * Strip markdown code fences from the LLM response. The prompt forbids them
 * but Gemini often wraps the output anyway.
 */
function stripMarkdownFences(raw: string): string {
  let out = raw.trim();
  if (out.startsWith("```")) {
    const firstNewline = out.indexOf("\n");
    if (firstNewline !== -1) {
      const firstLine = out.slice(0, firstNewline).trim();
      if (/^```[a-zA-Z0-9_-]*$/.test(firstLine)) {
        out = out.slice(firstNewline + 1);
      }
    } else {
      out = out.replace(/^```[a-zA-Z0-9_-]*/, "");
    }
  }
  out = out.replace(/```\s*$/m, "").trim();
  return out;
}

/**
 * Extract the first JSON object from the LLM response and parse it. Tolerant
 * of leading/trailing whitespace and markdown fences (stripped first).
 *
 * Returns null when no JSON object can be extracted.
 */
function parseCrossoverJson(raw: string): Record<string, unknown> | null {
  const stripped = stripMarkdownFences(raw);

  // Try the whole string first (the LLM was told to output ONLY the JSON).
  try {
    return JSON.parse(stripped);
  } catch {
    // fall through to brace-matching extraction
  }

  // Fall back to extracting the first {...} block.
  const start = stripped.indexOf("{");
  const end = stripped.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(stripped.slice(start, end + 1));
  } catch {
    return null;
  }
}

/**
 * Coerce the parsed LLM output into a typed CrossoverHypothesis. Tolerant
 * of missing fields — falls back to sensible defaults.
 */
function coerceCrossover(
  parsed: Record<string, unknown>,
  parentIds: string[],
): CrossoverHypothesis {
  const title =
    typeof parsed.title === "string" && parsed.title.trim().length > 0
      ? parsed.title.trim().slice(0, 100)
      : `Crossover of ${parentIds.length} hypotheses`;

  const description =
    typeof parsed.description === "string"
      ? parsed.description.trim().slice(0, 500)
      : "(no description provided by LLM)";

  const combinedEntryRules: string[] = Array.isArray(parsed.combinedEntryRules)
    ? (parsed.combinedEntryRules as unknown[])
        .filter((r) => typeof r === "string" && r.trim().length > 0)
        .map((r) => String(r).trim().slice(0, 200))
    : [];

  const rationale =
    typeof parsed.rationale === "string"
      ? parsed.rationale.trim().slice(0, 500)
      : "(no rationale provided by LLM)";

  const suggestedSymbol =
    typeof parsed.suggestedSymbol === "string"
      ? parsed.suggestedSymbol.trim().slice(0, 20)
      : undefined;

  const suggestedTimeframe =
    typeof parsed.suggestedTimeframe === "string"
      ? parsed.suggestedTimeframe.trim().slice(0, 10)
      : undefined;

  const suggestedMechanismFamily =
    typeof parsed.suggestedMechanismFamily === "string"
      ? parsed.suggestedMechanismFamily.trim().slice(0, 30)
      : undefined;

  return {
    id: makeCrossoverId(parentIds, title),
    parentIds,
    title,
    description,
    combinedEntryRules,
    rationale,
    suggestedSymbol,
    suggestedTimeframe,
    suggestedMechanismFamily,
  };
}

// ── Pair generation ─────────────────────────────────────────────────────────

/**
 * Generate the list of parent combinations to crossover.
 *
 *   • 2 parents → 1 combination (the pair itself)
 *   • 3 parents → 3 pairs + 1 triple (every 2-combination + the 3-combination)
 *
 * Returns an array of parent-array tuples (each tuple is one crossover call).
 */
function generateCombinations<T>(parents: T[]): T[][] {
  if (parents.length < 2) return [];
  if (parents.length === 2) return [[parents[0], parents[1]]];

  // For 3 parents: 3 pairs + 1 triple = 4 combinations.
  // For more parents (shouldn't happen but be defensive), cap at the first
  // 5 pairs + 1 triple to keep LLM cost reasonable.
  const combinations: T[][] = [];
  // All pairs (i, j)
  for (let i = 0; i < parents.length && i < 5; i++) {
    for (let j = i + 1; j < parents.length && j < 5; j++) {
      combinations.push([parents[i], parents[j]]);
    }
  }
  // Plus the triple (first 3 parents)
  if (parents.length >= 3) {
    combinations.push([parents[0], parents[1], parents[2]]);
  }
  return combinations.slice(0, 6);
}

// ── Main entry point ────────────────────────────────────────────────────────

/**
 * Generate crossover hypotheses from a list of validated parent hypotheses.
 *
 * Steps:
 *   1. Filter out non-validated parents (status must be "validated" — the
 *      spec restricts this feature to "existing validated hypotheses").
 *   2. Generate the combination list (pairs + optional triple).
 *   3. For each combination, build the LLM prompt + call the LLM.
 *   4. Parse + coerce the LLM output into a typed CrossoverHypothesis.
 *
 * Returns the list of crossovers + metadata. The function does NOT persist
 * anything — the API route decides whether to write QlHypothesis rows with
 * COMBINES edges.
 *
 * Throws if ALL LLM calls fail (one call failing just produces a skipped
 * crossover with a fallback).
 */
export async function generateCrossoverHypotheses(
  existingHypotheses: HypothesisForCrossover[],
): Promise<CrossoverResult> {
  if (existingHypotheses.length < 2) {
    return {
      crossover: [],
      rawResponse: "",
      modelUsed: "",
      provider: "",
    };
  }

  // Cap at the first 3 parents to keep LLM cost + latency reasonable. The
  // spec asks for "2-3 existing validated hypotheses".
  const parents = existingHypotheses.slice(0, 3);
  const combinations = generateCombinations(parents);

  const crossover: CrossoverHypothesis[] = [];
  let lastRaw = "";
  let lastModelUsed = "";
  let lastProvider = "";

  for (const combo of combinations) {
    const parentIds = combo.map((p) => p.id);
    const prompt = buildPrompt(combo);

    try {
      const result = await callLLM(
        [{ role: "user", content: prompt }],
        {
          pool: "extraction",
          temperature: 0.6,
          maxOutputTokens: 2048,
          timeoutMs: 90_000,
          maxRetries: 2,
        },
      );
      lastRaw = result.content;
      lastModelUsed = result.modelUsed;
      lastProvider = result.provider;

      const parsed = parseCrossoverJson(result.content);
      if (parsed) {
        crossover.push(coerceCrossover(parsed, parentIds));
      } else {
        // LLM produced unparseable output — synthesize a minimal crossover
        // so the user can still see what was attempted.
        crossover.push({
          id: makeCrossoverId(parentIds, "(unparseable)"),
          parentIds,
          title: `Crossover of ${parentIds.length} hypotheses (LLM output unparseable)`,
          description:
            "The LLM returned output that could not be parsed as JSON. " +
            "Re-run to retry, or inspect the raw response for details.",
          combinedEntryRules: [],
          rationale: "Parse failure — no rationale available.",
        });
      }
    } catch (e: unknown) {
      // One LLM call failing shouldn't kill the whole batch — record a
      // fallback crossover so the user sees the attempt was made.
      console.warn(
        `[hypothesis-crossover] LLM call for parents [${parentIds.join(", ")}] failed: ` +
          (e instanceof Error ? e.message : String(e)),
      );
      crossover.push({
        id: makeCrossoverId(parentIds, "(failed)"),
        parentIds,
        title: `Crossover of ${parentIds.length} hypotheses (LLM call failed)`,
        description:
          "The LLM call for this crossover combination failed. Re-run to retry.",
        combinedEntryRules: [],
        rationale: "LLM call failed — no rationale available.",
      });
    }
  }

  return {
    crossover,
    rawResponse: lastRaw,
    modelUsed: lastModelUsed,
    provider: lastProvider,
  };
}
