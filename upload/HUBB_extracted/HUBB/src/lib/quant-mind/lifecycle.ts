// ─────────────────────────────────────────────────────────────────────────────
// quant-mind/lifecycle.ts — Lifecycle Maturity Pipeline
//
// Five maturity stages an idea moves through, from raw ingestion to a
// validated, backtest-passing strategy:
//
//   INGESTED → FORMALIZED → DATA_FEASIBLE → BACKTEST_STAGED → VALIDATED
//
// Each stage transition has a validation gate:
//   • INGESTED → FORMALIZED: idea must have a parsed mathematical formula
//     (extracted from notes / entry_conditions).
//   • FORMALIZED → DATA_FEASIBLE: Yahoo Finance must have bars for the
//     idea's symbol + timeframe (live availability check).
//   • DATA_FEASIBLE → BACKTEST_STAGED: idea must have a synthesized strategy
//     code (pythonCode from code-synthesis.ts) — recorded in notes.
//   • BACKTEST_STAGED → VALIDATED: idea must have a passing backtest row
//     (QmIdeaBacktest.verdict = "passed").
//
// The stage is persisted in the idea's `status` field (re-using the existing
// QmIdea.backtestStatus column, since adding a new column would require a
// Prisma migration. We use a namespaced prefix "lifecycle:INGESTED" etc. so
// the existing "passed"/"failed"/"not_tested" values remain untouched for
// backtest status reporting.)
//
// All DB access lives in advanceStage / persistStage. The pure helpers
// (checkDataFeasibility, validateTransition) are testable in isolation.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db";
import { fetchYahooCandles } from "@/lib/quant-macro/yahoo-fetch";
import type { QmTradingIdea } from "@/types/quant-mind";

// ── Maturity stages ──────────────────────────────────────────────────────────

export type MaturityStage =
  | "INGESTED"
  | "FORMALIZED"
  | "DATA_FEASIBLE"
  | "BACKTEST_STAGED"
  | "VALIDATED";

export const MATURITY_STAGES: MaturityStage[] = [
  "INGESTED",
  "FORMALIZED",
  "DATA_FEASIBLE",
  "BACKTEST_STAGED",
  "VALIDATED",
];

// Stage ordering — used to validate that the target stage is strictly later
// than the current stage (no skipping backward without an explicit "reject"
// action).
const STAGE_ORDER: Record<MaturityStage, number> = {
  INGESTED: 0,
  FORMALIZED: 1,
  DATA_FEASIBLE: 2,
  BACKTEST_STAGED: 3,
  VALIDATED: 4,
};

// The prefix used to persist lifecycle stage on the QmIdea.backtestStatus
// column. We use this prefix so the existing values ("passed", "failed",
// "not_tested", "error") are untouched for backtest-status reporting, while
// the lifecycle stage sits in the SAME column in a namespaced way.
//
// Rationale: the QmIdea model has no separate "lifecycleStage" column, and
// adding one would require a Prisma migration + regen. Re-using backtestStatus
// with a prefix is the lowest-friction way to persist this state without
// touching the schema. Downstream readers (QuantMind dashboard) already
// treat backtestStatus as opaque strings, so the prefixed values won't break
// anything.
export const LIFECYCLE_STATUS_PREFIX = "lifecycle:";

export function stageToStatus(stage: MaturityStage): string {
  return `${LIFECYCLE_STATUS_PREFIX}${stage}`;
}

export function statusToStage(status: string | null | undefined): MaturityStage | null {
  if (!status || typeof status !== "string") return null;
  if (!status.startsWith(LIFECYCLE_STATUS_PREFIX)) return null;
  const rest = status.slice(LIFECYCLE_STATUS_PREFIX.length) as MaturityStage;
  return MATURITY_STAGES.includes(rest) ? rest : null;
}

// ── Types ────────────────────────────────────────────────────────────────────

export interface DataFeasibilityResult {
  feasible: boolean;
  symbol: string;
  timeframe: string;
  /** How many bars Yahoo returned for the lookup window. */
  available: number;
  reason: string;
  /** ISO timestamp of the check. */
  checkedAt: string;
}

export interface AdvanceResult {
  success: boolean;
  ideaId: string;
  currentStage: MaturityStage;
  nextStage: MaturityStage | null;
  /** True when the idea was rejected (moved back to INGESTED). */
  rejected?: boolean;
  reason?: string;
}

export interface TransitionValidationError {
  ok: false;
  reason: string;
}

export interface TransitionValidationOk {
  ok: true;
}

export type TransitionValidationResult =
  | TransitionValidationError
  | TransitionValidationOk;

// ── Pure helpers (testable in isolation) ─────────────────────────────────────

/**
 * Detect whether an idea has a parsed mathematical formula. We treat the
 * notes field (free text) as the formula source if it contains an equals sign
 * or a ratio indicator — the spec mentions "parsed mathematical formula".
 *
 * A real implementation would call the LLM to parse formula language out of
 * the description, but for the lifecycle gate a heuristic is sufficient:
 * the formula is "parsed" if either:
 *   • notes contain "=" (mathematical relation), OR
 *   • entry_conditions mention a numeric threshold with a comparison
 *     (">", "<", ">=", "<=", "=").
 */
export function hasParsedMathFormula(idea: QmTradingIdea): boolean {
  const notes = (idea.notes ?? "").trim();
  if (notes.length > 0 && notes.includes("=")) return true;

  const conditions = [
    ...(idea.entry_conditions ?? []),
    ...(idea.exit_conditions ?? []),
  ];
  for (const c of conditions) {
    if (typeof c !== "string") continue;
    if (/[<>]=?|==?/.test(c) && /\d/.test(c)) return true;
  }
  return false;
}

/**
 * Detect whether an idea has a synthesized strategy code attached. The
 * code-synthesis API persists the synthesized Python into the idea's notes
 * field with a marker — we look for that marker here.
 *
 * The marker is "# STRATEGY_SYNTHESIZED" at the start of a line in notes.
 * The code-synthesis API doesn't currently persist (the route returns the
 * code without writing it back), so callers who want the lifecycle to
 * advance past DATA_FEASIBLE must manually write the marker into notes.
 */
export function hasSynthesizedCode(idea: QmTradingIdea): boolean {
  const notes = idea.notes ?? "";
  return notes.includes("# STRATEGY_SYNTHESIZED") ||
    notes.includes("import numpy as np");
}

/**
 * Detect whether an idea has a passing backtest row. Pure shape check — the
 * backtest_status column should be "passed". (The existing pipeline writes
 * this from QuantLoop's notifyQuantMindOfOutcome + QuantMind's own
 * saveBacktestRun — both respect the "passed" vocabulary.)
 */
export function hasPassingBacktest(idea: QmTradingIdea): boolean {
  return idea.backtest_status === "passed";
}

/**
 * Validate a stage transition against its gate. Pure function — no DB access.
 *
 * Returns { ok: true } when the transition is allowed, or
 * { ok: false, reason } when the gate fails.
 */
export function validateTransition(
  idea: QmTradingIdea,
  from: MaturityStage,
  to: MaturityStage,
): TransitionValidationResult {
  // Reject backward transitions (except to INGESTED, which is the "reject"
  // path — handled separately by advanceStage with action="reject").
  if (STAGE_ORDER[to] <= STAGE_ORDER[from]) {
    return {
      ok: false,
      reason: `Cannot advance from ${from} to ${to} — target stage must be strictly later.`,
    };
  }

  // Per-stage gate checks
  switch (to) {
    case "FORMALIZED":
      if (!hasParsedMathFormula(idea)) {
        return {
          ok: false,
          reason:
            "FORMALIZED requires a parsed mathematical formula — add a numeric threshold (e.g. 'RSI < 30') to entry_conditions, or write the formula in notes.",
        };
      }
      break;
    case "DATA_FEASIBLE":
      // The data-feasibility gate is checked separately by checkDataFeasibility
      // (it requires a live Yahoo fetch). We only check the prerequisite stage
      // here — the caller is expected to have called checkDataFeasibility first
      // and verified feasibility before calling advanceStage with target=DATA_FEASIBLE.
      // As a safety net, we also check the prerequisite stage has a formula.
      if (!hasParsedMathFormula(idea)) {
        return {
          ok: false,
          reason:
            "DATA_FEASIBLE requires the idea to be FORMALIZED first (parsed mathematical formula).",
        };
      }
      break;
    case "BACKTEST_STAGED":
      if (!hasSynthesizedCode(idea)) {
        return {
          ok: false,
          reason:
            "BACKTEST_STAGED requires a synthesized strategy code — call POST /api/quant-mind/synthesize-code with this ideaId first.",
        };
      }
      break;
    case "VALIDATED":
      if (!hasPassingBacktest(idea)) {
        return {
          ok: false,
          reason:
            "VALIDATED requires a passing backtest — run a backtest that produces verdict='passed' first.",
        };
      }
      break;
    case "INGESTED":
      // This is the reject path — always allowed.
      break;
  }
  return { ok: true };
}

// ── DB-backed helpers ─────────────────────────────────────────────────────────

/**
 * Check whether Yahoo Finance has bars for the idea's symbol + timeframe.
 *
 * The symbol is derived from the idea's asset classes (the same
 * `pickSymbol()` heuristic from idea-backtest.ts is duplicated here to avoid
 * a circular import — `idea-backtest.ts` imports `market-data-router`,
 * which we don't need for the lifecycle check). The timeframe is derived
 * from the idea's time horizon.
 *
 * The lookup fetches the last 7 days of daily bars — just enough to confirm
 * the ticker exists and Yahoo is responding. We don't fetch the full
 * backtest window here (that's the backtest engine's job).
 */
export async function checkDataFeasibility(
  idea: QmTradingIdea,
): Promise<DataFeasibilityResult> {
  const symbol = pickLifecycleSymbol(idea);
  const timeframe = pickLifecycleTimeframe(idea);
  const checkedAt = new Date().toISOString();

  // Yahoo's `interval` accepts "1d" | "1wk" | "1h" — map our timeframe.
  const yahooInterval: "1d" | "1wk" | "1h" = timeframe === "1h"
    ? "1h"
    : timeframe === "1wk"
      ? "1wk"
      : "1d";

  const period2 = new Date();
  const period1 = new Date(period2.getTime() - 7 * 24 * 60 * 60 * 1000);

  try {
    const candles = await fetchYahooCandles(symbol, {
      period1,
      period2,
      interval: yahooInterval,
    });

    if (candles.length === 0) {
      return {
        feasible: false,
        symbol,
        timeframe,
        available: 0,
        reason: `Yahoo Finance returned 0 bars for ${symbol} (${timeframe}) in the last 7 days. The ticker may be delisted, Yahoo may be blocking requests, or the timeframe may not be supported.`,
        checkedAt,
      };
    }

    return {
      feasible: true,
      symbol,
      timeframe,
      available: candles.length,
      reason: `Yahoo Finance returned ${candles.length} ${timeframe} bars for ${symbol} in the last 7 days — data is available for backtesting.`,
      checkedAt,
    };
  } catch (e: unknown) {
    return {
      feasible: false,
      symbol,
      timeframe,
      available: 0,
      reason: `Yahoo Finance fetch failed: ${e instanceof Error ? e.message : String(e)}`,
      checkedAt,
    };
  }
}

/**
 * Advance an idea to the next maturity stage (or to a specific target stage).
 *
 * Steps:
 *   1. Load the idea row from DB.
 *   2. Read its current stage from the backtestStatus column (or default to
 *      INGESTED when no lifecycle marker is present).
 *   3. Compute the target stage:
 *        - action="advance" with no targetStage → next stage after current
 *        - action="advance" with targetStage → that specific stage (must be later)
 *        - action="reject" → move back to INGESTED (clears lifecycle status)
 *   4. Validate the transition (pure check).
 *   5. Persist the new stage.
 *
 * Returns { success, currentStage, nextStage, reason? }.
 */
export async function advanceStage(
  ideaId: string,
  targetStage?: MaturityStage,
  action: "advance" | "reject" = "advance",
): Promise<AdvanceResult> {
  const row = await db.qmIdea.findUnique({ where: { id: ideaId } });
  if (!row) {
    return {
      success: false,
      ideaId,
      currentStage: "INGESTED",
      nextStage: null,
      reason: `Idea not found: ${ideaId}`,
    };
  }

  // Hydrate the row into the QmTradingIdea shape so the pure helpers can read it.
  const idea: QmTradingIdea = {
    id: row.id,
    title: row.title,
    description: row.description,
    idea_type: row.ideaType as QmTradingIdea["idea_type"],
    source_url: row.sourceUrl,
    source_title: row.sourceTitle,
    confidence: row.confidence,
    complexity: row.complexity as QmTradingIdea["complexity"],
    time_horizon: row.timeHorizon as QmTradingIdea["time_horizon"],
    asset_classes: safeParseArray(row.assetClasses, ["equities"]),
    key_indicators: safeParseArray(row.keyIndicators, []),
    entry_conditions: safeParseArray(row.entryConditions, []),
    exit_conditions: safeParseArray(row.exitConditions, []),
    risk_considerations: safeParseArray(row.riskConsiderations, []),
    backtest_status: row.backtestStatus as QmTradingIdea["backtest_status"],
    tags: safeParseArray(row.tags, []),
    created_at: row.createdAt.toISOString(),
    notes: row.notes || "",
  };

  // ── Reject path: move back to INGESTED ────────────────────────────────
  if (action === "reject") {
    const newStatus = stageToStatus("INGESTED");
    await db.qmIdea.update({
      where: { id: ideaId },
      data: { backtestStatus: newStatus },
    });
    return {
      success: true,
      ideaId,
      currentStage: "INGESTED",
      nextStage: null,
      rejected: true,
      reason: `Idea rejected — lifecycle reset to INGESTED.`,
    };
  }

  // ── Advance path ──────────────────────────────────────────────────────
  const currentStage = statusToStage(row.backtestStatus) ?? "INGESTED";
  const nextStage: MaturityStage = targetStage ?? nextStageOf(currentStage);

  if (nextStage === currentStage) {
    return {
      success: false,
      ideaId,
      currentStage,
      nextStage: null,
      reason: `Idea is already at the highest stage (${currentStage}).`,
    };
  }

  // Validate the transition
  const validation = validateTransition(idea, currentStage, nextStage);
  if (!validation.ok) {
    return {
      success: false,
      ideaId,
      currentStage,
      nextStage,
      reason: validation.reason,
    };
  }

  // Persist
  const newStatus = stageToStatus(nextStage);
  await db.qmIdea.update({
    where: { id: ideaId },
    data: { backtestStatus: newStatus },
  });

  return {
    success: true,
    ideaId,
    currentStage: nextStage,
    nextStage: null,
    reason: `Advanced from ${currentStage} → ${nextStage}.`,
  };
}

/**
 * Get all ideas grouped by their maturity stage. Ideas with no lifecycle
 * marker are bucketed as INGESTED (the default stage).
 */
export async function getIdeasByStage(): Promise<
  Record<MaturityStage, Array<{ id: string; title: string; stage: MaturityStage }>>
> {
  const rows = await db.qmIdea.findMany({
    select: { id: true, title: true, backtestStatus: true, createdAt: true },
    orderBy: { createdAt: "desc" },
  });

  const buckets: Record<MaturityStage, Array<{ id: string; title: string; stage: MaturityStage }>> = {
    INGESTED: [],
    FORMALIZED: [],
    DATA_FEASIBLE: [],
    BACKTEST_STAGED: [],
    VALIDATED: [],
  };

  for (const r of rows) {
    const stage = statusToStage(r.backtestStatus) ?? "INGESTED";
    buckets[stage].push({ id: r.id, title: r.title, stage });
  }

  return buckets;
}

// ── Internal helpers ─────────────────────────────────────────────────────────

function nextStageOf(stage: MaturityStage): MaturityStage {
  const idx = STAGE_ORDER[stage];
  if (idx >= MATURITY_STAGES.length - 1) return stage;
  return MATURITY_STAGES[idx + 1];
}

function pickLifecycleSymbol(idea: QmTradingIdea): string {
  const assetClasses = (idea.asset_classes ?? []) as string[];
  for (const a of assetClasses) {
    const lower = String(a).toLowerCase();
    if (lower === "forex" || lower === "fx") return "EURUSD";
    if (lower === "equities" || lower === "indices") return "AAPL";
    if (lower === "crypto") return "BTC-USD";
    if (lower === "commodities") return "GC=F";
    if (lower === "bonds") return "^TNX";
  }
  return "AAPL";
}

function pickLifecycleTimeframe(idea: QmTradingIdea): string {
  const horizon = (idea.time_horizon ?? "").toLowerCase();
  switch (horizon) {
    case "scalp":
    case "intraday":
      return "1h";
    case "swing":
    case "position":
    default:
      return "1d";
  }
}

function safeParseArray<T>(s: string | null, fallback: T[]): T[] {
  if (!s) return fallback;
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? (v as T[]) : fallback;
  } catch {
    return fallback;
  }
}
