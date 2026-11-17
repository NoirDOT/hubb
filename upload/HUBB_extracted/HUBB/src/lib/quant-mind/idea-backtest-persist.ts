// ─────────────────────────────────────────────────────────────────────────────
// idea-backtest-persist.ts — DB CRUD for QmIdeaBacktest rows.
//
// Responsibilities:
//   • saveBacktestRun()   — persist a completed IdeaBacktestRun + flip the
//                            parent idea.backtestStatus to passed/failed/error.
//   • getLatestBacktest() — fetch the most recent run for an idea (UI display).
//   • listBacktests()     — history of runs for one idea (learning loop).
//   • getBacktestStats()  — aggregate counts across all ideas (dashboard).
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db";
import type {
  IdeaBacktestRun,
  DataProvenance,
  VerdictRule,
} from "@/lib/quant-mind/idea-backtest";

// ── Shape returned to the API/UI (Prisma row → friendly object) ─────────────

export interface BacktestRow {
  id: string;
  ideaId: string;
  ideaTitle: string;
  matchedStrategy: string;
  matchConfidence: number;
  matchNotes: string;
  config: Record<string, unknown>;
  result: Record<string, unknown> | null;
  // Headline metrics (denormalised for easy display)
  totalReturn: number;
  sharpeRatio: number;
  maxDrawdown: number;
  winRate: number;
  profitFactor: number;
  totalTrades: number;
  finalEquity: number;
  verdict: "passed" | "failed" | "error";
  verdictReason: string;
  /**
   * The verdict rule actually used to classify this run (per-strategy
   * category rule, optionally patched with verdictOverrides). Parsed from
   * `verdictRuleJson`. `null` for rows persisted before this column
   * existed — the UI falls back to displaying the default rule.
   */
  verdictRule: VerdictRule | null;
  /** True when verdictOverrides were applied to the rule (UI cue).
   *  Parsed from `verdictRuleJson._customized`. `false` for legacy rows. */
  verdictRuleCustomized: boolean;
  engineMs: number;
  dataSource: string;
  /** Provenance of the bars used (source + attempted + count + fallbackReason).
   *  Parsed from dataProvenanceJson. `null` for rows persisted before this
   *  field was added (legacy rows have only the `dataSource` column). */
  dataProvenance: DataProvenance | null;
  errorMessage: string | null;
  createdAt: string;
}

function rowToBacktest(r: any): BacktestRow {
  // Parse verdictRuleJson. We persist it as `{ ...rule, _customized: bool }`
  // so the "custom" UI cue survives the round-trip. Legacy rows have this
  // column as null — surface null + false so the UI falls back gracefully.
  const parsedRule = r.verdictRuleJson
    ? safeJson<{ _customized?: boolean } & Record<string, unknown> | null>(
        r.verdictRuleJson,
        null
      )
    : null;
  const verdictRule: VerdictRule | null =
    parsedRule &&
    typeof parsedRule.minTrades === "number" &&
    typeof parsedRule.minSharpe === "number" &&
    typeof parsedRule.minTotalReturn === "number" &&
    typeof parsedRule.maxDrawdown === "number"
      ? {
          minTrades: parsedRule.minTrades,
          minSharpe: parsedRule.minSharpe,
          minTotalReturn: parsedRule.minTotalReturn,
          maxDrawdown: parsedRule.maxDrawdown,
        }
      : null;
  const verdictRuleCustomized = !!parsedRule?._customized;

  return {
    id: r.id,
    ideaId: r.ideaId,
    ideaTitle: r.ideaTitle,
    matchedStrategy: r.matchedStrategy,
    matchConfidence: r.matchConfidence,
    matchNotes: r.matchNotes,
    config: safeJson(r.configJson, {}),
    result: r.resultJson ? safeJson(r.resultJson, null) : null,
    totalReturn: r.totalReturn,
    sharpeRatio: r.sharpeRatio,
    maxDrawdown: r.maxDrawdown,
    winRate: r.winRate,
    profitFactor: r.profitFactor,
    totalTrades: r.totalTrades,
    finalEquity: r.finalEquity,
    verdict: r.verdict,
    verdictReason: r.verdictReason,
    verdictRule,
    verdictRuleCustomized,
    engineMs: r.engineMs,
    dataSource: r.dataSource,
    // Legacy rows (before the dataProvenanceJson column) have this as null —
    // the UI falls back to the `dataSource` string in that case.
    dataProvenance: r.dataProvenanceJson
      ? safeJson<DataProvenance | null>(r.dataProvenanceJson, null)
      : null,
    errorMessage: r.errorMessage,
    createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : String(r.createdAt),
  };
}

function safeJson<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}

// ── Save a completed run + flip the parent idea's backtestStatus ────────────

export async function saveBacktestRun(run: IdeaBacktestRun): Promise<string> {
  const m = run.result?.metrics;
  // Persist the verdict rule actually used (per-strategy category rule,
  // optionally patched with verdictOverrides). We stamp a `_customized`
  // flag into the JSON so the UI can show "(custom)" on re-hydration.
  // Null when the run didn't carry a rule (legacy call sites / engine
  // errors before classification).
  const verdictRuleJson = run.verdictRule
    ? JSON.stringify({ ...run.verdictRule, _customized: !!run.verdictRuleCustomized })
    : null;
  const row = {
    ideaId: run.ideaId,
    ideaTitle: run.ideaTitle,
    matchedStrategy: run.matchedStrategy,
    matchConfidence: run.matchConfidence,
    matchNotes: run.matchNotes,
    configJson: JSON.stringify(run.config),
    resultJson: run.result ? JSON.stringify(run.result) : "",
    totalReturn: m?.totalReturn ?? 0,
    sharpeRatio: m?.sharpeRatio ?? 0,
    maxDrawdown: m?.maxDrawdown ?? 0,
    winRate: m?.winRate ?? 0,
    profitFactor: m?.profitFactor ?? 0,
    totalTrades: m?.totalTrades ?? 0,
    finalEquity: run.result?.finalEquity ?? 0,
    verdict: run.verdict,
    verdictReason: run.verdictReason,
    engineMs: run.engineMs,
    dataSource: run.dataSource,
    // Persist the provenance blob so the GET endpoint can re-hydrate the
    // "Real data: Alpaca, 1247 bars" / "Synthetic (fallback: ...)" badge.
    // Null when the run didn't carry provenance (legacy call sites).
    dataProvenanceJson: run.dataProvenance ? JSON.stringify(run.dataProvenance) : null,
    verdictRuleJson,
    errorMessage: run.errorMessage ?? null,
  };

  // Insert the backtest row + update the parent idea's status in one
  // transaction so they never drift apart.
  const created = await db.$transaction(async (tx) => {
    const bt = await tx.qmIdeaBacktest.create({ data: row });

    // Flip the parent idea's backtestStatus. Map verdict → BacktestStatus.
    // BATCH-QMIND-1 fix: verdict="error" → backtestStatus="error" (was
    // "not_tested", contradicting the AUDIT-Q3 fix that QuantLoop writes when
    // a hypothesis errors out). QuantMind's own backtest errors must surface
    // as "error" so the dashboard counts them consistently with QuantLoop.
    const newStatus =
      run.verdict === "passed"
        ? "passed"
        : run.verdict === "failed"
          ? "failed"
          : "error"; // error → keep as "error" so the dashboard shows it

    // Only flip if the idea exists (sample ideas aren't in the DB).
    await tx.qmIdea
      .update({
        where: { id: run.ideaId },
        data: { backtestStatus: newStatus },
      })
      .catch(() => {
        // Idea not in DB (sample data) — that's fine, the backtest row
        // still stands on its own.
      });

    return bt;
  });

  return created.id;
}

// ── Reads ───────────────────────────────────────────────────────────────────

export async function getLatestBacktest(ideaId: string): Promise<BacktestRow | null> {
  const row = await db.qmIdeaBacktest.findFirst({
    where: { ideaId },
    orderBy: { createdAt: "desc" },
  });
  return row ? rowToBacktest(row) : null;
}

export async function listBacktests(
  ideaId: string,
  limit = 20
): Promise<BacktestRow[]> {
  const rows = await db.qmIdeaBacktest.findMany({
    where: { ideaId },
    orderBy: { createdAt: "desc" },
    take: limit,
  });
  return rows.map(rowToBacktest);
}

/**
 * List backtest rows across ALL ideas (used by the bulk-export endpoint).
 * Sorted newest-first by default. Optional `limit` (default 1000) caps the
 * result for safety — the export endpoint shouldn't try to stream a million
 * rows.
 */
export async function listAllBacktests(limit = 1000): Promise<BacktestRow[]> {
  const rows = await db.qmIdeaBacktest.findMany({
    orderBy: { createdAt: "desc" },
    take: limit,
  });
  return rows.map(rowToBacktest);
}

export interface BacktestStats {
  totalRuns: number;
  passed: number;
  failed: number;
  errored: number;
  avgSharpe: number;
  avgReturn: number;
  bestSharpe: number;
  bestSharpeIdeaId: string | null;
}

export async function getBacktestStats(): Promise<BacktestStats> {
  const rows = await db.qmIdeaBacktest.findMany({
    select: {
      verdict: true,
      sharpeRatio: true,
      totalReturn: true,
      ideaId: true,
    },
  });

  if (rows.length === 0) {
    return {
      totalRuns: 0,
      passed: 0,
      failed: 0,
      errored: 0,
      avgSharpe: 0,
      avgReturn: 0,
      bestSharpe: 0,
      bestSharpeIdeaId: null,
    };
  }

  const passed = rows.filter((r) => r.verdict === "passed").length;
  const failed = rows.filter((r) => r.verdict === "failed").length;
  const errored = rows.filter((r) => r.verdict === "error").length;
  const avgSharpe = rows.reduce((s, r) => s + r.sharpeRatio, 0) / rows.length;
  const avgReturn = rows.reduce((s, r) => s + r.totalReturn, 0) / rows.length;
  let bestSharpe = -Infinity;
  let bestSharpeIdeaId: string | null = null;
  for (const r of rows) {
    if (r.sharpeRatio > bestSharpe) {
      bestSharpe = r.sharpeRatio;
      bestSharpeIdeaId = r.ideaId;
    }
  }

  return {
    totalRuns: rows.length,
    passed,
    failed,
    errored,
    avgSharpe,
    avgReturn,
    bestSharpe,
    bestSharpeIdeaId,
  };
}
