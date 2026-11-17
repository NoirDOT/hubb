// ─────────────────────────────────────────────────────────────────────────────
// hypothesis-graph.ts — The self-improving loop's memory.
//
// This is the "Fine-tune" piece from the 6-part quant loop
// (Research → Code → Backtest → Live → Post-mortem → Fine-tune).
// It persists every backtest as a structural "hypothesis lesson" row
// keyed by a fingerprint (strategyType|assetClass|timeframe|indicatorKey)
// so that when a NEW idea is tested, we can find similar past hypotheses
// and feed their lessons back into the next strategy generation.
//
// Two layers:
//   1. Structural recording (cheap, no LLM) — called on EVERY backtest.
//      Writes fingerprint + verdict + failureMode + metrics. The
//      lessonText / suggestionJson stay null until the user clicks
//      "Fine-tune" (which triggers the LLM post-mortem in fine-tune-engine.ts).
//   2. Querying — findSimilarHypotheses() returns past lessons matching
//      a fingerprint so the fine-tune engine can say "you've tried this
//      3 times in bull regimes and it failed each time for reason X".
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db";
import type { BacktestConfig, BacktestResult } from "@/lib/backtest/types";
import type { QmTradingIdea } from "@/types/quant-mind";
import type { VerdictRule, DataProvenance } from "./idea-backtest";

// ── Failure modes ───────────────────────────────────────────────────────────
//
// Categorized by a PURE function (no LLM) from the backtest result + config.
// The category drives the fine-tune engine's prompt — each mode has a
// different remediation strategy.

export type FailureMode =
  | "insufficient_data" // engine error / too few bars to run
  | "too_few_trades" // totalTrades < minTrades (signal-starved)
  | "low_sharpe" // sharpe < minSharpe (no risk-adjusted edge)
  | "high_drawdown" // maxDrawdown > threshold (blew up)
  | "negative_return" // totalReturn <= 0 (lost money)
  | "low_winrate" // winRate < 0.35 (signal is wrong, not just unlucky)
  | "engine_error" // verdict === "error" (uncaught throw)
  | "passed"; // verdict === "passed" (positive lesson — still recorded)

export const FAILURE_MODE_LABELS: Record<FailureMode, string> = {
  insufficient_data: "Insufficient data",
  too_few_trades: "Too few trades",
  low_sharpe: "Low Sharpe ratio",
  high_drawdown: "Excessive drawdown",
  negative_return: "Negative return",
  low_winrate: "Low win rate",
  engine_error: "Engine error",
  passed: "Passed",
};

/**
 * Categorize the failure mode of a backtest run from its result + config +
 * the verdict rule that was applied. Pure function — no LLM, no DB.
 *
 * Priority order (first match wins):
 *   1. verdict === "error"  → engine_error
 *   2. verdict === "passed" → passed
 *   3. barsFetched < 30 (or result null) → insufficient_data
 *   4. totalTrades < minTrades → too_few_trades
 *   5. maxDrawdown worse than threshold → high_drawdown
 *   6. sharpe < minSharpe → low_sharpe
 *   7. totalReturn <= minTotalReturn → negative_return
 *   8. winRate < 0.35 → low_winrate
 *   9. fallback → low_sharpe (catch-all for edge cases)
 */
export function categorizeFailureMode(
  verdict: "passed" | "failed" | "error",
  result: BacktestResult | null,
  rule: VerdictRule,
  dataProvenance?: DataProvenance | null
): FailureMode {
  if (verdict === "error") return "engine_error";
  if (verdict === "passed") return "passed";

  // For "failed" verdicts, drill into WHY.
  const m = result?.metrics;
  const barsFetched = dataProvenance?.barsFetched ?? 0;
  if (!result || !m) return "insufficient_data";
  if (barsFetched > 0 && barsFetched < 30) return "insufficient_data";

  if (m.totalTrades < rule.minTrades) return "too_few_trades";
  // m.maxDrawdown is a POSITIVE number (engine.ts:519 computes (peak-equity)/peak,
  // metrics.ts:86-93 take max of that — also positive). The previous check
  // `m.maxDrawdown < -rule.maxDrawdown` compared positive to negative — always
  // false — so every drawdown failure fell through to the catch-all low_sharpe
  // at line 89, breaking the self-improving loop's signal for high_drawdown.
  // Caught in the second audit pass.
  if (m.maxDrawdown > rule.maxDrawdown) return "high_drawdown";
  if (m.sharpeRatio < rule.minSharpe) return "low_sharpe";
  if (m.totalReturn <= rule.minTotalReturn) return "negative_return";
  if (m.winRate < 0.35) return "low_winrate";

  return "low_sharpe"; // catch-all
}

/**
 * Extract a one-line detail string from the verdict reason + result.
 * Used as `failureModeDetail` on the lesson row so the UI can show a
 * crisp reason without re-parsing the full verdictReason.
 */
export function extractFailureDetail(
  mode: FailureMode,
  result: BacktestResult | null,
  verdictReason: string,
  rule: VerdictRule
): string {
  const m = result?.metrics;
  switch (mode) {
    case "engine_error":
      return verdictReason.slice(0, 200);
    case "insufficient_data":
      return "Not enough market data to produce a statistically meaningful result.";
    case "too_few_trades":
      return `Only ${m?.totalTrades ?? 0} trades (need ≥ ${rule.minTrades}) — signal is too rare.`;
    case "high_drawdown":
      return `Max drawdown ${((m?.maxDrawdown ?? 0) * 100).toFixed(1)}% exceeds ${(rule.maxDrawdown * 100).toFixed(0)}% limit.`;
    case "low_sharpe":
      return `Sharpe ${m?.sharpeRatio.toFixed(2) ?? "n/a"} below ${rule.minSharpe} threshold — no risk-adjusted edge.`;
    case "negative_return":
      return `Total return ${m?.totalReturn.toFixed(2) ?? 0}% ≤ ${rule.minTotalReturn} — strategy lost money.`;
    case "low_winrate":
      return `Win rate ${((m?.winRate ?? 0) * 100).toFixed(0)}% — signal direction is wrong more often than right.`;
    case "passed":
      return `Passed: Sharpe ${m?.sharpeRatio.toFixed(2) ?? "n/a"}, return ${m?.totalReturn.toFixed(2) ?? 0}%, DD ${((m?.maxDrawdown ?? 0) * 100).toFixed(1)}%.`;
    default:
      return verdictReason.slice(0, 200);
  }
}

// ── Fingerprint ─────────────────────────────────────────────────────────────

/**
 * The primary indicator slug extracted from the config's strategyParams.
 * Used as the 4th fingerprint part so "RSI mean-reversion" and "Bollinger
 * mean-reversion" are distinguishable in the graph.
 *
 * Returns "" when no recognizable indicator is present.
 */
export function extractIndicatorKey(config: BacktestConfig): string {
  const params = (config.strategyParams ?? {}) as Record<string, unknown>;
  const strategyId = config.strategyId ?? "";
  // Heuristic: look at param names + strategyId for indicator hints.
  const allText = (
    strategyId +
    " " +
    Object.keys(params).join(" ")
  ).toLowerCase();

  if (allText.includes("rsi")) return "rsi";
  if (allText.includes("bb") || allText.includes("bollinger")) return "bb";
  if (allText.includes("ma") || allText.includes("sma") || allText.includes("ema")) return "ma";
  if (allText.includes("macd")) return "macd";
  if (allText.includes("atr")) return "atr";
  if (allText.includes("donchian") || allText.includes("channel")) return "donchian";
  if (allText.includes("breakout")) return "breakout";
  if (allText.includes("carry")) return "carry";
  if (allText.includes("zscore") || allText.includes("z-score")) return "zscore";
  return "";
}

/**
 * Normalize the strategy type for the fingerprint.
 *
 * The translator's `matchedStrategy` is a display name like "RSI Mean Reversion"
 * or "MA Crossover". We map it down to a coarse strategy family so similar
 * strategies cluster together in the graph.
 */
export function normalizeStrategyType(matchedStrategy: string): string {
  const s = matchedStrategy.toLowerCase();
  if (s.includes("mean") || s.includes("reversion") || s.includes("rsi")) return "mean_reversion";
  if (s.includes("momentum")) return "momentum";
  if (s.includes("breakout") || s.includes("donchian") || s.includes("channel")) return "breakout";
  if (s.includes("carry")) return "carry";
  if (s.includes("ma") || s.includes("crossover") || s.includes("trend")) return "trend";
  return "default";
}

/**
 * Normalize the asset class for the fingerprint.
 * Picks the FIRST asset class from the idea's list (the primary one).
 * "multi" when the idea spans 2+ classes and we can't pick one.
 */
export function normalizeAssetClass(idea: QmTradingIdea): string {
  const classes = idea.asset_classes ?? [];
  if (classes.length === 0) return "multi";
  if (classes.length === 1) return classes[0];
  // Multiple — try to pick the most specific, else "multi".
  return "multi";
}

/**
 * Compute the full fingerprint string for a backtest run.
 * Format: "strategyType|assetClass|timeframe|indicatorKey"
 *
 * This is the key used to find "similar past hypotheses" — two runs with the
 * same fingerprint tested essentially the same hypothesis and their lessons
 * should inform each other.
 */
export function computeFingerprint(
  idea: QmTradingIdea,
  config: BacktestConfig,
  matchedStrategy: string
): string {
  const strategyType = normalizeStrategyType(matchedStrategy);
  const assetClass = normalizeAssetClass(idea);
  const timeframe = config.timeframe ?? "";
  const indicatorKey = extractIndicatorKey(config);
  return [strategyType, assetClass, timeframe, indicatorKey]
    .filter(Boolean)
    .join("|");
}

// ── Structural recording (cheap, no LLM) ────────────────────────────────────

export interface RecordLessonInput {
  ideaId: string;
  backtestId: string;
  ideaTitle: string;
  idea: QmTradingIdea;
  config: BacktestConfig;
  matchedStrategy: string;
  verdict: "passed" | "failed" | "error";
  verdictReason: string;
  result: BacktestResult | null;
  rule: VerdictRule;
  dataProvenance?: DataProvenance | null;
  regimeLabel?: string | null;
}

/**
 * Record a structural hypothesis-lesson row for a completed backtest.
 *
 * Called on EVERY backtest (fire-and-forget from the backtest route after
 * saveBacktestRun). Writes the fingerprint + verdict + failureMode + metrics
 * but leaves `lessonText` / `suggestionJson` null — those are populated only
 * when the user clicks "Fine-tune" (which triggers the LLM post-mortem).
 *
 * Never throws — a recording failure must not break the backtest response.
 * Returns the created row id on success, null on failure.
 */
export async function recordStructuralLesson(
  input: RecordLessonInput
): Promise<string | null> {
  try {
    const mode = categorizeFailureMode(
      input.verdict,
      input.result,
      input.rule,
      input.dataProvenance
    );
    const detail = extractFailureDetail(
      mode,
      input.result,
      input.verdictReason,
      input.rule
    );
    const fingerprint = computeFingerprint(
      input.idea,
      input.config,
      input.matchedStrategy
    );
    const strategyType = normalizeStrategyType(input.matchedStrategy);
    const assetClass = normalizeAssetClass(input.idea);
    const indicatorKey = extractIndicatorKey(input.config);
    const m = input.result?.metrics;

    const row = await db.qmHypothesisLesson.create({
      data: {
        ideaId: input.ideaId,
        backtestId: input.backtestId,
        ideaTitle: input.ideaTitle,
        fingerprint,
        strategyType,
        assetClass,
        timeframe: input.config.timeframe ?? "",
        indicatorKey,
        regimeLabel: input.regimeLabel ?? null,
        verdict: input.verdict,
        failureMode: mode,
        failureModeDetail: detail,
        // lessonText + suggestionJson stay null until fine-tune is clicked
        lessonText: null,
        suggestionJson: null,
        sharpeRatio: m?.sharpeRatio ?? 0,
        maxDrawdown: m?.maxDrawdown ?? 0,
        totalTrades: m?.totalTrades ?? 0,
        totalReturn: m?.totalReturn ?? 0,
        dataSource: input.dataProvenance?.source ?? "synthetic",
      },
    });
    return row.id;
  } catch (e) {
    console.error("[hypothesis-graph] recordStructuralLesson failed:", e);
    return null;
  }
}

// ── Querying ────────────────────────────────────────────────────────────────

export interface SimilarHypothesis {
  id: string;
  ideaId: string;
  ideaTitle: string;
  fingerprint: string;
  strategyType: string;
  assetClass: string;
  timeframe: string;
  indicatorKey: string;
  regimeLabel: string | null;
  verdict: "passed" | "failed" | "error";
  failureMode: FailureMode | string;
  failureModeDetail: string;
  lessonText: string | null;
  suggestionJson: string | null;
  sharpeRatio: number;
  maxDrawdown: number;
  totalTrades: number;
  totalReturn: number;
  dataSource: string;
  createdAt: string;
}

function rowToSimilar(r: any): SimilarHypothesis {
  return {
    id: r.id,
    ideaId: r.ideaId,
    ideaTitle: r.ideaTitle,
    fingerprint: r.fingerprint,
    strategyType: r.strategyType,
    assetClass: r.assetClass,
    timeframe: r.timeframe,
    indicatorKey: r.indicatorKey,
    regimeLabel: r.regimeLabel ?? null,
    verdict: r.verdict,
    failureMode: r.failureMode,
    failureModeDetail: r.failureModeDetail ?? "",
    lessonText: r.lessonText ?? null,
    suggestionJson: r.suggestionJson ?? null,
    sharpeRatio: r.sharpeRatio,
    maxDrawdown: r.maxDrawdown,
    totalTrades: r.totalTrades,
    totalReturn: r.totalReturn,
    dataSource: r.dataSource,
    createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : String(r.createdAt),
  };
}

/**
 * Find similar past hypotheses for a new/existing idea.
 *
 * Matches on the EXACT fingerprint first (strategyType|assetClass|timeframe|indicatorKey).
 * If fewer than `minResults` exact matches exist, widens to same strategyType +
 * assetClass (ignoring timeframe + indicator) so the fine-tune engine still
 * has historical context.
 *
 * Returns the most recent matches first. Excludes the lesson for the current
 * backtestId (so we don't match ourselves).
 */
export async function findSimilarHypotheses(
  fingerprint: string,
  opts: { limit?: number; minResults?: number; excludeBacktestId?: string } = {}
): Promise<SimilarHypothesis[]> {
  const limit = opts.limit ?? 10;
  const minResults = opts.minResults ?? 3;
  const excludeId = opts.excludeBacktestId;

  // 1. Exact fingerprint match.
  const exact = await db.qmHypothesisLesson.findMany({
    where: {
      fingerprint,
      ...(excludeId ? { backtestId: { not: excludeId } } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: limit,
  });
  if (exact.length >= minResults) {
    return exact.map(rowToSimilar);
  }

  // 2. Widen: same strategyType + assetClass (first two fingerprint parts).
  const parts = fingerprint.split("|");
  const strategyType = parts[0] ?? "";
  const assetClass = parts[1] ?? "";
  if (!strategyType || !assetClass) {
    return exact.map(rowToSimilar);
  }
  const widened = await db.qmHypothesisLesson.findMany({
    where: {
      strategyType,
      assetClass,
      ...(excludeId ? { backtestId: { not: excludeId } } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: limit,
  });
  // Merge + dedupe by id, keep the exact matches first.
  const seen = new Set(exact.map((r) => r.id));
  const merged = [...exact];
  for (const r of widened) {
    if (!seen.has(r.id)) {
      merged.push(r);
      seen.add(r.id);
    }
    if (merged.length >= limit) break;
  }
  return merged.map(rowToSimilar);
}

/**
 * Find the lesson row for a specific backtest (so the fine-tune endpoint
 * can populate its lessonText + suggestionJson in place).
 */
export async function findLessonByBacktestId(
  backtestId: string
): Promise<SimilarHypothesis | null> {
  const row = await db.qmHypothesisLesson.findFirst({
    where: { backtestId },
  });
  return row ? rowToSimilar(row) : null;
}

/**
 * Update a lesson row with the LLM-generated lesson text + suggestion.
 * Called by the fine-tune endpoint after the post-mortem runs.
 */
export async function populateLesson(
  lessonId: string,
  lessonText: string,
  suggestionJson: string
): Promise<void> {
  await db.qmHypothesisLesson.update({
    where: { id: lessonId },
    data: { lessonText, suggestionJson },
  });
}

// ── Aggregate stats for the Hypothesis Graph page ───────────────────────────

export interface HypothesisGraphStats {
  totalLessons: number;
  passed: number;
  failed: number;
  errored: number;
  lessonsWithLLMAnalysis: number; // lessonText != null
  byFailureMode: Record<string, number>;
  byStrategyType: Record<string, number>;
  byAssetClass: Record<string, number>;
  topNegativeLessons: SimilarHypothesis[]; // most recent failed lessons WITH lessonText
  topPositiveLessons: SimilarHypothesis[]; // most recent passed lessons
  repeatFingerprints: { fingerprint: string; count: number; lastVerdict: string }[];
}

/**
 * Aggregate stats across the whole hypothesis graph.
 * Used by the HypothesisGraphPage to render the dashboard.
 */
export async function getHypothesisGraphStats(
  limit = 1000
): Promise<HypothesisGraphStats> {
  const rows = await db.qmHypothesisLesson.findMany({
    orderBy: { createdAt: "desc" },
    take: limit,
  });

  const byFailureMode: Record<string, number> = {};
  const byStrategyType: Record<string, number> = {};
  const byAssetClass: Record<string, number> = {};
  const fingerprintCounts: Record<string, { count: number; lastVerdict: string; lastAt: Date }> = {};

  let passed = 0;
  let failed = 0;
  let errored = 0;
  let withLLM = 0;

  for (const r of rows) {
    byFailureMode[r.failureMode] = (byFailureMode[r.failureMode] ?? 0) + 1;
    byStrategyType[r.strategyType] = (byStrategyType[r.strategyType] ?? 0) + 1;
    byAssetClass[r.assetClass] = (byAssetClass[r.assetClass] ?? 0) + 1;
    if (r.verdict === "passed") passed++;
    else if (r.verdict === "failed") failed++;
    else errored++;
    if (r.lessonText) withLLM++;

    const fp = r.fingerprint;
    if (!fingerprintCounts[fp]) {
      fingerprintCounts[fp] = { count: 0, lastVerdict: r.verdict, lastAt: r.createdAt };
    }
    fingerprintCounts[fp].count++;
    if (r.createdAt >= fingerprintCounts[fp].lastAt) {
      fingerprintCounts[fp].lastVerdict = r.verdict;
      fingerprintCounts[fp].lastAt = r.createdAt;
    }
  }

  const repeatFingerprints = Object.entries(fingerprintCounts)
    .filter(([, v]) => v.count >= 2)
    .map(([fingerprint, v]) => ({ fingerprint, count: v.count, lastVerdict: v.lastVerdict }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  // Top negative lessons (failed + has lessonText)
  const topNegativeLessons = rows
    .filter((r) => r.verdict === "failed" && r.lessonText)
    .slice(0, 5)
    .map(rowToSimilar);

  // Top positive lessons (passed)
  const topPositiveLessons = rows
    .filter((r) => r.verdict === "passed")
    .slice(0, 5)
    .map(rowToSimilar);

  return {
    totalLessons: rows.length,
    passed,
    failed,
    errored,
    lessonsWithLLMAnalysis: withLLM,
    byFailureMode,
    byStrategyType,
    byAssetClass,
    topNegativeLessons,
    topPositiveLessons,
    repeatFingerprints,
  };
}

/**
 * List lessons with filters — used by the HypothesisGraphPage's filterable table.
 */
export async function listLessons(opts: {
  strategyType?: string;
  assetClass?: string;
  failureMode?: string;
  verdict?: string;
  limit?: number;
  skip?: number;
} = {}): Promise<{ items: SimilarHypothesis[]; total: number }> {
  const where: any = {};
  if (opts.strategyType) where.strategyType = opts.strategyType;
  if (opts.assetClass) where.assetClass = opts.assetClass;
  if (opts.failureMode) where.failureMode = opts.failureMode;
  if (opts.verdict) where.verdict = opts.verdict;

  const limit = opts.limit ?? 50;
  const skip = opts.skip ?? 0;

  const [rows, total] = await Promise.all([
    db.qmHypothesisLesson.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit,
      skip,
    }),
    db.qmHypothesisLesson.count({ where }),
  ]);

  return { items: rows.map(rowToSimilar), total };
}

/**
 * Check whether a NEW idea (about to be extracted/tested) is similar to any
 * previously-failed hypothesis. Used by the extraction pipeline to tag ideas
 * "⚠ Previously tested — failed for X reason" so we don't repeat mistakes.
 *
 * Returns the most relevant past lesson (if any), or null.
 */
export async function findSimilarLessonForIdea(
  idea: Pick<QmTradingIdea, "asset_classes" | "time_horizon" | "key_indicators" | "idea_type">,
  candidateStrategyType: string,
  candidateTimeframe: string
): Promise<SimilarHypothesis | null> {
  const assetClass = normalizeAssetClass({
    ...({} as QmTradingIdea),
    asset_classes: idea.asset_classes,
  });
  const indicatorKey = extractIndicatorKeyFromText(
    ((Array.isArray(idea.key_indicators) ? idea.key_indicators : []) as string[]).join(" ")
  );

  // Try exact fingerprint match first.
  const fingerprint = [candidateStrategyType, assetClass, candidateTimeframe, indicatorKey]
    .filter(Boolean)
    .join("|");
  const exact = await db.qmHypothesisLesson.findFirst({
    where: { fingerprint, verdict: { in: ["failed", "error"] } },
    orderBy: { createdAt: "desc" },
  });
  if (exact) return rowToSimilar(exact);

  // Widen to strategyType + assetClass.
  const widened = await db.qmHypothesisLesson.findFirst({
    where: {
      strategyType: candidateStrategyType,
      assetClass,
      verdict: { in: ["failed", "error"] },
    },
    orderBy: { createdAt: "desc" },
  });
  return widened ? rowToSimilar(widened) : null;
}

/**
 * Lightweight indicator-key extractor that works off free text (the idea's
 * key_indicators list) rather than a structured BacktestConfig.
 * Used by findSimilarLessonForIdea during extraction.
 */
function extractIndicatorKeyFromText(text: string): string {
  const t = text.toLowerCase();
  if (t.includes("rsi")) return "rsi";
  if (t.includes("bollinger") || t.includes("bb ")) return "bb";
  if (t.includes("macd")) return "macd";
  if (t.includes("atr")) return "atr";
  if (t.includes("moving average") || t.includes("ma ") || t.includes("ema") || t.includes("sma")) return "ma";
  if (t.includes("donchian") || t.includes("channel")) return "donchian";
  if (t.includes("breakout")) return "breakout";
  if (t.includes("carry")) return "carry";
  if (t.includes("zscore") || t.includes("z-score") || t.includes("z score")) return "zscore";
  return "";
}
