// ─────────────────────────────────────────────────────────────────────────────
// quant-loop/research-agent.ts — LLM-driven hypothesis generation.
//
// Replaces the user's llm_hypothesis_generator.py with a TS-native version
// that uses the existing Gemini client (consistent with the rest of Quant Hub).
//
// Four improvements over the user's PoC:
//   1. Schema validation with zod + automatic retry on JSON parse failure
//   2. Lineage tracking — outputs respondsToFailureIds, materialized as edges
//   3. Diversity enforcement — temperature 0.7 + novelty injection
//   4. **QuantMind integration** — pulls fresh research ideas from QuantMind
//      to seed hypothesis generation (the key bridge the user asked about)
//
// The prompt is regime-aware + failure-aware + idea-aware:
//   - Past failures: what to avoid (from QlHypothesis graph)
//   - QuantMind ideas: what to build on (from QmIdea via quant-mind-bridge)
// ─────────────────────────────────────────────────────────────────────────────

import { z } from "zod";
import { callLLMPrompt } from "@/lib/ai/llm-router";
import { getFailuresForRegime, type HypothesisRow } from "./graph";
import { getFreshIdeas, type QuantMindIdea } from "./quant-mind-bridge";
import { loopMemory } from "./loop-memory";
import type { GeneratedHypothesis, MechanismFamily, RegimeLabel } from "./types";

// ── Zod schema for LLM output ───────────────────────────────────────────────
//
// The LLM is instructed to output a single JSON object matching this shape.
// We validate + coerce on parse.

const CodeSpecSchema = z.object({
  inputs: z.array(z.string()).min(1),
  transformations: z.array(z.string()).min(1),
  output: z.string().min(1),
});

const HypothesisSchema = z.object({
  statement: z.string().min(10).max(500),
  mechanism_family: z.enum([
    "trend",
    "momentum",
    "mean_reversion",
    "breakout",
    "carry",
    "reversal",
    "liquidity",
    "stat_arb",
    "default",
  ]),
  archetype: z.string().min(2).max(80),
  code_spec: CodeSpecSchema,
  regime_tags: z.array(z.enum(["RISK_ON", "RISK_OFF", "NEUTRAL"])).min(1),
  responds_to_failure_ids: z.array(z.string()).default([]),
  source_idea_id: z.string().nullable().default(null),
  rationale: z.string().min(10).max(1000),
});

type RawHypothesis = z.infer<typeof HypothesisSchema>;

// ── Public API ──────────────────────────────────────────────────────────────

export interface GenerateOptions {
  regimeLabel: RegimeLabel;
  targetFamily?: MechanismFamily;        // pre-selected by Thompson sampler
  /** Suggested archetype to explore this cycle (e.g. when the user wants to
   * nudge the loop toward a specific pattern). Caught in audit-Q1: was
   * missing from GenerateOptions, so the orchestrator's targetArchetype
   * plumbing never reached the LLM prompt. */
  targetArchetype?: string;
  excludeArchetypes?: string[];          // saturated archetypes to avoid
  cycleNumber: number;
  maxRetries?: number;
}

export interface GenerateResult {
  hypothesis: GeneratedHypothesis;
  sourceIdeaId: string | null;            // QuantMind idea that inspired this
  rawResponse: string;
  attempts: number;
}

/**
 * Generate a single hypothesis via Gemini.
 *
 * Steps:
 *   1. Retrieve past failures for the current regime (the "epistemic memory").
 *   2. Retrieve fresh QuantMind ideas (the "research intelligence").
 *   3. Construct a regime-aware + failure-aware + idea-aware prompt.
 *   4. Call Gemini with temperature 0.7 (high enough for novelty, low enough for structure).
 *   5. Parse + validate the JSON output. Retry on parse failure (up to maxRetries).
 *
 * @throws if all retries fail.
 */
export async function generateHypothesis(
  opts: GenerateOptions
): Promise<GenerateResult> {
  const maxRetries = opts.maxRetries ?? 3;

  // 1. Retrieve past failures from the hypothesis graph
  const pastFailures = await getFailuresForRegime(opts.regimeLabel, 8);

  // 1b. Retrieve distilled failure knowledge (memory-service tier).
  // The previous audit found that `loopMemory.distillFailureToKnowledge` was
  // called by the orchestrator but `getRegimeFailureKnowledge` (the read side)
  // was NEVER called — the distilled knowledge accumulated but never fed back
  // into the next cycle's hypothesis prompt. The "self-improving loop" didn't
  // actually self-improve beyond the bare QlHypothesis table. Caught in the
  // second audit pass.
  const distilledKnowledge = await loopMemory.getRegimeFailureKnowledge(opts.regimeLabel);

  // 1c. Retrieve validated skills for the target family (if specified).
  // Same write-only problem as above: `promoteValidatedHypothesisToSkill` was
  // called but `getFamilySkills` was never read. Validated patterns accumulated
  // but never influenced future hypothesis generation.
  const familySkills = opts.targetFamily
    ? await loopMemory.getFamilySkills(opts.targetFamily)
    : [];

  // 2. Retrieve fresh QuantMind ideas (this is the key bridge!)
  const bridgeResult = await getFreshIdeas({
    minConfidence: 0.5,
    regimeLabel: opts.regimeLabel,
    targetFamily: opts.targetFamily,
    limit: 5,
    excludeUsed: true,
  });

  console.info(
    `[research-agent] Cycle ${opts.cycleNumber}: ${pastFailures.length} past failures, ` +
    `${distilledKnowledge.length} distilled knowledge entries, ` +
    `${familySkills.length} family skills, ` +
    `${bridgeResult.ideas.length} fresh QuantMind ideas for regime ${opts.regimeLabel}`
  );

  // 3. Construct prompt
  const prompt = buildPrompt({
    regimeLabel: opts.regimeLabel,
    targetFamily: opts.targetFamily,
    targetArchetype: opts.targetArchetype,
    excludeArchetypes: opts.excludeArchetypes ?? [],
    pastFailures,
    distilledKnowledge,
    familySkills,
    quantMindIdeas: bridgeResult.ideas,
    cycleNumber: opts.cycleNumber,
  });

  // 4. Call Gemini with retries
  let lastError: Error | null = null;
  let lastRaw = "";
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const raw = await callLLMPrompt(prompt, {
        pool: "extraction",
        temperature: 0.7,
        maxOutputTokens: 2048,
        timeoutMs: 90_000,
        maxRetries: 2,
      });
      lastRaw = raw;

      const parsed = parseHypothesisJson(raw);
      const validated = HypothesisSchema.parse(parsed);

      return {
        hypothesis: validatedToGenerated(validated),
        sourceIdeaId: validated.source_idea_id,
        rawResponse: raw,
        attempts: attempt,
      };
    } catch (e: unknown) {
      lastError = e instanceof Error ? e : new Error(String(e));
      console.warn(
        `[quant-loop/research-agent] attempt ${attempt}/${maxRetries} failed:`,
        lastError.message
      );
      // Brief backoff before retry
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 500 * attempt));
      }
    }
  }

  throw new Error(
    `Research agent failed after ${maxRetries} attempts. Last error: ${
      lastError?.message ?? "unknown"
    }`
  );
}

// ── Prompt construction ─────────────────────────────────────────────────────

function buildPrompt(args: {
  regimeLabel: RegimeLabel;
  targetFamily?: MechanismFamily;
  /** Suggested archetype to explore this cycle. Caught in audit-Q1: was
   * missing from buildPrompt, so the orchestrator's targetArchetype plumbing
   * never reached the LLM. */
  targetArchetype?: string;
  excludeArchetypes: string[];
  pastFailures: HypothesisRow[];
  distilledKnowledge: Array<{ title: string; content: string; tags: string[]; relevance: number }>;
  familySkills: Array<{ name: string; content: string; confidence: number; usageCount: number }>;
  quantMindIdeas: QuantMindIdea[];
  cycleNumber: number;
}): string {
  const failureText =
    args.pastFailures.length > 0
      ? args.pastFailures
          .map(
            (f, i) =>
              `  ${i + 1}. [${f.archetype} / ${f.failureType ?? "unknown"}] ${f.statement}\n     Avoidance rule: ${f.avoidanceRule ?? "(not specified)"}\n     ID: ${f.id}`
          )
          .join("\n")
      : "  (none — this is the first cycle for this regime)";

  // ── Distilled failure knowledge (memory-service tier) ───────────────
  // These are abstracted avoidance rules distilled from past failures by the
  // orchestrator's `distillFailureToKnowledge` hook. Higher signal-to-noise
  // than the raw QlHypothesis rows above (which include the autopsy text).
  const distilledKnowledgeText =
    args.distilledKnowledge.length > 0
      ? args.distilledKnowledge
          .map(
            (k, i) =>
              `  ${i + 1}. [${k.tags.join(", ") || "general"}] ${k.title}\n     ${k.content.slice(0, 280)}`
          )
          .join("\n")
      : "  (no distilled avoidance rules yet for this regime)";

  // ── Validated family skills (memory-service tier) ───────────────────
  // These are validated hypothesis patterns that have been promoted to Skill
  // by the orchestrator's `promoteValidatedHypothesisToSkill` hook. The agent
  // should build on known-good patterns rather than re-discovering them.
  const familySkillsText =
    args.familySkills.length > 0
      ? args.familySkills
          .map(
            (s, i) =>
              `  ${i + 1}. [${s.name}, confidence: ${s.confidence.toFixed(2)}, used ${s.usageCount}x]\n     ${s.content.slice(0, 280)}`
          )
          .join("\n")
      : "  (no validated skills yet for this family — first run or none have passed validation)";

  // ── QuantMind ideas section (the key new addition) ────────────────────
  const ideaText =
    args.quantMindIdeas.length > 0
      ? args.quantMindIdeas
          .map(
            (idea, i) =>
              `  ${i + 1}. [${idea.ideaType} / confidence: ${idea.confidence.toFixed(2)}] ${idea.title}\n     Description: ${idea.description.slice(0, 300)}\n     Indicators: ${idea.keyIndicators.join(", ")}\n     Entry: ${idea.entryConditions.slice(0, 3).join("; ")}\n     Exit: ${idea.exitConditions.slice(0, 3).join("; ")}\n     ID: ${idea.id}`
          )
          .join("\n")
      : "  (no fresh ideas from QuantMind for this regime/family)";

  const familyHint = args.targetFamily
    ? `Proposed mechanism family: ${args.targetFamily}\n(You may override this if you have a strong reason, but stay within the family unless you can justify a switch.)`
    : "No family pre-selected. Choose the most appropriate family from the enum.";

  // Suggested archetype hint — when the orchestrator wants to nudge the loop
  // toward a specific pattern (e.g. after a meta-critic 'flat' verdict).
  // Caught in audit-Q1: was plumbed but never rendered in the prompt.
  const archetypeHint = args.targetArchetype
    ? `Suggested archetype to explore: ${args.targetArchetype}\n(Build a hypothesis around this archetype, but you may propose a variant if you have a strong reason.)`
    : "";

  const excludeText =
    args.excludeArchetypes.length > 0
      ? `Saturated archetypes to AVOID (already over-tested): ${args.excludeArchetypes.join(", ")}`
      : "";

  return `You are an elite quantitative research agent. Your goal is to formulate a novel, rigorous trading alpha hypothesis.

CURRENT MARKET REGIME: ${args.regimeLabel}
CYCLE NUMBER: ${args.cycleNumber}

${familyHint}
${archetypeHint}
${excludeText}

QUANTMIND RESEARCH IDEAS — fresh AI-discovered market intelligence to build on:
${ideaText}

EPISTEMIC MEMORY — past failures in this regime (avoid repeating these):
${failureText}

DISTILLED AVOIDANCE RULES — abstracted knowledge distilled from past failures by the orchestrator's memory pipeline:
${distilledKnowledgeText}

VALIDATED FAMILY SKILLS — known-good patterns that have passed backtest validation (build on these rather than re-discovering them):
${familySkillsText}

INSTRUCTIONS:
1. FIRST: Check the VALIDATED FAMILY SKILLS above. If any are relevant to the current regime, BUILD YOUR HYPOTHESIS ON TOP OF that skill — refine, extend, or combine them. Don't re-discover what already works.
2. SECOND: Check the QuantMind research ideas above. If any are relevant to the current regime and family, BUILD YOUR HYPOTHESIS ON TOP OF that idea. Include the idea's ID in source_idea_id.
3. Analyze WHY the past failures failed and the distilled avoidance rules (e.g. overfitting, high slippage, wrong regime assumption, redundancy).
4. Propose a NEW, structurally distinct alpha hypothesis that either:
   a. Extends/refines a QuantMind idea or validated skill (preferred — standing on the shoulders of prior work), or
   b. Proposes something entirely novel that AVOIDS the failure pitfalls.
5. The hypothesis must be backtestable — specify concrete inputs, transformations, and an output signal.
6. If responding to specific past failures, include their IDs in responds_to_failure_ids.
7. Be specific about the regime_tags — only include regimes where this hypothesis is expected to work.

Output STRICTLY a single JSON object with this exact shape:
{
  "statement": "<10-500 char natural-language hypothesis>",
  "mechanism_family": "trend" | "momentum" | "mean_reversion" | "breakout" | "carry" | "reversal" | "liquidity" | "stat_arb" | "default",
  "archetype": "<2-80 char fine archetype, e.g. 'ema_crossover', 'rsi_divergence'>",
  "code_spec": {
    "inputs": ["close", "volume", ...],
    "transformations": ["ema(close, 10)", "ema(close, 50)", ...],
    "output": "signal = 1 if ema_fast > ema_slow else -1"
  },
  "regime_tags": ["RISK_ON", "RISK_OFF", "NEUTRAL"],
  "responds_to_failure_ids": ["<ancestor_hypothesis_id>", ...],
  "source_idea_id": "<quantmind_idea_id or null>",
  "rationale": "<10-1000 char explanation of why this hypothesis, given QuantMind ideas and past failures>"
}

Return ONLY the JSON. No markdown fences, no commentary.`;
}

// ── Parsing helpers ─────────────────────────────────────────────────────────

/**
 * Parse the LLM response into a JSON object.
 *
 * Strips markdown fences (```json ... ```) if present, then extracts the
 * outermost JSON object via regex (handles trailing commentary gracefully).
 */
function parseHypothesisJson(raw: string): unknown {
  let cleaned = raw.trim();

  // Strip markdown fences
  cleaned = cleaned.replace(/^```(?:json)?\s*/i, "").replace(/\s*```\s*$/i, "");

  // Try direct parse first
  try {
    return JSON.parse(cleaned);
  } catch {
    // Fall through to regex extraction
  }

  // Extract outermost { ... } block
  const match = cleaned.match(/\{[\s\S]*\}/);
  if (!match) {
    throw new Error("No JSON object found in LLM response");
  }
  return JSON.parse(match[0]);
}

/**
 * Convert the validated zod output to the GeneratedHypothesis type.
 */
function validatedToGenerated(v: RawHypothesis): GeneratedHypothesis {
  return {
    statement: v.statement,
    mechanismFamily: v.mechanism_family,
    archetype: v.archetype,
    codeSpec: {
      inputs: v.code_spec.inputs,
      transformations: v.code_spec.transformations,
      output: v.code_spec.output,
    },
    regimeTags: v.regime_tags,
    respondsToFailureIds: v.responds_to_failure_ids,
    rationale: v.rationale,
  };
}
