// ─────────────────────────────────────────────────────────────────────────────
// GET  /api/quant-mind/ideas/[id]/followup
// POST /api/quant-mind/ideas/[id]/followup
//
// Conversation layer on top of Quant Mind trading ideas — mirrors the AI
// Briefing followup route at /api/quant-macro/ai-brief/followup/route.ts but
// persisted onto QmIdea.followupsJson instead of QmAiBriefing.followupsJson.
//
// GET  → returns the idea's followupsJson array (empty array if null).
//
// POST body: { message: string }
//   1. Resolves the idea (DB → getAllIdeas — DB is the single source of truth).
//   2. Loads existing followupsJson (parsed into IdeaFollowupTurn[]).
//   3. Fetches the latest backtest via getLatestBacktest(id) — gives the
//      assistant the verdict + metrics + translator notes so it can answer
//      "why did this fail" / "what params to tweak".
//   4. Calls runIdeaFollowup() — see src/lib/quant-mind/idea-followup.ts.
//   5. Appends both the user message and the assistant reply to followupsJson.
//   6. Persists via db.qmIdea.update (only if the idea exists in the DB).
//   7. Returns { reply, history }.
//
// Ideas with no DB row → 404 (sample-data fallback was removed).
//
// Tolerant of missing Gemini key — runIdeaFollowup() returns a stub reply
// instead of throwing.
// ─────────────────────────────────────────────────────────────────────────────

import { NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { db } from "@/lib/db";
import { getAllIdeas } from "@/lib/quant-mind/persist";
import { getLatestBacktest } from "@/lib/quant-mind/idea-backtest-persist";
import {
  runIdeaFollowup,
  parseIdeaFollowups,
  type IdeaFollowupTurn,
} from "@/lib/quant-mind/idea-followup";
import type { QmTradingIdea } from "@/types/quant-mind";
// BATCH-QMIND: sample-data fallback removed — DB is the single source of truth.

export const dynamic = "force-dynamic";
export const maxDuration = 60; // Gemini call can take a few seconds

// ── Idea resolver: DB first, then live ideas list ──────────────────────────
//
// Mirrors the resolver in /api/quant-mind/ideas/[id]/backtest/route.ts.
// Returns null when the idea is not in the DB (caller returns 404).

async function resolveIdea(id: string): Promise<QmTradingIdea | null> {
  // 1. Try the DB.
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
    console.error("[idea-followup] DB lookup failed:", e);
  }

  // 2. Try live ideas (DB via getAllIdeas — covers any transform logic).
  const live = await getAllIdeas();
  const fromLive = live.find((i) => i.id === id);
  if (fromLive) return fromLive;

  // BATCH-QMIND: sample-data fallback removed — DB is the single source of truth.
  return null;
}

function safeParse<T>(s: string | null, fallback: T): T {
  if (!s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}

// ── GET: return persisted followup history ──────────────────────────────────

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;

    // For ideas with no DB row, there's nothing persisted — return [].
    const row = await db.qmIdea
      .findUnique({ where: { id }, select: { followupsJson: true } })
      .catch(() => null);

    if (!row) {
      return NextResponse.json({ history: [] });
    }

    const history = parseIdeaFollowups(row.followupsJson);
    return NextResponse.json({ history });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: (e instanceof Error ? e.message : "failed to load follow-ups"), history: [] },
      { status: 500 }
    );
  }
}

// ── POST: send a follow-up message + persist ────────────────────────────────

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  try {
    const { id } = await params;

    let message = "";
    try {
      const body = await req.json();
      message = String(body?.message ?? "").trim();
    } catch {
      // empty / unparseable body
    }
    if (!message) {
      return NextResponse.json(
        { error: "missing or empty 'message' in body" },
        { status: 400 }
      );
    }

    // 1. Resolve the idea.
    const idea = await resolveIdea(id);
    if (!idea) {
      return NextResponse.json(
        { error: `Idea ${id} not found.` },
        { status: 404 }
      );
    }

    // 2. Check whether the idea has a DB row (so we know whether to persist).
    // BATCH-QMIND: sample-data fallback removed — idea must exist in the DB.
    const dbRow = await db.qmIdea
      .findUnique({ where: { id }, select: { followupsJson: true } })
      .catch(() => null);

    const priorHistory = parseIdeaFollowups(dbRow?.followupsJson);

    // 3. Fetch the latest backtest (gives the assistant verdict + metrics).
    let latestBacktest: any = null;
    try {
      latestBacktest = await getLatestBacktest(id);
    } catch (e) {
      console.error("[idea-followup] getLatestBacktest failed:", e);
      // non-fatal — assistant still gets idea context, just no backtest section
    }

    // 4. Run the follow-up.
    const { reply, contextUsed } = await runIdeaFollowup(
      idea,
      message,
      priorHistory,
      latestBacktest
    );

    // 5. Append the user message + assistant reply to the history.
    const now = Date.now();
    const userTurn: IdeaFollowupTurn = {
      role: "user",
      content: message,
      createdAt: now,
      context: contextUsed.backtestId
        ? {
            latestBacktestId: contextUsed.backtestId,
            latestBacktestVerdict: latestBacktest?.verdict,
          }
        : undefined,
    };
    const assistantTurn: IdeaFollowupTurn = {
      role: "assistant",
      content: reply,
      createdAt: now + 1, // ensure assistant turn sorts after user turn
    };

    const updatedHistory: IdeaFollowupTurn[] = [
      ...priorHistory,
      userTurn,
      assistantTurn,
    ];

    // 6. Persist — only if the idea has a DB row.
    // updateMany over update: same rationale as backtest-idea/route.ts — a
    // row deleted between the earlier read and this write is a benign 0-row
    // outcome, not a P2025 worth throwing/logging as an error.
    if (dbRow) {
      try {
        const { count } = await db.qmIdea.updateMany({
          where: { id },
          data: { followupsJson: JSON.stringify(updatedHistory) },
        });
        if (count === 0) {
          console.warn(`[idea-followup] idea ${id} no longer exists — reply generated but not persisted`);
        }
      } catch (e) {
        // Persistence failure is non-fatal — the user still gets the reply.
        // Surface in dev log so it's visible.
        console.error("[idea-followup] failed to persist followupsJson:", e);
      }
    }

    // 7. Return the reply + the full updated history.
    return NextResponse.json({
      reply,
      history: updatedHistory,
      persisted: !!dbRow,
      contextUsed,
    });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: (e instanceof Error ? e.message : "follow-up failed") },
      { status: 500 }
    );
  }
}
