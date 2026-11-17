// ─── /api/quant-mind/lifecycle — maturity pipeline ─────────────────────────
//
// GET:  Returns all ideas grouped by maturity stage.
//       Response: { stages: { INGESTED: [...], FORMALIZED: [...], ... },
//                   totals: { INGESTED: n, ... } }
//
// POST: { ideaId: string, action: "advance" | "reject", targetStage?: string }
//       Advances or rejects an idea through the pipeline.
//       Response: { success, ideaId, currentStage, nextStage, reason? }

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import {
  advanceStage,
  getIdeasByStage,
  checkDataFeasibility,
  MATURITY_STAGES,
  type MaturityStage,
} from "@/lib/quant-mind/lifecycle";
import { db } from "@/lib/db";
import type { QmTradingIdea } from "@/types/quant-mind";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function isMaturityStage(v: unknown): v is MaturityStage {
  return typeof v === "string" && (MATURITY_STAGES as string[]).includes(v);
}

// ── GET: ideas grouped by stage ───────────────────────────────────────────────

export async function GET(req: NextRequest) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }

  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "unknown";
  const rl = rateLimit(`get:quant-mind-lifecycle:${ip}`, 10);
  if (!rl.ok) {
    return NextResponse.json(
      {
        error: `Rate limit: max 10 requests/minute. Retry in ${Math.ceil(rl.retryAfterMs / 1000)}s.`,
      },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) },
      },
    );
  }

  try {
    const stages = await getIdeasByStage();
    const totals: Record<string, number> = {};
    for (const stage of MATURITY_STAGES) {
      totals[stage] = stages[stage].length;
    }
    return NextResponse.json({
      stages,
      totals,
      stageOrder: MATURITY_STAGES,
      _source: "live",
    });
  } catch (e: unknown) {
    console.error("[/api/quant-mind/lifecycle] GET failed:", e);
    return NextResponse.json(
      {
        error: e instanceof Error ? e.message : "Lifecycle fetch failed",
        _source: "live",
      },
      { status: 500 },
    );
  }
}

// ── POST: advance or reject ──────────────────────────────────────────────────

export async function POST(req: NextRequest) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }

  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "unknown";
  const rl = rateLimit(`post:quant-mind-lifecycle:${ip}`, 10);
  if (!rl.ok) {
    return NextResponse.json(
      {
        error: `Rate limit: max 10 requests/minute. Retry in ${Math.ceil(rl.retryAfterMs / 1000)}s.`,
      },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) },
      },
    );
  }

  try {
    const body: any = await req.json().catch(() => ({}));
    const ideaId: string | undefined = body.ideaId;
    const action: "advance" | "reject" = body.action === "reject" ? "reject" : "advance";
    const targetStageRaw: unknown = body.targetStage;

    if (!ideaId || typeof ideaId !== "string") {
      return NextResponse.json(
        { error: "Missing required field: ideaId (string)" },
        { status: 400 },
      );
    }

    let targetStage: MaturityStage | undefined;
    if (targetStageRaw !== undefined) {
      if (!isMaturityStage(targetStageRaw)) {
        return NextResponse.json(
          {
            error: `Invalid targetStage: ${String(targetStageRaw)}. Must be one of ${MATURITY_STAGES.join(", ")}.`,
          },
          { status: 400 },
        );
      }
      targetStage = targetStageRaw;
    }

    // Special case: when advancing to DATA_FEASIBLE, the gate requires a live
    // Yahoo Finance availability check. Run that here and surface its result
    // in the response — if feasibility fails, we DON'T advance, and the
    // caller can see why.
    let feasibility: Awaited<ReturnType<typeof checkDataFeasibility>> | null = null;
    if (action === "advance" && targetStage === "DATA_FEASIBLE") {
      const ideaRow = await db.qmIdea.findUnique({ where: { id: ideaId } });
      if (!ideaRow) {
        return NextResponse.json(
          { error: `Idea not found: ${ideaId}` },
          { status: 404 },
        );
      }
      const idea: QmTradingIdea = {
        id: ideaRow.id,
        title: ideaRow.title,
        description: ideaRow.description,
        idea_type: ideaRow.ideaType as QmTradingIdea["idea_type"],
        source_url: ideaRow.sourceUrl,
        source_title: ideaRow.sourceTitle,
        confidence: ideaRow.confidence,
        complexity: ideaRow.complexity as QmTradingIdea["complexity"],
        time_horizon: ideaRow.timeHorizon as QmTradingIdea["time_horizon"],
        asset_classes: safeParseArray(ideaRow.assetClasses, ["equities"]),
        key_indicators: safeParseArray(ideaRow.keyIndicators, []),
        entry_conditions: safeParseArray(ideaRow.entryConditions, []),
        exit_conditions: safeParseArray(ideaRow.exitConditions, []),
        risk_considerations: safeParseArray(ideaRow.riskConsiderations, []),
        backtest_status: ideaRow.backtestStatus as QmTradingIdea["backtest_status"],
        tags: safeParseArray(ideaRow.tags, []),
        created_at: ideaRow.createdAt.toISOString(),
        notes: ideaRow.notes || "",
      };
      feasibility = await checkDataFeasibility(idea);
      if (!feasibility.feasible) {
        return NextResponse.json({
          success: false,
          ideaId,
          currentStage: "FORMALIZED",
          nextStage: "DATA_FEASIBLE",
          reason: `Data feasibility check failed: ${feasibility.reason}`,
          feasibility,
          _source: "live",
        });
      }
    }

    const result = await advanceStage(ideaId, targetStage, action);

    return NextResponse.json({
      ...result,
      feasibility,
      _source: "live",
    });
  } catch (e: unknown) {
    console.error("[/api/quant-mind/lifecycle] POST failed:", e);
    return NextResponse.json(
      {
        error: e instanceof Error ? e.message : "Lifecycle advance failed",
        _source: "live",
      },
      { status: 500 },
    );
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
