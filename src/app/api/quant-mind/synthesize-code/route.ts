// ─── POST /api/quant-mind/synthesize-code ──────────────────────────────────
//
// Takes { ideaId }, loads the idea from the DB, runs synthesizeStrategyCode,
// and returns the generated Python + numpy + strategy JSON.
//
// The idea is resolved from the DB only (DB lookup by id → getAllIdeas
// fallback, mirroring the strategy-json route's pattern).

import { NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { db } from "@/lib/db";
import { getAllIdeas } from "@/lib/quant-mind/persist";
import { synthesizeStrategyCode } from "@/lib/quant-mind/code-synthesis";
import type { QmTradingIdea } from "@/types/quant-mind";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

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
    console.error("[synthesize-code] DB lookup failed:", e);
  }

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

/** Coerce the QmTradingIdea entry/exit_conditions field (string | string[])
 *  to a clean string[]. */
function coerceStringArray(v: string | string[] | undefined | null): string[] {
  if (!v) return [];
  if (Array.isArray(v)) {
    return v.filter((x): x is string => typeof x === "string" && x.length > 0);
  }
  if (typeof v === "string" && v.trim().length > 0) return [v.trim()];
  return [];
}

export async function POST(req: Request) {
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
  const rl = rateLimit(`post:quant-mind-synthesize-code:${ip}`, 5);
  if (!rl.ok) {
    return NextResponse.json(
      {
        error: `Rate limit: max 5 requests/minute. Retry in ${Math.ceil(rl.retryAfterMs / 1000)}s.`,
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
    if (!ideaId || typeof ideaId !== "string") {
      return NextResponse.json(
        { error: "Missing required field: ideaId (string)" },
        { status: 400 },
      );
    }

    const idea = await resolveIdea(ideaId);
    if (!idea) {
      return NextResponse.json(
        { error: `Idea not found: ${ideaId}` },
        { status: 404 },
      );
    }

    // Surface the idea's notes field as the mathematical-formulas hint when
    // it contains a math-looking expression (= signs, ratios, etc.). The
    // idea-backtest.ts heuristics use `notes` as a freeform-conditions store.
    const mathHint = idea.notes && idea.notes.length > 20 ? idea.notes : undefined;

    const result = await synthesizeStrategyCode({
      id: idea.id,
      title: idea.title,
      description: idea.description,
      mathematicalFormulas: mathHint,
      assetClasses: idea.asset_classes,
      timeHorizon: idea.time_horizon,
      entryConditions: coerceStringArray(idea.entry_conditions),
      exitConditions: coerceStringArray(idea.exit_conditions),
    });

    return NextResponse.json({
      ideaId: idea.id,
      ideaTitle: idea.title,
      pythonCode: result.pythonCode,
      numpyCode: result.numpyCode,
      strategyJson: result.strategyJson,
      modelUsed: result.modelUsed,
      provider: result.provider,
      generatedAt: new Date().toISOString(),
      _source: "live",
    });
  } catch (e: unknown) {
    console.error("[/api/quant-mind/synthesize-code] failed:", e);
    return NextResponse.json(
      {
        error: e instanceof Error ? e.message : "Code synthesis failed",
        _source: "live",
      },
      { status: 500 },
    );
  }
}
