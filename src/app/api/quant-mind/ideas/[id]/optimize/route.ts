// ─────────────────────────────────────────────────────────────────────────────
// POST /api/quant-mind/ideas/[id]/optimize
//
// Runs advanced analysis on a trading idea by reusing the existing engine:
//   • "optimization"  → grid search over strategy params (top 5 by Sharpe)
//   • "walk_forward"  → split bars into N folds; train on 0..i, test on i+1
//   • "monte_carlo"   → bootstrap-shuffle trade order 1000× for equity dist
//
// The idea is resolved from the DB only:
//   1. DB lookup by id (real persisted idea)
//   2. Live ideas via getAllIdeas (covers transform logic)
// BATCH-QMIND: sample-data fallback removed — DB is the single source of truth.
//
// Real bars are fetched server-side via fetchRealBarsForIdea — the body never
// accepts raw bars (those would be huge + untrusted). Returns the raw result
// from the analysis function so the UI can render tab-specific views.
// ─────────────────────────────────────────────────────────────────────────────

import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { parseOptionalBody } from "@/lib/api-validate";
import { getAllIdeas } from "@/lib/quant-mind/persist";
import { fetchRealBarsForIdea } from "@/lib/quant-mind/idea-backtest";
import {
  optimizeIdeaStrategy,
  runWalkForwardForIdea,
  runMonteCarloForIdea,
} from "@/lib/quant-mind/idea-optimization";
import type { QmTradingIdea } from "@/types/quant-mind";
// BATCH-QMIND: sampleIdeas import removed — DB is the single source of truth.

export const dynamic = "force-dynamic";
export const maxDuration = 120;

type AnalysisType = "optimization" | "walk_forward" | "monte_carlo";

interface PostBody {
  analysisType?: AnalysisType;
  paramGrid?: Record<string, number[]>;
  maxCombinations?: number;
  numSimulations?: number;
  numFolds?: number;
}

// Zod schema for the optional POST body. Body is optional — when missing, the
// handler runs the default "optimization" analysis. Numeric fields are bounded
// to prevent runaway compute (grid explosions, MC sample floods, fold storms).
const OptimizeBodySchema = z
  .object({
    analysisType: z
      .enum(["optimization", "walk_forward", "monte_carlo"])
      .optional(),
    paramGrid: z
      .record(z.string(), z.array(z.number().finite()).max(1000))
      .optional(),
    maxCombinations: z.number().finite().int().positive().max(100_000).optional(),
    numSimulations: z.number().finite().int().positive().max(10_000).optional(),
    numFolds: z.number().finite().int().positive().max(50).optional(),
  })
  .passthrough();

// ── Idea resolver: DB → getAllIdeas ───────────────────────────────────────────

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
    console.error("[optimize] DB lookup failed:", e);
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

// ── POST handler ────────────────────────────────────────────────────────────

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  // ── Auth gate (no-op when auth disabled) ────────────────────────────────
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }

  // ── Rate limit: 20/min per IP (many backtests — grid search / WFA / MC) ─
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anonymous";
  const rl = rateLimit(`post:optimize:${ip}`, 20);
  if (!rl.ok) {
    return NextResponse.json(
      { error: "Rate limit exceeded. Retry shortly." },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) },
      }
    );
  }

  const { id } = await params;

  let body: PostBody = {};
  const parsed = await parseOptionalBody(req, OptimizeBodySchema);
  if (parsed instanceof NextResponse) return parsed;
  if (parsed) body = parsed as PostBody;

  const analysisType: AnalysisType =
    body.analysisType === "optimization" ||
    body.analysisType === "walk_forward" ||
    body.analysisType === "monte_carlo"
      ? body.analysisType
      : "optimization";

  const idea = await resolveIdea(id);
  if (!idea) {
    return NextResponse.json(
      // BATCH-QMIND: sample-data fallback removed — 404 when idea not in DB.
      { error: `Idea ${id} not found.` },
      { status: 404 }
    );
  }

  // Fetch real bars server-side. The analysis functions also call
  // fetchRealBarsForIdea when no bars are supplied, but we do it once here
  // and thread the bars through so we only hit the router a single time.
  const fetched = await fetchRealBarsForIdea(idea);
  const realBars = fetched.bars;

  try {
    if (analysisType === "optimization") {
      const result = await optimizeIdeaStrategy(idea, {
        realBars,
        paramGrid: body.paramGrid,
        maxCombinations: body.maxCombinations,
      });
      return NextResponse.json({ analysisType, ideaId: id, result });
    }
    if (analysisType === "walk_forward") {
      const result = await runWalkForwardForIdea(idea, {
        realBars,
        numFolds: body.numFolds,
      });
      return NextResponse.json({ analysisType, ideaId: id, result });
    }
    // monte_carlo
    const result = await runMonteCarloForIdea(idea, {
      realBars,
      numSimulations: body.numSimulations,
    });
    return NextResponse.json({ analysisType, ideaId: id, result });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json(
      { error: `Analysis failed: ${msg}` },
      { status: 500 }
    );
  }
}
