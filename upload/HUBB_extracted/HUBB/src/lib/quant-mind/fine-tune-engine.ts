// ─────────────────────────────────────────────────────────────────────────────
// fine-tune-engine.ts — The "Fine-tune" agent.
//
// This is the piece the @antpalkin article says "nobody has built":
//   "When a backtest comes back red, the agent shows you where the strategy
//    bleeds, rebuilds a stronger version, and re-tests on the spot."
//
// Two LLM-driven steps:
//   1. runPostMortem()  — reads the autopsy (idea + config + metrics + failure
//                         mode + similar past hypotheses) and produces a
//                         structured FineTuneSuggestion: diagnosis, param
//                         tweaks, regime filter, alternative strategy, and a
//                         recommendation (tweak_and_retry | try_alternative |
//                         regime_filter | abandon).
//   2. applyFineTune()  — pure function that takes a config + a suggestion and
//                         returns a modified config (param tweaks applied,
//                         alternative strategy swapped in). The caller then
//                         re-runs the backtest with this config.
//
// The lesson (diagnosis + suggestion) is persisted to QmHypothesisLesson so
// the NEXT idea with a similar fingerprint already knows what was tried.
// ─────────────────────────────────────────────────────────────────────────────

import { callLLM } from "@/lib/ai/llm-router";
import type { BacktestConfig, BacktestResult } from "@/lib/backtest/types";
import type { QmTradingIdea } from "@/types/quant-mind";
import type { VerdictRule } from "./idea-backtest";
import type { FailureMode, SimilarHypothesis } from "./hypothesis-graph";
import { FAILURE_MODE_LABELS } from "./hypothesis-graph";
import { getStrategyById } from "@/lib/strategies/registry";

// ── Types ───────────────────────────────────────────────────────────────────

export interface ParamTweak {
  param: string;
  from: number;
  to: number;
  reason: string;
}

export interface RegimeFilter {
  onlyTradeIn: string[]; // e.g. ["ranging", "low-vol"]
  reason: string;
}

export interface AlternativeStrategy {
  strategyId: string;
  reason: string;
}

export type FineTuneRecommendation =
  | "tweak_and_retry" // adjust params and re-run the same strategy
  | "try_alternative" // swap to a different strategy template
  | "regime_filter" // only trade this in specific regimes
  | "abandon"; // tried N times, not worth retrying

export interface FineTuneSuggestion {
  /** Plain-English diagnosis of WHY the backtest failed (root cause). */
  diagnosis: string;
  /** Concrete parameter tweaks to apply (from → to + reason each). */
  paramTweaks: ParamTweak[];
  /** Optional regime filter — only trade this strategy in these regimes. */
  regimeFilter?: RegimeFilter;
  /** Optional alternative strategy template to try instead. */
  alternativeStrategy?: AlternativeStrategy;
  /** The honest verdict on what to do next. */
  recommendation: FineTuneRecommendation;
  /** How many similar past hypotheses informed this suggestion. */
  similarPastCount: number;
  /** The verdicts of those similar past hypotheses. */
  similarPastVerdicts: string[];
  /** LLM's confidence in this suggestion (0-1). */
  confidence: number;
  lessonText?: string;
}

export interface PostMortemInput {
  idea: QmTradingIdea;
  config: BacktestConfig;
  matchedStrategy: string;
  matchConfidence: number;
  verdict: "passed" | "failed" | "error";
  verdictReason: string;
  result: BacktestResult | null;
  rule: VerdictRule;
  failureMode: FailureMode;
  failureModeDetail: string;
  similarHistory: SimilarHypothesis[];
  regimeLabel?: string | null;
}

export interface PostMortemOutput {
  lessonText: string;
  suggestion: FineTuneSuggestion;
  modelUsed: string;
}

// ── The LLM post-mortem ─────────────────────────────────────────────────────

/**
 * Run the fine-tune post-mortem: feed the LLM the idea + the failed backtest
 * + similar past hypotheses, and ask it to produce a structured suggestion.
 *
 * Returns { lessonText, suggestion, modelUsed }. The caller persists
 * lessonText + suggestionJson to the QmHypothesisLesson row.
 *
 * Throws on LLM failure (the API route catches + returns 500).
 */
export async function runPostMortem(input: PostMortemInput): Promise<PostMortemOutput> {
  const m = input.result?.metrics;
  const idea = input.idea;

  // ── Build the context blob the LLM reads ──────────────────────────────
  const contextLines: string[] = [
    `# Hypothesis Under Test`,
    ``,
    `## Idea`,
    `- Title: ${idea.title}`,
    `- Description: ${(idea.description ?? "").slice(0, 500)}`,
    `- Type: ${idea.idea_type}`,
    `- Time horizon: ${idea.time_horizon}`,
    `- Asset classes: ${(idea.asset_classes ?? []).join(", ")}`,
    `- Key indicators: ${((Array.isArray(idea.key_indicators) ? idea.key_indicators : []) as string[]).join(", ")}`,
    `- Entry conditions: ${((Array.isArray(idea.entry_conditions) ? idea.entry_conditions : []) as string[]).slice(0, 3).join("; ")}`,
    ``,
    `## Backtest Result`,
    `- Matched strategy: ${input.matchedStrategy} (confidence ${(input.matchConfidence * 100).toFixed(0)}%)`,
    `- Symbol: ${input.config.symbol}`,
    `- Timeframe: ${input.config.timeframe}`,
    `- Date range: ${input.config.startDate} → ${input.config.endDate}`,
    `- Strategy params: ${JSON.stringify(input.config.strategyParams ?? {})}`,
    `- Initial capital: $${input.config.initialCapital?.toLocaleString() ?? "10000"}`,
    `- Commission: $${input.config.commissionPerTrade ?? 5} per trade`,
    `- Slippage: ${((input.config.slippagePct ?? 0.001) * 100).toFixed(2)}%`,
    `- Verdict: ${input.verdict.toUpperCase()}`,
    `- Failure mode: ${FAILURE_MODE_LABELS[input.failureMode]} — ${input.failureModeDetail}`,
    `- Verdict reason: ${input.verdictReason}`,
    `- Regime at test time: ${input.regimeLabel ?? "unknown"}`,
  ];

  if (m) {
    contextLines.push(
      ``,
      `## Metrics`,
      `- Total return: ${m.totalReturn.toFixed(2)}%`,
      `- Sharpe ratio: ${m.sharpeRatio.toFixed(2)}`,
      `- Max drawdown: ${(m.maxDrawdown * 100).toFixed(1)}%`,
      `- Win rate: ${(m.winRate * 100).toFixed(0)}%`,
      `- Profit factor: ${m.profitFactor.toFixed(2)}`,
      `- Total trades: ${m.totalTrades}`,
      `- Avg trade: ${m.avgTrade.toFixed(2)}%`,
      `- Avg win: ${m.avgWin.toFixed(2)}%`,
      `- Avg loss: ${m.avgLoss.toFixed(2)}%`,
      `- Annualized vol: ${(m.annualizedVolatility * 100).toFixed(1)}%`,
      `- Buy & hold return: ${m.buyAndHoldReturn.toFixed(2)}%`,
      `- Alpha vs B&H: ${m.alpha.toFixed(2)}%`
    );
  }

  // ── Similar past hypotheses (the memory) ──────────────────────────────
  if (input.similarHistory.length > 0) {
    contextLines.push(
      ``,
      `## Similar Past Hypotheses (${input.similarHistory.length} found)`,
      `These are previous backtests of similar strategies (same strategy type + asset class). Learn from them:`,
      ``
    );
    for (const h of input.similarHistory.slice(0, 8)) {
      contextLines.push(
        `- [${h.verdict.toUpperCase()}] ${h.ideaTitle.slice(0, 80)} — ` +
          `${FAILURE_MODE_LABELS[h.failureMode as FailureMode] ?? h.failureMode}. ` +
          `Sharpe ${h.sharpeRatio.toFixed(2)}, DD ${(h.maxDrawdown * 100).toFixed(1)}%, ${h.totalTrades} trades. ` +
          `Regime: ${h.regimeLabel ?? "unknown"}.` +
          (h.lessonText ? ` Lesson: ${h.lessonText.slice(0, 200)}` : "")
      );
    }
  }

  const context = contextLines.join("\n");

  // ── The prompt ────────────────────────────────────────────────────────
  const systemInstruction = `You are a senior quantitative researcher performing a post-mortem on a failed backtest. Your job is to read the autopsy honestly — find the exact place the strategy bled — and propose a concrete, actionable fine-tune that could make it pass on the next run.

You are NOT optimistic. You are NOT generic. You are specific about what went wrong and what to change. If the strategy has been tried multiple times and keeps failing the same way, you say "abandon" — negative results are the most undervalued asset in quant research.

You MUST respond with a single JSON object (no markdown fences, no preamble) matching this exact shape:

{
  "diagnosis": "string — 2-4 sentences. Root cause. Be specific: was it the data, the regime, the parameters, the strategy mismatch, or transaction costs?",
  "lessonText": "string — 1-2 sentences. The lesson to persist for future ideas. Written so a future run of a SIMILAR strategy can read it and avoid the same mistake. Example: 'Mean-reversion on BTCUSD 1h fails because BTC trends hard in bull regimes; RSI oversold gets run over.'",
  "paramTweaks": [
    { "param": "string — the param name from strategyParams", "from": number, "to": number, "reason": "string — why this change should help" }
  ],
  "regimeFilter": { "onlyTradeIn": ["string"], "reason": "string" } | null,
  "alternativeStrategy": { "strategyId": "string", "reason": "string" } | null,
  "recommendation": "tweak_and_retry" | "try_alternative" | "regime_filter" | "abandon",
  "confidence": number
}

Rules:
- paramTweaks: only propose tweaks to params that EXIST in the strategyParams shown above. If you don't know the param names, return an empty array.
- regimeFilter: only set if the failure was regime-dependent (e.g. strategy works in ranging markets but fails in trending). Null otherwise.
- alternativeStrategy: only set if the current strategy template is fundamentally wrong for this idea (e.g. using mean-reversion on a trending asset). Suggest a strategyId from the registry: "rsi-mean-reversion", "bollinger-mean-reversion", "macd-crossover", "ma-crossover", "atr-trend", "momentum-breakout", "volatility-breakout", "pairs-zscore". Null if the strategy choice was fine.
- recommendation:
    - "tweak_and_retry" — same strategy, adjust params, re-run
    - "try_alternative" — swap to the alternativeStrategy, re-run
    - "regime_filter" — keep the strategy but only trade in specific regimes (note: the engine doesn't currently support regime gating, so this is advisory)
    - "abandon" — this fingerprint has failed too many times; stop testing it
- confidence: 0.0-1.0. How confident are you in this suggestion? Lower if the data was insufficient or the failure mode is ambiguous.
- If similar past hypotheses show the SAME failure mode 3+ times, strongly consider "abandon".
- Keep diagnosis and lessonText concise and specific. No hedging.`;

  const userPrompt = `${context}

---

Based on the autopsy above, produce your post-mortem JSON now. Remember: single JSON object, no markdown fences, no preamble.`;

  // ── Call Gemini (extraction pool — this is reasoning-heavy) ───────────
  const { content, modelUsed } = await callLLM(
    [
      { role: "user", content: userPrompt },
    ],
    {
      pool: "extraction",
      temperature: 0.4, // low temp — we want focused, deterministic diagnoses
      maxOutputTokens: 2048,
      systemInstruction,
    }
  );

  // ── Parse the JSON response ───────────────────────────────────────────
  const parsed = parseFineTuneResponse(content);

  return {
    lessonText: parsed.lessonText || parsed.diagnosis,
    suggestion: parsed,
    modelUsed,
  };
}

/**
 * Parse the LLM's JSON response into a FineTuneSuggestion.
 *
 * Tolerant of: markdown fences, leading/trailing whitespace, partial JSON.
 * Falls back to sensible defaults when fields are missing.
 */
function parseFineTuneResponse(raw: string): FineTuneSuggestion {
  // Strip markdown fences if present.
  let cleaned = raw.trim();
  if (cleaned.startsWith("```")) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();
  }
  // Find the first { and last } — tolerate preamble/postamble.
  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    return {
      diagnosis: cleaned.slice(0, 500) || "LLM returned no parseable diagnosis.",
      lessonText: cleaned.slice(0, 300),
      paramTweaks: [],
      recommendation: "tweak_and_retry",
      similarPastCount: 0,
      similarPastVerdicts: [],
      confidence: 0.2,
    };
  }
  const jsonStr = cleaned.slice(firstBrace, lastBrace + 1);

  let obj: any;
  try {
    obj = JSON.parse(jsonStr);
  } catch {
    return {
      diagnosis: "LLM response was not valid JSON. Raw: " + cleaned.slice(0, 400),
      lessonText: "LLM response parse failure.",
      paramTweaks: [],
      recommendation: "tweak_and_retry",
      similarPastCount: 0,
      similarPastVerdicts: [],
      confidence: 0.1,
    };
  }

  // Coerce to FineTuneSuggestion shape with safe defaults.
  const paramTweaks: ParamTweak[] = Array.isArray(obj.paramTweaks)
    ? obj.paramTweaks
        .filter((t: any) => t && typeof t.param === "string")
        .map((t: any) => ({
          param: String(t.param),
          from: Number(t.from) || 0,
          to: Number(t.to) || 0,
          reason: String(t.reason ?? ""),
        }))
    : [];

  const regimeFilter: RegimeFilter | undefined =
    obj.regimeFilter && typeof obj.regimeFilter === "object" && obj.regimeFilter !== null
      ? {
          onlyTradeIn: Array.isArray(obj.regimeFilter.onlyTradeIn)
            ? obj.regimeFilter.onlyTradeIn.map(String)
            : [],
          reason: String(obj.regimeFilter.reason ?? ""),
        }
      : undefined;

  const alternativeStrategy: AlternativeStrategy | undefined =
    obj.alternativeStrategy && typeof obj.alternativeStrategy === "object"
      ? {
          strategyId: String(obj.alternativeStrategy.strategyId ?? ""),
          reason: String(obj.alternativeStrategy.reason ?? ""),
        }
      : undefined;

  const recommendation: FineTuneRecommendation = (() => {
    const r = String(obj.recommendation ?? "tweak_and_retry");
    if (
      r === "tweak_and_retry" ||
      r === "try_alternative" ||
      r === "regime_filter" ||
      r === "abandon"
    ) {
      return r;
    }
    return "tweak_and_retry";
  })();

  const confidence = Math.max(0, Math.min(1, Number(obj.confidence) || 0.3));

  return {
    diagnosis: String(obj.diagnosis ?? ""),
    lessonText: String(obj.lessonText ?? obj.diagnosis ?? ""),
    paramTweaks,
    regimeFilter,
    alternativeStrategy,
    recommendation,
    similarPastCount: 0, // populated by caller
    similarPastVerdicts: [], // populated by caller
    confidence,
  };
}

// ── applyFineTune (pure) ────────────────────────────────────────────────────

export interface AppliedFineTune {
  config: BacktestConfig;
  notes: string[]; // human-readable list of what was changed
}

/**
 * Apply a FineTuneSuggestion to a BacktestConfig, producing a modified config
 * ready for re-run. Pure function — no LLM, no DB.
 *
 * Applies (in order):
 *   1. alternativeStrategy (if present + recommendation === "try_alternative")
 *      → swaps strategyId + resets strategyParams to the new strategy's defaults
 *   2. paramTweaks → patches strategyParams with the from→to values
 *
 * regimeFilter is NOT applied (the engine doesn't support regime gating yet) —
 * it's surfaced as a note so the UI can show "Regime filter suggested but not
 * enforced — trade this manually only in: ranging, low-vol".
 *
 * For "abandon" recommendations, returns the config unchanged with a note —
 * the UI should refuse to re-run.
 */
export function applyFineTune(
  config: BacktestConfig,
  suggestion: FineTuneSuggestion
): AppliedFineTune {
  const notes: string[] = [];
  let newConfig: BacktestConfig = { ...config };
  let newParams = { ...(config.strategyParams ?? {}) };

  // 1. Alternative strategy swap.
  if (
    suggestion.alternativeStrategy &&
    suggestion.recommendation === "try_alternative" &&
    suggestion.alternativeStrategy.strategyId
  ) {
    const altId = suggestion.alternativeStrategy.strategyId;
    const altDef = getStrategyById(altId);
    if (altDef) {
      // Use the strategy's declared defaultParams (authoritative source).
      newParams = { ...altDef.defaultParams };
      newConfig = { ...newConfig, strategyId: altId, strategyParams: newParams };
      notes.push(
        `Swapped strategy → ${altDef.name} (${altDef.category}). Reason: ${suggestion.alternativeStrategy.reason}`
      );
    } else {
      notes.push(
        `Alternative strategy "${altId}" not found in registry — keeping original strategy.`
      );
    }
  }

  // 2. Param tweaks.
  let tweaksApplied = 0;
  for (const tweak of suggestion.paramTweaks) {
    if (tweak.param in newParams || Object.keys(newParams).length === 0) {
      const oldValue = newParams[tweak.param];
      if (typeof oldValue === "number" && oldValue === tweak.from) {
        newParams[tweak.param] = tweak.to;
        notes.push(`${tweak.param}: ${tweak.from} → ${tweak.to} (${tweak.reason})`);
        tweaksApplied++;
      } else if (typeof oldValue === "number") {
        // The "from" doesn't match the current value — apply anyway but note it.
        newParams[tweak.param] = tweak.to;
        notes.push(
          `${tweak.param}: ${oldValue} → ${tweak.to} (LLM expected from=${tweak.from}; current was ${oldValue}) — ${tweak.reason}`
        );
        tweaksApplied++;
      } else if (!(tweak.param in newParams)) {
        // New param not in the original set — add it.
        newParams[tweak.param] = tweak.to;
        notes.push(`${tweak.param}: (new) → ${tweak.to} — ${tweak.reason}`);
        tweaksApplied++;
      }
    }
  }
  if (suggestion.paramTweaks.length > 0 && tweaksApplied === 0) {
    notes.push(
      `LLM proposed ${suggestion.paramTweaks.length} param tweaks but none matched existing params (${suggestion.paramTweaks.map((t) => t.param).join(", ")}).`
    );
  }
  newConfig.strategyParams = newParams;

  // 3. Regime filter — advisory only (engine doesn't support gating).
  if (suggestion.regimeFilter) {
    notes.push(
      `Regime filter suggested (advisory — not auto-enforced): only trade in ${suggestion.regimeFilter.onlyTradeIn.join(", ")}. ${suggestion.regimeFilter.reason}`
    );
  }

  // 4. Abandon recommendation.
  if (suggestion.recommendation === "abandon") {
    notes.unshift(
      `⚠ Recommendation: ABANDON. The LLM suggests this hypothesis has been tried enough times and is not worth retrying. Config returned unchanged.`
    );
    return { config, notes };
  }

  if (notes.length === 0) {
    notes.push("No changes applied — suggestion had no actionable tweaks.");
  }

  return { config: newConfig, notes };
}
