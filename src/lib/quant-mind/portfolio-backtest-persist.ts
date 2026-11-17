// ─────────────────────────────────────────────────────────────────────────────
// portfolio-backtest-persist.ts — DB CRUD for QmIdeaPortfolioBacktest rows.
//
// Extracted from portfolio-backtest.ts so the persist layer mirrors the
// single-symbol pattern (idea-backtest.ts holds the runner, idea-backtest-persist.ts
// holds DB CRUD). The route imports the runner from portfolio-backtest.ts and
// these helpers from here.
//
//   • savePortfolioBacktestRun()      — insert a completed run + flip the
//                                        parent idea.backtestStatus.
//   • getLatestPortfolioBacktest()    — fetch the most recent run (UI display).
//   • listPortfolioBacktests()        — history of runs for one idea.
//   • rowToPortfolioBacktest()        — Prisma row → friendly object.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db";
import type {
  PortfolioBacktestResult,
  PerSymbolResult,
  AggregateMetrics,
  PortfolioEquityPoint,
  PortfolioBacktestRow,
} from "@/lib/quant-mind/portfolio-backtest";

export type {
  PortfolioBacktestRow,
  PerSymbolResult,
  AggregateMetrics,
  PortfolioEquityPoint,
};

// ── Save a completed run + flip the parent idea's backtestStatus ────────────

/**
 * Persist a completed portfolio backtest run + flip the parent idea's
 * backtestStatus. Mirrors `saveBacktestRun()` in idea-backtest-persist.ts.
 *
 * @returns The new row id.
 */
export async function savePortfolioBacktestRun(
  run: PortfolioBacktestResult
): Promise<string> {
  const row = {
    ideaId: run.ideaId,
    ideaTitle: run.ideaTitle,
    symbolsJson: JSON.stringify(run.symbols.map((p) => p.symbol)),
    weightsJson: JSON.stringify(run.weights),
    perSymbolJson: JSON.stringify(run.symbols),
    portfolioJson: JSON.stringify(run.portfolio),
    equityCurveJson: JSON.stringify(run.equityCurve),
    totalReturn: run.portfolio.totalReturn,
    sharpeRatio: run.portfolio.sharpe,
    maxDrawdown: run.portfolio.maxDrawdown,
    totalTrades: run.portfolio.totalTrades,
    finalEquity: run.portfolio.finalEquity,
    durationMs: run.durationMs,
    errorMessage: run.error ?? null,
  };

  // Insert + update parent idea's status in one transaction so they
  // never drift apart. A portfolio backtest is "passed" when at least
  // one symbol's verdict is "passed"; "failed" when at least one ran;
  // "not_tested" when all errored.
  const created = await db.$transaction(async (tx) => {
    const bt = await tx.qmIdeaPortfolioBacktest.create({ data: row });

    const anyOk = run.symbols.some((p) => p.ok);
    const anyPassed = run.symbols.some((p) => p.verdict === "passed");
    const newStatus = !anyOk
      ? "not_tested"
      : anyPassed
        ? "passed"
        : "failed";

    await tx.qmIdea
      .update({
        where: { id: run.ideaId },
        data: { backtestStatus: newStatus },
      })
      .catch(() => {
        // Idea not in DB (sample data) — that's fine, the row still
        // stands on its own.
      });

    return bt;
  });

  return created.id;
}

// ── Reads ───────────────────────────────────────────────────────────────────

/**
 * Fetch the latest persisted portfolio backtest for an idea.
 * Returns null when no run exists.
 */
export async function getLatestPortfolioBacktest(
  ideaId: string
): Promise<PortfolioBacktestRow | null> {
  const row = await db.qmIdeaPortfolioBacktest.findFirst({
    where: { ideaId },
    orderBy: { createdAt: "desc" },
  });
  return row ? rowToPortfolioBacktest(row) : null;
}

/**
 * History of portfolio backtests for an idea (newest-first). Used by the
 * UI for the comparison table (mirrors `listBacktests` for single-symbol
 * runs).
 */
export async function listPortfolioBacktests(
  ideaId: string,
  limit = 20
): Promise<PortfolioBacktestRow[]> {
  const rows = await db.qmIdeaPortfolioBacktest.findMany({
    where: { ideaId },
    orderBy: { createdAt: "desc" },
    take: limit,
  });
  return rows.map(rowToPortfolioBacktest);
}

/**
 * Convert a Prisma row (with JSON string fields) to a friendly
 * `PortfolioBacktestRow`. Defensive against malformed/missing JSON.
 */
export function rowToPortfolioBacktest(r: any): PortfolioBacktestRow {
  return {
    id: r.id,
    ideaId: r.ideaId,
    ideaTitle: r.ideaTitle,
    symbols: safeJson<string[]>(r.symbolsJson, []),
    weights: safeJson<Record<string, number>>(r.weightsJson, {}),
    perSymbol: safeJson<PerSymbolResult[]>(r.perSymbolJson, []),
    portfolio: safeJson<AggregateMetrics>(r.portfolioJson, {
      totalReturn: 0,
      sharpe: 0,
      maxDrawdown: 0,
      winRate: 0,
      totalTrades: 0,
      finalEquity: 0,
      initialEquity: 0,
    }),
    equityCurve: safeJson<PortfolioEquityPoint[]>(r.equityCurveJson, []),
    totalReturn: r.totalReturn,
    sharpeRatio: r.sharpeRatio,
    maxDrawdown: r.maxDrawdown,
    totalTrades: r.totalTrades,
    finalEquity: r.finalEquity,
    durationMs: r.durationMs,
    errorMessage: r.errorMessage,
    createdAt:
      r.createdAt instanceof Date
        ? r.createdAt.toISOString()
        : String(r.createdAt),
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
