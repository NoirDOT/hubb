// ─────────────────────────────────────────────────────────────────────────────
// quant-loop/prior-updater.ts — Consolidate outcomes, update the search prior.
//
// Called by the orchestrator at the end of each cycle. Three responsibilities:
//   1. Update the Thompson sampler's Beta(α, β) for the (family, regime)
//      that was just tested (SUCCESS → α+1, FAILED → β+1).
//   2. If the hypothesis failed, record a semantic failure log entry.
//   3. If the hypothesis passed, mark it as VALIDATED and eligible for live.
//
// This is the deepest component — the prior-strength problem (too strong = bias,
// too weak = no memory) is the open research question. For v1 we use Thompson
// sampling with a uniform Beta(1, 1) start, which is principled but simple.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db";
import { callLLMPrompt } from "@/lib/ai/llm-router";
import { recordFailureLog, updateHypothesis } from "./graph";
import { updatePrior } from "./thompson-sampler";
import { normalizeRegimeLabel } from "./regime-bridge";
import type {
  FailureType,
  MechanismFamily,
  RegimeLabel,
} from "./types";

// ── Types ───────────────────────────────────────────────────────────────────

export interface PriorUpdateInput {
  hypothesisId: string;
  cycleNumber: number;
  mechanismFamily: MechanismFamily;
  regimeLabel: RegimeLabel;
  btVerdict: "passed" | "failed" | "error";
  btSharpe: number | null;
  btDeflatedSharpe: number | null;
  btMaxDrawdown: number | null;
  btTotalTrades: number | null;
  btTotalReturn: number | null;
  epochHoldoutActive: boolean;
}

export interface PriorUpdateResult {
  priorUpdated: boolean;
  failureLogged: boolean;
  autopsyText: string | null;
}

// ── Public API ──────────────────────────────────────────────────────────────

/**
 * Process the outcome of a single cycle's backtest.
 *
 * Steps:
 *   1. Update the Thompson prior for (family, regime).
 *   2. If failed, run the LLM autopsy + record a QlFailureLog row.
 *   3. Update the hypothesis status (validated / failed).
 *
 * @returns Summary of what was updated
 */
export async function processCycleOutcome(
  input: PriorUpdateInput
): Promise<PriorUpdateResult> {
  // 1. Map verdict to outcome for the prior updater
  const outcome = input.btVerdict === "passed" ? "success" : input.btVerdict === "failed" ? "failed" : "error";

  // 2. Update the Thompson prior (skip if epoch holdout active)
  const priorUpdated = await updatePrior(
    input.mechanismFamily,
    input.regimeLabel,
    outcome,
    input.epochHoldoutActive
  );
  const priorWasUpdated = priorUpdated !== null;

  // 3. Update the hypothesis status + backtest evidence
  let autopsyText: string | null = null;
  let failureLogged = false;

  if (input.btVerdict === "passed") {
    await updateHypothesis(input.hypothesisId, {
      status: "validated",
      cycleValidated: input.cycleNumber,
      btSharpe: input.btSharpe,
      btDeflatedSharpe: input.btDeflatedSharpe,
      btMaxDrawdown: input.btMaxDrawdown,
      btTotalTrades: input.btTotalTrades,
      btTotalReturn: input.btTotalReturn,
    });
  } else if (input.btVerdict === "failed") {
    // Run the LLM autopsy to extract failure semantics
    const autopsy = await runAutopsy(input);
    autopsyText = autopsy.autopsyText;

    const failureType = autopsy.failureType ?? inferFailureType(input);
    const failedAssumption = autopsy.failedAssumption ?? "Unknown — autopsy did not surface a specific assumption.";
    const avoidanceRule = autopsy.avoidanceRule ?? `Avoid re-testing the ${input.mechanismFamily} family in ${input.regimeLabel} without structural changes.`;
    const repairCondition = autopsy.repairCondition ?? null;

    await updateHypothesis(input.hypothesisId, {
      status: "failed",
      cycleValidated: input.cycleNumber,
      failureType,
      failedAssumption,
      avoidanceRule,
      repairCondition,
      btSharpe: input.btSharpe,
      btDeflatedSharpe: input.btDeflatedSharpe,
      btMaxDrawdown: input.btMaxDrawdown,
      btTotalTrades: input.btTotalTrades,
      btTotalReturn: input.btTotalReturn,
    });

    // Record the semantic failure log
    await recordFailureLog({
      hypothesisId: input.hypothesisId,
      cycleNumber: input.cycleNumber,
      regimeLabel: input.regimeLabel,
      failureType,
      failedAssumption,
      avoidanceRule,
      repairCondition,
      btSharpe: input.btSharpe,
      btDeflatedSharpe: input.btDeflatedSharpe,
      btMaxDrawdown: input.btMaxDrawdown,
      autopsyText,
    });
    failureLogged = true;
  } else {
    // error — update status but don't run autopsy
    await updateHypothesis(input.hypothesisId, {
      status: "failed",
      cycleValidated: input.cycleNumber,
      failureType: "engine_error",
      failedAssumption: "Engine error — no semantic analysis.",
      avoidanceRule: "Investigate engine error before re-testing.",
      btSharpe: input.btSharpe,
      btDeflatedSharpe: input.btDeflatedSharpe,
      btMaxDrawdown: input.btMaxDrawdown,
      btTotalTrades: input.btTotalTrades,
      btTotalReturn: input.btTotalReturn,
    });
  }

  return {
    priorUpdated: priorWasUpdated,
    failureLogged,
    autopsyText,
  };
}

// ── LLM autopsy ─────────────────────────────────────────────────────────────

interface AutopsyResult {
  failureType: FailureType | null;
  failedAssumption: string | null;
  avoidanceRule: string | null;
  repairCondition: string | null;
  autopsyText: string | null;
}

/**
 * Run an LLM autopsy on a failed hypothesis.
 *
 * The LLM reads the hypothesis statement + backtest metrics and produces:
 *   - failureType (semantic category)
 *   - failedAssumption (what economic premise broke)
 *   - avoidanceRule (one-line rule to avoid repeating this)
 *   - repairCondition (optional — under what condition would this work?)
 *   - autopsyText (free-text explanation)
 */
async function runAutopsy(input: PriorUpdateInput): Promise<AutopsyResult> {
  try {
    const hyp = await db.qlHypothesis.findUnique({
      where: { id: input.hypothesisId },
      select: { statement: true, archetype: true, mechanismFamily: true },
    });
    if (!hyp) {
      return { failureType: null, failedAssumption: null, avoidanceRule: null, repairCondition: null, autopsyText: null };
    }

    const prompt = `You are a quantitative research post-mortem analyst. Analyze why this trading hypothesis failed in backtest.

HYPOTHESIS: ${hyp.statement}
ARCHETYPE: ${hyp.archetype}
MECHANISM FAMILY: ${hyp.mechanismFamily}
REGIME: ${input.regimeLabel}

BACKTEST METRICS:
  Sharpe: ${input.btSharpe ?? "n/a"}
  Deflated Sharpe: ${input.btDeflatedSharpe ?? "n/a"}
  Max Drawdown: ${input.btMaxDrawdown !== null ? (input.btMaxDrawdown * 100).toFixed(1) + "%" : "n/a"}
  Total Trades: ${input.btTotalTrades ?? "n/a"}
  Total Return: ${input.btTotalReturn !== null ? input.btTotalReturn.toFixed(2) + "%" : "n/a"}

Output STRICTLY a JSON object with this shape:
{
  "failure_type": "weak_ic" | "unstable_oos" | "direction_inconsistency" | "redundancy" | "capacity_exceeded" | "live_backtest_gap" | "engine_error",
  "failed_assumption": "<one-sentence description of the economic premise that broke>",
  "avoidance_rule": "<one-sentence rule to avoid repeating this failure>",
  "repair_condition": "<one-sentence description of when this hypothesis WOULD work, or null>",
  "autopsy_text": "<2-4 sentence free-text explanation of why this failed>"
}

Return ONLY the JSON. No markdown fences.`;

    const raw = await callLLMPrompt(prompt, {
      pool: "extraction",
      temperature: 0.3,
      maxOutputTokens: 1024,
      timeoutMs: 60_000,
      maxRetries: 2,
    });

    // Strip markdown fences if present
    let cleaned = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```\s*$/i, "");

    // Extract JSON object
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (!match) {
      return { failureType: null, failedAssumption: null, avoidanceRule: null, repairCondition: null, autopsyText: raw };
    }

    const parsed = JSON.parse(match[0]);
    return {
      failureType: (parsed.failure_type as FailureType) ?? null,
      failedAssumption: parsed.failed_assumption ?? null,
      avoidanceRule: parsed.avoidance_rule ?? null,
      repairCondition: parsed.repair_condition ?? null,
      autopsyText: parsed.autopsy_text ?? null,
    };
  } catch (e) {
    console.warn("[quant-loop/prior-updater] autopsy LLM call failed:", e);
    return { failureType: null, failedAssumption: null, avoidanceRule: null, repairCondition: null, autopsyText: null };
  }
}

// ── Failure type inference (fallback when LLM autopsy fails) ────────────────

function inferFailureType(input: PriorUpdateInput): FailureType {
  if (input.btTotalTrades !== null && input.btTotalTrades < 10) {
    return "weak_ic"; // too few trades = signal too rare
  }
  if (input.btMaxDrawdown !== null && input.btMaxDrawdown < -0.25) {
    return "capacity_exceeded"; // blew up
  }
  if (input.btSharpe !== null && input.btSharpe < 0.3) {
    return "weak_ic";
  }
  return "unstable_oos"; // default catch-all
}
