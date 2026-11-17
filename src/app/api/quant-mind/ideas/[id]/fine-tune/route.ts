// ─────────────────────────────────────────────────────────────────────────────
// POST /api/quant-mind/ideas/[id]/fine-tune
//
// Runs the "Fine-tune" agent on the idea's latest backtest:
//   1. Resolves the idea + its latest backtest run.
//   2. Categorizes the failure mode (pure function).
//   3. Finds similar past hypotheses from the graph (the memory).
//   4. Calls the LLM (Gemini) to read the autopsy + history and produce a
//      structured FineTuneSuggestion (diagnosis, param tweaks, regime filter,
//      alternative strategy, recommendation).
//   5. Persists the lesson text + suggestion to the QmHypothesisLesson row
//      (so the NEXT similar idea already knows what was tried).
//   6. Returns { lesson, suggestion, similarHistory }.
//
// This is the "post-mortem" + "fine-tune" pieces of the self-improving loop.
// The actual re-run (applying the suggestion) is a separate endpoint:
//   POST /api/quant-mind/ideas/[id]/fine-tune/apply
// ─────────────────────────────────────────────────────────────────────────────

import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { getAllIdeas } from "@/lib/quant-mind/persist";
import {
  getLatestBacktest,
} from "@/lib/quant-mind/idea-backtest-persist";
import {
  categorizeFailureMode,
  extractFailureDetail,
  computeFingerprint,
  findSimilarHypotheses,
  findLessonByBacktestId,
  populateLesson,
  normalizeAssetClass,
  type FailureMode,
  type SimilarHypothesis,
} from "@/lib/quant-mind/hypothesis-graph";
import {
  runPostMortem,
  type FineTuneSuggestion,
} from "@/lib/quant-mind/fine-tune-engine";
import type { QmTradingIdea } from "@/types/quant-mind";
import type { BacktestConfig, BacktestResult } from "@/lib/backtest/types";
import type { VerdictRule, DataProvenance } from "@/lib/quant-mind/idea-backtest";
import { getVerdictRuleForStrategy } from "@/lib/quant-mind/idea-backtest";
import { emitProgress } from "@/lib/quant-mind/realtime-client";
// BATCH-QMIND: sample-data fallback removed — DB is the single source of truth.

export const dynamic = "force-dynamic";
export const maxDuration = 60; // LLM call can take a few seconds

// ── Idea resolver (mirrors the backtest route's resolver) ───────────────────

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
    console.error("[fine-tune] DB lookup failed:", e);
  }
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

  // ── Rate limit: 10/min per IP (LLM post-mortem call) ───────────────────
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anonymous";
  const rl = rateLimit(`post:fine-tune:${ip}`, 10);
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

  // Realtime clientId (best-effort — lets the UI show a "thinking" timeline).
  const clientId = (req.headers.get("x-qm-client-id") || "").trim();
  const emit = (event: string, data: unknown) => {
    if (clientId) void emitProgress(clientId, event, data);
  };

  emit("fine-tune:start", { ideaId: id });

  // 1. Resolve the idea.
  const idea = await resolveIdea(id);
  if (!idea) {
    return NextResponse.json(
      { error: `Idea ${id} not found in DB or sample data.` },
      { status: 404 }
    );
  }

  // 2. Get the latest backtest for this idea.
  const latestBacktest = await getLatestBacktest(id);
  if (!latestBacktest) {
    return NextResponse.json(
      { error: "No backtest run found for this idea. Run a backtest first." },
      { status: 404 }
    );
  }

  emit("fine-tune:analyzing", { ideaId: id, backtestId: latestBacktest.id });

  // 3. Reconstruct the inputs the post-mortem needs.
  const config = (latestBacktest.config ?? {}) as unknown as BacktestConfig;
  const result = (latestBacktest.result ?? null) as BacktestResult | null;
  const verdict = latestBacktest.verdict;
  const verdictReason = latestBacktest.verdictReason || "";
  const matchedStrategy = latestBacktest.matchedStrategy || "default";
  const matchConfidence = latestBacktest.matchConfidence;
  const dataProvenance = latestBacktest.dataProvenance;
  const rule: VerdictRule =
    latestBacktest.verdictRule ?? getVerdictRuleForStrategy(config.strategyId ?? "");

  // 4. Categorize the failure mode.
  const failureMode = categorizeFailureMode(verdict, result, rule, dataProvenance);
  const failureModeDetail = extractFailureDetail(
    failureMode,
    result,
    verdictReason,
    rule
  );

  // 5. Compute fingerprint + find similar past hypotheses (the memory).
  const fingerprint = computeFingerprint(idea, config, matchedStrategy);
  const similarHistory = await findSimilarHypotheses(fingerprint, {
    limit: 10,
    minResults: 3,
    excludeBacktestId: latestBacktest.id,
  });

  emit("fine-tune:llm-call", {
    ideaId: id,
    similarCount: similarHistory.length,
    failureMode,
  });

  // 6. Fetch the current macro regime label (best-effort — nullable).
  let regimeLabel: string | null = null;
  try {
    const snap = await db.qmMacroSnapshot.findUnique({ where: { id: "current" } });
    if (snap?.regimeLabel) regimeLabel = snap.regimeLabel;
  } catch {
    /* macro snapshot unavailable — fine */
  }

  // 7. Run the LLM post-mortem.
  let postMortem;
  try {
    postMortem = await runPostMortem({
      idea,
      config,
      matchedStrategy,
      matchConfidence,
      verdict,
      verdictReason,
      result,
      rule,
      failureMode,
      failureModeDetail,
      similarHistory,
      regimeLabel,
    });
  } catch (e: unknown) {
    const errMsg = e instanceof Error ? e.message : String(e);
    emit("fine-tune:error", { ideaId: id, error: errMsg });
    return NextResponse.json(
      { error: `Fine-tune LLM call failed: ${errMsg}` },
      { status: 502 }
    );
  }

  // 8. Populate the suggestion's similar-history fields (the LLM doesn't know
  //    the count; we set it from the actual query results).
  const suggestion: FineTuneSuggestion = {
    ...postMortem.suggestion,
    similarPastCount: similarHistory.length,
    similarPastVerdicts: similarHistory.map((h) => h.verdict),
  };

  // 9. Persist the lesson text + suggestion to the QmHypothesisLesson row.
  //    Find the structural lesson row for this backtest (created automatically
  //    when the backtest ran). If it doesn't exist (legacy backtest from
  //    before the hypothesis-graph was wired), we create it here.
  let lessonRow = await findLessonByBacktestId(latestBacktest.id);
  let lessonId: string;
  if (lessonRow) {
    await populateLesson(
      lessonRow.id,
      postMortem.lessonText,
      JSON.stringify(suggestion)
    );
    lessonId = lessonRow.id;
  } else {
    // Legacy backtest — create the lesson row now with the LLM analysis.
    const m = result?.metrics;
    const created = await db.qmHypothesisLesson.create({
      data: {
        ideaId: id,
        backtestId: latestBacktest.id,
        ideaTitle: latestBacktest.ideaTitle,
        fingerprint,
        strategyType: postMortem.suggestion.alternativeStrategy?.strategyId
          ? "default"
          : (matchedStrategy.toLowerCase().includes("mean")
              ? "mean_reversion"
              : matchedStrategy.toLowerCase().includes("momentum")
                ? "momentum"
                : matchedStrategy.toLowerCase().includes("breakout")
                  ? "breakout"
                  : "default"),
        assetClass: normalizeAssetClass(idea),
        timeframe: config.timeframe ?? "",
        indicatorKey: "",
        regimeLabel,
        verdict,
        failureMode,
        failureModeDetail,
        lessonText: postMortem.lessonText,
        suggestionJson: JSON.stringify(suggestion),
        sharpeRatio: m?.sharpeRatio ?? 0,
        maxDrawdown: m?.maxDrawdown ?? 0,
        totalTrades: m?.totalTrades ?? 0,
        totalReturn: m?.totalReturn ?? 0,
        dataSource: dataProvenance?.source ?? latestBacktest.dataSource,
      },
    });
    lessonId = created.id;
  }

  emit("fine-tune:complete", {
    ideaId: id,
    lessonId,
    recommendation: suggestion.recommendation,
    confidence: suggestion.confidence,
  });

  // 10. Return the full post-mortem to the UI.
  return NextResponse.json({
    ideaId: id,
    backtestId: latestBacktest.id,
    lessonId,
    lessonText: postMortem.lessonText,
    suggestion,
    similarHistory,
    failureMode,
    failureModeDetail,
    fingerprint,
    modelUsed: postMortem.modelUsed,
  });
}
