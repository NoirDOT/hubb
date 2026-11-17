// ─── POST /api/quant-mind/backtest-idea ────────────────────────────────────
//
// The Quant Mind → QuantForge backtest link.
//
// Takes a trading idea (either a persisted QmIdea id, or an inline idea
// payload for sample / LLM-extracted ideas that aren't in the DB yet),
// auto-maps it to a backtest config (strategy + symbol + timeframe) using
// the idea's metadata, runs the QuantForge event-driven engine, and — when
// the idea is persisted — writes the verdict back to QmIdea.backtestStatus
// plus a compact result summary in QmIdea.notes.
//
// Request body:
//   {
//     id?:   string                 // persisted QmIdea id (optional)
//     idea?: QmTradingIdea          // inline idea (used when id absent)
//     overrides?: {
//       strategyId?, symbol?, timeframe?, startDate?, endDate?,
//       initialCapital?, bars?
//     }
//   }
//
// Response:
//   {
//     result:    BacktestResult,    // full engine output
//     mapping:   IdeaBacktestMapping,
//     ideaId:    string | null,
//     updatedStatus: "passed" | "failed" | null,   // null if idea wasn't persisted
//     persisted: boolean
//   }

import { NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { db } from "@/lib/db";
import { runBacktest } from "@/lib/backtest/engine";
import type { BacktestConfig } from "@/lib/backtest/types";
import {
  resolveIdeaBacktestMapping,
  defaultBacktestDateRange,
  verdictForBacktest,
} from "@/lib/quant-mind/idea-backtest-map";
import { getAllIdeas } from "@/lib/quant-mind/persist";
import type {
  AssetClass,
  BacktestStatus,
  Complexity,
  IdeaType,
  QmTradingIdea,
  TimeHorizon,
} from "@/types/quant-mind";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function parseArr<T>(v: unknown, fallback: T[]): T[] {
  if (Array.isArray(v)) return v as T[];
  if (typeof v === "string") {
    try {
      const p = JSON.parse(v);
      return Array.isArray(p) ? (p as T[]) : fallback;
    } catch {
      return fallback;
    }
  }
  return fallback;
}

/** Normalize an inline idea payload (camelCase or snake_case) into QmTradingIdea. */
function normalizeIdea(raw: any): QmTradingIdea {
  return {
    id: raw.id ?? `inline-${Date.now()}`,
    title: raw.title ?? "Untitled idea",
    description: raw.description ?? "",
    idea_type: (raw.idea_type ?? raw.ideaType ?? "general_insight") as IdeaType,
    source_url: raw.source_url ?? raw.sourceUrl ?? "",
    source_title: raw.source_title ?? raw.sourceTitle ?? "Inline idea",
    confidence: Number(raw.confidence ?? 0.5),
    complexity: (raw.complexity ?? "medium") as Complexity,
    time_horizon: (raw.time_horizon ?? raw.timeHorizon ?? "swing") as TimeHorizon,
    asset_classes: parseArr<AssetClass>(
      raw.asset_classes ?? raw.assetClasses,
      ["equities"],
    ),
    key_indicators: parseArr<string>(raw.key_indicators ?? raw.keyIndicators, []),
    entry_conditions: parseArr<string>(
      raw.entry_conditions ?? raw.entryConditions,
      [],
    ),
    exit_conditions: parseArr<string>(
      raw.exit_conditions ?? raw.exitConditions,
      [],
    ),
    risk_considerations: parseArr<string>(
      raw.risk_considerations ?? raw.riskConsiderations,
      [],
    ),
    backtest_status: (raw.backtest_status ?? raw.backtestStatus ??
      "not_tested") as BacktestStatus,
    tags: parseArr<string>(raw.tags, []),
    created_at: raw.created_at ?? raw.createdAt ?? new Date().toISOString(),
    notes: raw.notes ?? "",
  };
}

export async function POST(request: Request) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const overrides = body.overrides ?? {};

  // ── Resolve the idea (DB lookup by id, else inline payload) ──────────────
  let idea: QmTradingIdea | null = null;
  let ideaId: string | null = null;
  let persisted = false;

  if (body.id) {
    ideaId = body.id;
    try {
      const all = await getAllIdeas();
      const found = all.find((i) => i.id === body.id);
      if (found) {
        idea = found;
        persisted = true;
      }
    } catch (e) {
      console.error("[backtest-idea] DB lookup failed:", e);
    }
    if (!idea && body.idea) {
      idea = normalizeIdea(body.idea);
    }
  } else if (body.idea) {
    idea = normalizeIdea(body.idea);
    ideaId = idea.id;
  }

  if (!idea) {
    return NextResponse.json(
      { error: "Provide either `id` (persisted QmIdea) or `idea` (inline payload)." },
      { status: 400 },
    );
  }

  // ── Map idea → backtest config ───────────────────────────────────────────
  const mapping = resolveIdeaBacktestMapping(idea, overrides);
  const { startDate, endDate } = defaultBacktestDateRange();

  const config: BacktestConfig = {
    strategyId: mapping.strategyId,
    symbol: mapping.symbol,
    startDate: overrides.startDate ?? startDate,
    endDate: overrides.endDate ?? endDate,
    initialCapital: overrides.initialCapital ?? 100000,
    commissionPerTrade: 1,
    slippagePct: 0.001,
    positionSizePct: 100,
    strategyParams: {},
    timeframe: mapping.timeframe,
    bars: mapping.bars,
    dataSource: "synthetic",
  };

  // ── Mark as "testing" while the engine runs (only if persisted) ──────────
  // Using updateMany instead of update: if the idea was deleted between the
  // getAllIdeas() read above and this write (e.g. a background
  // crawl/cleanup job, or the idea was a transient/sample one), that's a
  // benign "0 rows affected" outcome — not an error worth throwing
  // Prisma's P2025 for and printing a stack trace on every occurrence.
  if (persisted && ideaId) {
    try {
      await db.qmIdea.updateMany({
        where: { id: ideaId },
        data: { backtestStatus: "testing" },
      });
    } catch (e) {
      console.warn("[backtest-idea] could not set testing status:", e);
    }
  }

  // ── Run the QuantForge backtest engine ───────────────────────────────────
  let result;
  try {
    result = runBacktest(config);
  } catch (e: unknown) {
    // Restore not_tested on failure so the badge doesn't get stuck on "testing"
    if (persisted && ideaId) {
      try {
        await db.qmIdea.updateMany({
          where: { id: ideaId },
          data: { backtestStatus: "not_tested" },
        });
      } catch {
        /* noop */
      }
    }
    return NextResponse.json(
      { error: (e instanceof Error ? e.message : "Backtest engine failed") },
      { status: 500 },
    );
  }

  const verdict = verdictForBacktest(result);

  // ── Persist the verdict + compact summary back to the idea ───────────────
  let updatedStatus: "passed" | "failed" | null = null;
  if (persisted && ideaId) {
    const summary = {
      backtestId: result.id,
      ranAt: new Date().toISOString(),
      strategyId: mapping.strategyId,
      strategyName: mapping.strategyName,
      symbol: mapping.symbol,
      timeframe: mapping.timeframe,
      startDate: result.startDate,
      endDate: result.endDate,
      finalEquity: result.finalEquity,
      totalReturn: result.metrics.totalReturn,
      sharpe: result.metrics.sharpeRatio,
      maxDrawdown: result.metrics.maxDrawdown,
      winRate: result.metrics.winRate,
      totalTrades: result.metrics.totalTrades,
      verdict,
    };
    try {
      const { count } = await db.qmIdea.updateMany({
        where: { id: ideaId },
        data: {
          backtestStatus: verdict,
          notes: JSON.stringify(summary),
        },
      });
      if (count > 0) {
        updatedStatus = verdict;
      } else {
        console.warn(`[backtest-idea] idea ${ideaId} no longer exists — verdict computed but not persisted`);
      }
    } catch (e) {
      console.warn("[backtest-idea] could not persist verdict:", e);
    }
  }

  return NextResponse.json({
    result,
    mapping,
    ideaId,
    updatedStatus,
    persisted,
  });
}
