// ─────────────────────────────────────────────────────────────────────────────
// GET /api/quant-mind/ideas/[id]/strategy-json
//
// Returns a portable JSON document describing how the trading idea translates
// into an executable strategy + backtest config. Includes:
//   • idea metadata + free-text conditions
//   • translation match (strategy template + confidence + hits)
//   • strategy definition (paramDefs, category, defaultParams, resolvedParams)
//   • backtestConfig (the exact config the engine consumes)
//   • verdictRule (the pass/fail thresholds)
//   • last backtest result (if one has been run)
//
// Optional query params:
//   • download=1  → sets Content-Disposition: attachment so the browser
//                   downloads the JSON as a file instead of rendering it.
//   • pretty=1    → 2-space indented JSON (default is compact for smaller
//                   payloads; pretty is nicer for human reading / download).
//
// The idea is resolved from the DB only:
//   1. DB lookup by id
//   2. getAllIdeas() (covers any live transform logic)
// BATCH-QMIND: sample-data fallback removed — DB is the single source of truth.
// ─────────────────────────────────────────────────────────────────────────────

import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAllIdeas } from "@/lib/quant-mind/persist";
import { getLatestBacktest } from "@/lib/quant-mind/idea-backtest-persist";
import {
  buildStrategyJson,
  type StrategyJsonBacktestInput,
} from "@/lib/quant-mind/idea-backtest";
import type { QmTradingIdea } from "@/types/quant-mind";
// BATCH-QMIND: sampleIdeas import removed — DB is the single source of truth.

export const dynamic = "force-dynamic";
export const maxDuration = 15;

// ── Idea resolver: DB → getAllIdeas ─────────────────────────────────────────
// (Mirrors the backtest route's resolver. Duplicated rather than shared to
// avoid touching the working backtest route; if this grows, extract to a
// shared `resolveIdeaById` in lib/quant-mind/persist.ts.)

async function resolveIdea(id: string): Promise<QmTradingIdea | null> {
  try {
    const row = await db.qmIdea.findUnique({ where: { id } });
    if (row) {
      return {
        id: row.id,
        title: row.title,
        description: row.description,
        idea_type: row.ideaType as QmTradingIdea["idea_type"],
        source_url: row.sourceUrl,
        source_title: row.sourceTitle,
        confidence: row.confidence,
        complexity: row.complexity as QmTradingIdea["complexity"],
        time_horizon: row.timeHorizon as QmTradingIdea["time_horizon"],
        asset_classes: safeParse(row.assetClasses, ["equities"]),
        key_indicators: safeParse(row.keyIndicators, []),
        entry_conditions: safeParse(row.entryConditions, []),
        exit_conditions: safeParse(row.exitConditions, []),
        risk_considerations: safeParse(row.riskConsiderations, []),
        backtest_status: row.backtestStatus as QmTradingIdea["backtest_status"],
        tags: safeParse(row.tags, []),
        created_at: row.createdAt.toISOString(),
        notes: row.notes || "",
      };
    }
  } catch (e) {
    console.error("[strategy-json] DB lookup failed:", e);
  }

  // BATCH-QMIND: sample-data fallback removed — DB is the single source of truth.
  const live = await getAllIdeas();
  return live.find((i) => i.id === id) ?? null;
}

function safeParse<T>(s: string | null, fallback: T): T {
  if (!s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}

// ── Re-hydrate a DB BacktestRow into the structural shape buildStrategyJson
//    expects. The row's `result` is a parsed JSON blob of the full
//    BacktestResult; we cast the fields we need.
function hydrateLastRun(row: {
  verdict: "passed" | "failed" | "error";
  verdictReason: string;
  engineMs: number;
  dataSource: string;
  createdAt: string;
  result: Record<string, unknown> | null;
}): StrategyJsonBacktestInput {
  const r = row.result as
    | {
        finalEquity?: number;
        config?: { initialCapital?: number };
        metrics?: Record<string, number>;
      }
    | null;
  return {
    verdict: row.verdict,
    verdictReason: row.verdictReason,
    runAt: row.createdAt,
    engineMs: row.engineMs,
    dataSource: row.dataSource,
    result: r && r.metrics
      ? {
          finalEquity: Number(r.finalEquity ?? 0),
          config: { initialCapital: r.config?.initialCapital },
          metrics: {
            totalReturn: Number(r.metrics.totalReturn ?? 0),
            annualizedReturn: Number(r.metrics.annualizedReturn ?? 0),
            sharpeRatio: Number(r.metrics.sharpeRatio ?? 0),
            sortinoRatio: Number(r.metrics.sortinoRatio ?? 0),
            maxDrawdown: Number(r.metrics.maxDrawdown ?? 0),
            winRate: Number(r.metrics.winRate ?? 0),
            profitFactor: Number(r.metrics.profitFactor ?? 0),
            expectancy: Number(r.metrics.expectancy ?? 0),
            totalTrades: Number(r.metrics.totalTrades ?? 0),
          },
        }
      : null,
  };
}

// ── GET handler ──────────────────────────────────────────────────────────────

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const url = new URL(req.url);
  const download = url.searchParams.get("download") === "1";
  const pretty = url.searchParams.get("pretty") === "1" || download;

  const idea = await resolveIdea(id);
  if (!idea) {
    return NextResponse.json(
      // BATCH-QMIND: sample-data fallback removed — return 404 when idea not in DB.
      { error: `Idea ${id} not found.` },
      { status: 404 }
    );
  }

  // Fetch the latest persisted backtest (if any) to populate the `backtest`
  // section of the JSON document.
  let lastRun: StrategyJsonBacktestInput | null = null;
  try {
    const latest = await getLatestBacktest(id);
    if (latest) {
      lastRun = hydrateLastRun({
        verdict: latest.verdict,
        verdictReason: latest.verdictReason,
        engineMs: latest.engineMs,
        dataSource: latest.dataSource,
        createdAt: latest.createdAt,
        result: latest.result,
      });
    }
  } catch (e) {
    // DB read failure shouldn't block JSON generation — just omit the backtest.
    console.error("[strategy-json] getLatestBacktest failed:", e);
  }

  const doc = buildStrategyJson(idea, lastRun);
  const body = pretty ? JSON.stringify(doc, null, 2) : JSON.stringify(doc);

  // Build a filesystem-safe filename from the idea title.
  const slug = idea.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  const filename = `${slug || idea.id}.strategy.json`;

  const headers: Record<string, string> = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  };
  if (download) {
    headers["Content-Disposition"] = `attachment; filename="${filename}"`;
  }

  return new NextResponse(body, { status: 200, headers });
}
