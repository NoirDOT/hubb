// ─────────────────────────────────────────────────────────────────────────────
// POST /api/quant-mind/ideas/[id]/fine-tune/apply
//
// Applies a FineTuneSuggestion to the idea's latest backtest config and
// re-runs the backtest with the modified config. This closes the loop:
//   fail → post-mortem → fine-tune suggestion → apply → re-run → new verdict.
//
// Body: { suggestion: FineTuneSuggestion }
//
// The suggestion is the one returned by POST /api/quant-mind/ideas/[id]/fine-tune.
// We apply it via the pure applyFineTune() function, then re-use the existing
// backtest engine path (same as the overrides re-run in the backtest route).
//
// Returns the new backtest run (same shape as POST /backtest) plus an array
// of human-readable notes explaining what was changed.
// ─────────────────────────────────────────────────────────────────────────────

import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { parseBody } from "@/lib/api-validate";
import { getAllIdeas } from "@/lib/quant-mind/persist";
import {
  getLatestBacktest,
  saveBacktestRun,
} from "@/lib/quant-mind/idea-backtest-persist";
import {
  runIdeaBacktest,
  classifyVerdict,
  getVerdictRuleForStrategy,
  fetchRealBarsForIdea,
  type VerdictRule,
} from "@/lib/quant-mind/idea-backtest";
import { applyFineTune, type FineTuneSuggestion } from "@/lib/quant-mind/fine-tune-engine";
import { recordStructuralLesson, computeFingerprint } from "@/lib/quant-mind/hypothesis-graph";
import { runBacktest } from "@/lib/backtest/engine";
import { emitProgress } from "@/lib/quant-mind/realtime-client";
import { notify } from "@/lib/quant-mind/notifications";
import type { QmTradingIdea } from "@/types/quant-mind";
import type { BacktestConfig } from "@/lib/backtest/types";
// BATCH-QMIND: sample-data fallback removed — DB is the single source of truth.

export const dynamic = "force-dynamic";
export const maxDuration = 60;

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
    console.error("[fine-tune/apply] DB lookup failed:", e);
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

interface ApplyBody {
  suggestion: FineTuneSuggestion;
}

// Zod schema for the required POST body. The shape mirrors
// FineTuneSuggestion exactly. Length caps are generous (these objects
// originate from the LLM post-mortem in fine-tune-engine.ts) but bound
// runaway payloads. `recommendation` is constrained to the four known
// values; downstream code reads `=== "abandon"` to refuse re-runs.
const ApplyBodySchema = z.object({
  suggestion: z
    .object({
      diagnosis: z.string().max(10_000),
      paramTweaks: z
        .array(
          z.object({
            param: z.string().min(1).max(100),
            from: z.number().finite(),
            to: z.number().finite(),
            reason: z.string().max(1_000),
          })
        )
        .max(100),
      regimeFilter: z
        .object({
          onlyTradeIn: z.array(z.string().max(50)).max(20),
          reason: z.string().max(1_000),
        })
        .optional(),
      alternativeStrategy: z
        .object({
          strategyId: z.string().min(1).max(100),
          reason: z.string().max(1_000),
        })
        .optional(),
      recommendation: z.enum([
        "tweak_and_retry",
        "try_alternative",
        "regime_filter",
        "abandon",
      ]),
      similarPastCount: z.number().finite().int().min(0).max(100_000),
      similarPastVerdicts: z.array(z.string().max(100)).max(1_000),
      confidence: z.number().finite().min(0).max(1),
    })
    .passthrough(),
});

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

  // ── Rate limit: 10/min per IP (LLM suggestion apply + backtest re-run) ──
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anonymous";
  const rl = rateLimit(`post:fine-tune-apply:${ip}`, 10);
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
  const clientId = (req.headers.get("x-qm-client-id") || "").trim();
  const emit = (event: string, data: unknown) => {
    if (clientId) void emitProgress(clientId, event, data);
  };

  // 1. Parse + validate the body — we need the suggestion object.
  const parsed = await parseBody(req, ApplyBodySchema);
  if (parsed instanceof NextResponse) return parsed;
  const suggestion: FineTuneSuggestion = parsed.suggestion as FineTuneSuggestion;

  // Refuse to re-run if the LLM said "abandon".
  if (suggestion.recommendation === "abandon") {
    return NextResponse.json(
      {
        error:
          "The fine-tune engine recommends ABANDONING this hypothesis (tried too many times, same failure mode). Config returned unchanged.",
        suggestion,
      },
      { status: 409 }
    );
  }

  emit("fine-tune:apply-start", { ideaId: id, recommendation: suggestion.recommendation });

  // 2. Resolve the idea + latest backtest.
  const idea = await resolveIdea(id);
  if (!idea) {
    return NextResponse.json(
      { error: `Idea ${id} not found.` },
      { status: 404 }
    );
  }
  const latestBacktest = await getLatestBacktest(id);
  if (!latestBacktest) {
    return NextResponse.json(
      { error: "No backtest run found — run a backtest first." },
      { status: 404 }
    );
  }

  // 3. Apply the suggestion to the config (pure function).
  const baseConfig = (latestBacktest.config ?? {}) as unknown as BacktestConfig;
  const { config: tunedConfig, notes } = applyFineTune(baseConfig, suggestion);

  emit("fine-tune:rerun", {
    ideaId: id,
    notes,
    strategyId: tunedConfig.strategyId,
  });

  // 4. Fetch real bars (same path as the backtest route) so the re-run uses
  //    real data, not synthetic.
  const realBarsResult = await fetchRealBarsForIdea(idea);
  const useRealBars = realBarsResult.bars.length > 0;

  // 5. Build the base run from the translator (preserves matchNotes etc.),
  //    then overlay the tuned config + re-run the engine.
  const baseRun = useRealBars
    ? runIdeaBacktest(
        idea,
        { realBars: realBarsResult.bars, dataSource: realBarsResult.source },
        undefined
      )
    : runIdeaBacktest(idea, undefined, undefined);

  const dataProvenance = useRealBars
    ? {
        source: realBarsResult.source,
        attemptedSources: realBarsResult.attemptedSources,
        barsFetched: realBarsResult.bars.length,
      }
    : {
        source: `synthetic (fallback: ${realBarsResult.error || "no real bars"})`,
        attemptedSources: realBarsResult.attemptedSources,
        barsFetched: 0,
        fallbackReason: realBarsResult.error || "no real bars returned",
      };

  baseRun.dataProvenance = dataProvenance;

  // 6. Re-run the engine with the tuned config.
  const t0 = Date.now();
  let finalRun;
  try {
    const result = runBacktest(tunedConfig);
    const cls = classifyVerdict(result, tunedConfig.strategyId);
    finalRun = {
      ...baseRun,
      config: tunedConfig,
      result,
      engineMs: Date.now() - t0,
      verdict: cls.verdict,
      verdictReason: cls.reason,
      verdictRule: cls.rule,
      verdictRuleCustomized: cls.customized,
      matchNotes: baseRun.matchNotes + " [fine-tune applied]",
    };
  } catch (e: unknown) {
    finalRun = {
      ...baseRun,
      config: tunedConfig,
      result: null,
      engineMs: Date.now() - t0,
      verdict: "error" as const,
      errorMessage: e instanceof Error ? e.message : String(e),
      verdictReason: `Engine error: ${e instanceof Error ? e.message : String(e)}`,
      verdictRule: getVerdictRuleForStrategy(tunedConfig.strategyId),
      verdictRuleCustomized: false,
      matchNotes: baseRun.matchNotes + " [fine-tune applied]",
    };
  }

  // 7. Persist the new backtest run.
  const persistedId = await saveBacktestRun(finalRun);

  // 8. Auto-record a structural lesson for the re-run (so the graph learns
  //    from the fine-tune attempt too — did it help or not?).
  const rule: VerdictRule =
    finalRun.verdictRule ?? getVerdictRuleForStrategy(tunedConfig.strategyId);
  void recordStructuralLesson({
    ideaId: id,
    backtestId: persistedId,
    ideaTitle: finalRun.ideaTitle,
    idea,
    config: tunedConfig,
    matchedStrategy: finalRun.matchedStrategy,
    verdict: finalRun.verdict,
    verdictReason: finalRun.verdictReason,
    result: finalRun.result,
    rule,
    dataProvenance: finalRun.dataProvenance,
  });

  // 9. Notify (did the fine-tune help?).
  try {
    const improved =
      finalRun.verdict === "passed" && latestBacktest.verdict !== "passed";
    await notify({
      type: improved ? "success" : finalRun.verdict === "passed" ? "success" : "info",
      title: improved
        ? "Fine-tune succeeded — backtest now PASSES"
        : `Fine-tune re-run: ${finalRun.verdict}`,
      message: `"${finalRun.ideaTitle}" — ${notes[0] ?? "applied suggestion"}. Sharpe ${finalRun.result?.metrics?.sharpeRatio.toFixed(2) ?? "n/a"}.`,
      entityType: "backtest",
      entityId: persistedId,
    });
  } catch {
    /* swallow */
  }

  emit("fine-tune:apply-complete", {
    ideaId: id,
    persistedId,
    verdict: finalRun.verdict,
    improved: finalRun.verdict === "passed" && latestBacktest.verdict !== "passed",
  });

  // 10. Return the new run + the applied notes.
  const m = finalRun.result?.metrics;
  const equityCurve = finalRun.result?.equityCurve ?? [];
  const step = Math.max(1, Math.floor(equityCurve.length / 60));
  const sampledCurve = equityCurve.filter((_, i) => i % step === 0);
  const trades = finalRun.result?.trades ?? [];

  return NextResponse.json({
    ideaId: finalRun.ideaId,
    ideaTitle: finalRun.ideaTitle,
    matchedStrategy: finalRun.matchedStrategy,
    matchConfidence: finalRun.matchConfidence,
    matchNotes: finalRun.matchNotes,
    config: finalRun.config,
    verdict: finalRun.verdict,
    verdictReason: finalRun.verdictReason,
    verdictRule: finalRun.verdictRule ?? null,
    verdictRuleCustomized: !!finalRun.verdictRuleCustomized,
    engineMs: finalRun.engineMs,
    dataSource: finalRun.dataSource,
    dataProvenance,
    errorMessage: finalRun.errorMessage,
    runAt: finalRun.runAt,
    metrics: m
      ? {
          totalReturn: m.totalReturn,
          annualizedReturn: m.annualizedReturn,
          buyAndHoldReturn: m.buyAndHoldReturn,
          alpha: m.alpha,
          sharpeRatio: m.sharpeRatio,
          sortinoRatio: m.sortinoRatio,
          calmarRatio: m.calmarRatio,
          maxDrawdown: m.maxDrawdown,
          annualizedVolatility: m.annualizedVolatility,
          totalTrades: m.totalTrades,
          winRate: m.winRate,
          profitFactor: m.profitFactor,
          avgTrade: m.avgTrade,
          avgWin: m.avgWin,
          avgLoss: m.avgLoss,
          expectancy: m.expectancy,
          recoveryFactor: m.recoveryFactor,
        }
      : null,
    finalEquity: finalRun.result?.finalEquity ?? null,
    initialCapital: finalRun.result?.config.initialCapital ?? null,
    equityCurve: sampledCurve,
    tradesCount: trades.length,
    sampleTrades: trades.slice(0, 5).map((t) => ({
      symbol: t.symbol,
      direction: t.direction,
      entryDate: t.entryDate,
      exitDate: t.exitDate,
      entryPrice: t.entryPrice,
      exitPrice: t.exitPrice,
      netPnl: t.netPnl,
      returnPct: t.returnPct,
      holdingBars: t.holdingBars,
      entryReason: t.entryReason,
      exitReason: t.exitReason,
    })),
    persistedId,
    // The fine-tune-specific fields:
    appliedNotes: notes,
    previousVerdict: latestBacktest.verdict,
    improved: finalRun.verdict === "passed" && latestBacktest.verdict !== "passed",
  });
}
