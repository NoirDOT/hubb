// ─────────────────────────────────────────────────────────────────────────────
// POST /api/quant-mind/ideas/[id]/backtest
// GET  /api/quant-mind/ideas/[id]/backtest
//
// POST: Runs the bridge — translates the idea to a BacktestConfig, runs the
//       engine, classifies pass/fail, persists the result, and returns the
//       full run record. Accepts an optional `{ overrides?: Partial<BacktestConfig> }`
//       body so the UI can let users tweak symbol/date range/params and re-run.
//
// GET:  Returns the latest persisted backtest for the idea (or 404).
//
// The idea is resolved from the DB only:
//   1. DB lookup by id (real persisted idea)
//   2. getAllIdeas (DB via getAllIdeas — covers transform logic)
// BATCH-QMIND: sample-data fallback removed — DB is the single source of truth.
// ─────────────────────────────────────────────────────────────────────────────

import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { parseOptionalBody } from "@/lib/api-validate";
import { getAllIdeas } from "@/lib/quant-mind/persist";
import {
  runIdeaBacktest,
  fetchRealBarsForIdea,
  classifyVerdict,
  getVerdictRuleForStrategy,
  type DataProvenance,
  type IdeaBacktestStageCallback,
  type VerdictRule,
} from "@/lib/quant-mind/idea-backtest";
import {
  saveBacktestRun,
  getLatestBacktest,
  listBacktests,
} from "@/lib/quant-mind/idea-backtest-persist";
import { notify } from "@/lib/quant-mind/notifications";
import { emitProgress } from "@/lib/quant-mind/realtime-client";
import { recordStructuralLesson } from "@/lib/quant-mind/hypothesis-graph";
import type { QmTradingIdea } from "@/types/quant-mind";
import type { BacktestConfig } from "@/lib/backtest/types";
import { runBacktest } from "@/lib/backtest/engine";
// BATCH-QMIND: sampleIdeas import removed — DB is the single source of truth.

export const dynamic = "force-dynamic";
export const maxDuration = 60; // backtests can take a few seconds on synthetic data

// ── Verdict rule (mirrors the pass/fail check in the POST handler) ──────────
//
// Surfaced to the UI via the GET ?history=1 endpoint so the comparison panel
// can render the "Pass thresholds" block in the run-detail modal without
// hardcoding the values client-side. Keep this in sync with the actual check
// in the POST handler (and the overrides-re-run path).
export const VERDICT_RULE = {
  totalTradesMin: 10,
  sharpeRatioMin: 0.5,
  totalReturnMin: 0, // percent — must be > 0 to pass
  maxDrawdownMax: 0.5, // ratio (50%) — must be <= to pass
} as const;

// ── Idea resolver: DB first, then live ───────────────────────────────────────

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
    console.error("[backtest] DB lookup failed:", e);
  }

  // 2. Try live ideas (DB via getAllIdeas — covers any transform logic).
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

// ── GET: latest backtest + history ──────────────────────────────────────────
//
// Returns the latest persisted backtest in the SAME serialized shape as POST
// (with `metrics` sub-object, `equityCurve`, `sampleTrades`, etc.) so the UI
// can treat both responses identically. We re-hydrate from the stored
// resultJson + configJson.

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const url = new URL(req.url);
  const history = url.searchParams.get("history") === "1";

  if (history) {
    const rows = await listBacktests(id, 20);
    // Enrich each row with three fields the comparison UI needs but the raw
    // BacktestRow doesn't carry:
    //   • paramOverrides — config.strategyParams (the resolved params; the
    //     UI shows these as "fastPeriod: 20, slowPeriod: 50" so users can see
    //     at a glance what changed between runs).
    //   • verdictRule    — the constant pass/fail threshold object the route
    //     uses to classify verdicts. Surfaced so the modal can render a
    //     "Pass thresholds" block without hardcoding them client-side.
    //   • equityCurve    — a 60-point downsample of result.equityCurve so the
    //     "View" modal and "Compare 2" overlay can render the curve without
    //     the UI having to re-parse the result blob.
    // The denormalized metrics (sharpeRatio, totalReturn, etc.) on each row
    // are already what the comparison table sorts/colors by, so we leave
    // them as-is.
    const items = rows.map((r) => {
      const cfg = r.config as Record<string, unknown> | null;
      const params =
        cfg && typeof cfg === "object" && "strategyParams" in cfg
          ? (cfg.strategyParams as Record<string, number> | undefined)
          : undefined;
      const resultBlob = r.result as Record<string, unknown> | null;
      const fullCurve =
        resultBlob && Array.isArray(resultBlob.equityCurve)
          ? (resultBlob.equityCurve as { date: string; equity: number; drawdownPct?: number }[])
          : [];
      return {
        ...r,
        paramOverrides: params ?? {},
        verdictRule: VERDICT_RULE,
        equityCurve: downsampleCurve(fullCurve),
      };
    });
    return NextResponse.json({ items, verdictRule: VERDICT_RULE });
  }

  const latest = await getLatestBacktest(id);
  if (!latest) {
    return NextResponse.json(
      { error: "No backtest run yet for this idea.", ideaId: id },
      { status: 404 }
    );
  }
  // Re-hydrate the serialized run shape from stored JSON so the UI gets
  // the same structure as a fresh POST response.
  const config = (latest.config ?? {}) as unknown as BacktestConfig;
  const fullResult = (latest.result ?? null) as Record<string, unknown> | null;
  const hydrated = {
    ideaId: latest.ideaId,
    ideaTitle: latest.ideaTitle,
    matchedStrategy: latest.matchedStrategy,
    matchConfidence: latest.matchConfidence,
    matchNotes: latest.matchNotes,
    config,
    verdict: latest.verdict as "passed" | "failed" | "error",
    verdictReason: latest.verdictReason,
    // Re-hydrate the verdict rule actually used (per-strategy category rule,
    // optionally patched with verdictOverrides). Legacy rows have this as
    // null — the UI falls back to re-deriving the rule from the matched
    // strategy id (it does this client-side via a /strategies lookup).
    verdictRule: latest.verdictRule ?? null,
    verdictRuleCustomized: latest.verdictRuleCustomized ?? false,
    engineMs: latest.engineMs,
    dataSource: latest.dataSource,
    // Re-hydrate provenance if the row carries it. Legacy rows (persisted
    // before the dataProvenanceJson column was added) have this as null —
    // the UI falls back to the `dataSource` field above in that case.
    dataProvenance: latest.dataProvenance ?? null,
    errorMessage: latest.errorMessage ?? undefined,
    runAt: latest.createdAt,
    // Re-extract the metrics sub-object + equity curve + trades from the
    // stored full result blob, mirroring serializeRun()'s shape.
    metrics: fullResult && (fullResult as any).metrics
      ? {
          totalReturn: (fullResult as any).metrics.totalReturn,
          annualizedReturn: (fullResult as any).metrics.annualizedReturn,
          buyAndHoldReturn: (fullResult as any).metrics.buyAndHoldReturn,
          alpha: (fullResult as any).metrics.alpha,
          sharpeRatio: (fullResult as any).metrics.sharpeRatio,
          sortinoRatio: (fullResult as any).metrics.sortinoRatio,
          calmarRatio: (fullResult as any).metrics.calmarRatio,
          maxDrawdown: (fullResult as any).metrics.maxDrawdown,
          annualizedVolatility: (fullResult as any).metrics.annualizedVolatility,
          totalTrades: (fullResult as any).metrics.totalTrades,
          winRate: (fullResult as any).metrics.winRate,
          profitFactor: (fullResult as any).metrics.profitFactor,
          avgTrade: (fullResult as any).metrics.avgTrade,
          avgWin: (fullResult as any).metrics.avgWin,
          avgLoss: (fullResult as any).metrics.avgLoss,
          expectancy: (fullResult as any).metrics.expectancy,
          recoveryFactor: (fullResult as any).metrics.recoveryFactor,
        }
      : null,
    finalEquity: fullResult && (fullResult as any).finalEquity != null
      ? (fullResult as any).finalEquity
      : null,
    initialCapital: config.initialCapital ?? null,
    equityCurve: fullResult && Array.isArray((fullResult as any).equityCurve)
      ? downsampleCurve((fullResult as any).equityCurve)
      : [],
    tradesCount:
      fullResult && Array.isArray((fullResult as any).trades)
        ? (fullResult as any).trades.length
        : 0,
    sampleTrades:
      fullResult && Array.isArray((fullResult as any).trades)
        ? (fullResult as any).trades.slice(0, 5).map((t: any) => ({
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
          }))
        : [],
    persistedId: latest.id,
  };
  return NextResponse.json(hydrated);
}

// Downsample equity curve to ~60 points (mirrors POST serializer).
function downsampleCurve(curve: { date: string; equity: number; drawdownPct?: number }[]) {
  const step = Math.max(1, Math.floor(curve.length / 60));
  return curve.filter((_, i) => i % step === 0);
}

// ── POST: run the bridge ────────────────────────────────────────────────────

interface PostBody {
  overrides?: Partial<BacktestConfig>;
  /**
   * Optional per-field overrides that patch the per-strategy category
   * verdict rule (overrides win per-field, e.g. `{ minSharpe: 1.2 }`
   * tightens just the Sharpe bar while keeping the rest from the
   * category rule). Forwarded to `runIdeaBacktest` (and applied on the
   * overrides-merge re-run path).
   */
  verdictOverrides?: Partial<VerdictRule>;
}

// Zod schema for the optional POST body. `overrides` is intentionally
// permissive (any string→unknown map) — it gets spread onto a BacktestConfig
// later, and the existing code never validated its shape. `verdictOverrides`
// is constrained to the four documented VerdictRule fields. Both top-level
// fields are optional; the body itself is optional (parseOptionalBody returns
// null when the request has no JSON).
const IdeaBacktestBodySchema = z
  .object({
    overrides: z.record(z.string(), z.unknown()).optional(),
    verdictOverrides: z
      .object({
        minTrades: z.number().finite().optional(),
        minSharpe: z.number().finite().optional(),
        minTotalReturn: z.number().finite().optional(),
        maxDrawdown: z.number().finite().optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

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

  // ── Rate limit: 20/min per IP (engine run + optional LLM translate) ────
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anonymous";
  const rl = rateLimit(`post:backtest:${ip}`, 20);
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

  // Read the per-tab realtime clientId from the request header so we can
  // broadcast backtest:stage events to the right socket.io room. Missing
  // → skip realtime (the UI still works, just without progress timeline).
  const clientId = (req.headers.get("x-qm-client-id") || "").trim();
  const emit = (event: string, data: unknown) => {
    if (clientId) void emitProgress(clientId, event, data);
  };

  let overrides: Partial<BacktestConfig> = {};
  let verdictOverrides: Partial<VerdictRule> = {};
  const body = await parseOptionalBody(req, IdeaBacktestBodySchema);
  if (body instanceof NextResponse) return body;
  if (body) {
    overrides = (body.overrides ?? {}) as Partial<BacktestConfig>;
    verdictOverrides = (body.verdictOverrides ?? {}) as Partial<VerdictRule>;
  }

  const idea = await resolveIdea(id);
  if (!idea) {
    return NextResponse.json(
      // BATCH-QMIND: sample-data fallback removed — 404 when idea not in DB.
      { error: `Idea ${id} not found.` },
      { status: 404 }
    );
  }

  // Tell the client we've started. This fires before the real-bars fetch
  // so the user sees an immediate "running" beat.
  emit("backtest:start", { ideaId: id, ideaTitle: idea.title });

  // Run the translator once. If overrides were supplied, merge them onto the
  // translator's config and re-run the engine with the merged config.
  // Wrap the whole pipeline so any unexpected throw (translator bug, DB write
  // failure) becomes a 500 + an in-app error notification rather than a
  // bare stack trace.
  try {
    // ── Real-bars fetch ──────────────────────────────────────────────────
    // Ask the market-data router (Task 1B) for real OHLCV bars before we
    // fall back to the synthetic generator. The fetcher NEVER throws —
    // on total failure it returns bars=[] and we proceed with synthetic.
    const realBarsResult = await fetchRealBarsForIdea(idea);
    const useRealBars = realBarsResult.bars.length > 0;

    // Build the onStage callback that forwards internal pipeline stages
    // (translating / fetching-bars / running / complete) to the realtime
    // service as backtest:* events. emitProgress is best-effort.
    const onStage: IdeaBacktestStageCallback = (info) => {
      emit(`backtest:${info.stage}`, {
        ideaId: id,
        progress: info.progress,
        message: info.message,
      });
    };

    // Build the provenance object the UI will surface as a "Data source"
    // badge. Two flavours:
    //   • real bars     → source = the actual source that returned bars
    //   • synthetic fbk → source = "synthetic (fallback: <error>)" + reason
    const dataProvenance: DataProvenance = useRealBars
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

    if (!useRealBars) {
      console.warn(
        `[backtest] Real-bars fetch returned 0 bars for idea ${idea.id}; ` +
          `falling back to synthetic. Attempted: ` +
          `${realBarsResult.attemptedSources.join(", ") || "(no sources)"}. ` +
          `Error: ${realBarsResult.error || "unknown"}`
      );
    }

    const baseRun = useRealBars
      ? runIdeaBacktest(
          idea,
          {
            realBars: realBarsResult.bars,
            dataSource: realBarsResult.source,
          },
          onStage,
          verdictOverrides
        )
      : runIdeaBacktest(idea, undefined, onStage, verdictOverrides);
    // Attach provenance to the run so saveBacktestRun persists it.
    baseRun.dataProvenance = dataProvenance;

    let finalRun = baseRun;
    if (overrides && Object.keys(overrides).length > 0) {
      // Merge the translator's config with the user's overrides and
      // re-run the engine. Use the per-strategy category verdict rule
      // (patched with verdictOverrides) — NOT the legacy static rule —
      // so re-runs get the same per-category treatment as the base run.
      const mergedConfig: BacktestConfig = { ...baseRun.config, ...overrides };
      const t0 = Date.now();
      try {
        const result = runBacktest(mergedConfig);
        const cls = classifyVerdict(
          result,
          mergedConfig.strategyId,
          verdictOverrides
        );
        finalRun = {
          ...baseRun,
          config: mergedConfig,
          result,
          engineMs: Date.now() - t0,
          verdict: cls.verdict,
          verdictReason: cls.reason,
          verdictRule: cls.rule,
          verdictRuleCustomized: cls.customized,
          matchNotes: baseRun.matchNotes + " [overrides applied]",
        };
      } catch (e: unknown) {
        finalRun = {
          ...baseRun,
          config: mergedConfig,
          result: null,
          engineMs: Date.now() - t0,
          verdict: "error",
          errorMessage: e instanceof Error ? e.message : String(e),
          verdictReason: `Engine error: ${e instanceof Error ? e.message : String(e)}`,
          // Preserve the per-strategy rule (or verdictOverrides-patched
          // rule) on error runs too — the UI shows it in the banner.
          verdictRule: getVerdictRuleForStrategy(mergedConfig.strategyId),
          verdictRuleCustomized:
            !!verdictOverrides && Object.keys(verdictOverrides).length > 0,
          matchNotes: baseRun.matchNotes + " [overrides applied]",
        };
      }
    }

    // Persist the final run (overrides or not).
    const persistedId = await saveBacktestRun(finalRun);

    // ── Hypothesis Graph: auto-record a structural lesson ─────────────────
    // Fire-and-forget — a recording failure must NEVER break the backtest
    // response. This is the "memory" of the self-improving loop: every
    // backtest contributes a structural row (fingerprint + verdict + failure
    // mode + metrics). The expensive LLM lesson is generated only when the
    // user clicks "Fine-tune" (separate endpoint).
    void recordStructuralLesson({
      ideaId: id,
      backtestId: persistedId,
      ideaTitle: finalRun.ideaTitle,
      idea,
      config: finalRun.config,
      matchedStrategy: finalRun.matchedStrategy,
      verdict: finalRun.verdict,
      verdictReason: finalRun.verdictReason,
      result: finalRun.result,
      rule: finalRun.verdictRule ?? getVerdictRuleForStrategy(finalRun.config.strategyId),
      dataProvenance: finalRun.dataProvenance,
    });

    // ── In-app notification: success path ─────────────────────────────────
    // verdict="passed" → type="success"; anything else (failed/error) →
    // "warning". Wrapped in try/catch — a notification failure must NEVER
    // break the backtest POST response.
    try {
      const sharpeLabel =
        finalRun.result?.metrics?.sharpeRatio != null
          ? finalRun.result.metrics.sharpeRatio.toFixed(2)
          : "n/a";
      await notify({
        type: finalRun.verdict === "passed" ? "success" : "warning",
        title: `Backtest ${finalRun.verdict}`,
        message: `"${finalRun.ideaTitle}" — Sharpe ${sharpeLabel} · ${dataProvenance.source}`,
        entityType: "backtest",
        entityId: persistedId,
      });
    } catch {
      /* swallow — see comment above */
    }

    // Broadcast completion so the UI can dismiss its progress timeline +
    // swap to the result view. The HTTP response carries the full result;
    // this event is a "best-effort early hint" for the timeline UI.
    emit("backtest:complete", {
      ideaId: id,
      persistedId,
      verdict: finalRun.verdict,
      matchedStrategy: finalRun.matchedStrategy,
      engineMs: finalRun.engineMs,
    });

    return NextResponse.json({
      ...serializeRun(finalRun),
      dataProvenance,
      persistedId,
    });
  } catch (e: unknown) {
    // ── Realtime: error event ─────────────────────────────────────────────
    // Surface the error via realtime so the UI's progress timeline can
    // flip to its error state immediately. The HTTP 500 response carries
    // the same error message.
    const errMsg = e instanceof Error ? e.message : String(e);
    emit("backtest:error", { ideaId: id, error: errMsg });

    // ── In-app notification: error path ───────────────────────────────────
    // A throw here means the translator itself blew up or the DB write
    // failed — surface a 500 + an error notification so the user can see
    // something went wrong in the bell dropdown.
    try {
      await notify({
        type: "error",
        title: "Backtest failed",
        message: `Idea "${idea.title}": ${errMsg}`,
        severity: "high",
        entityType: "backtest",
        entityId: id,
      });
    } catch {
      /* swallow */
    }
    return NextResponse.json(
      { error: `Backtest pipeline failed: ${errMsg}` },
      { status: 500 }
    );
  }
}

// ── Serializer (strip the full BacktestResult to keep payload sane) ─────────
//
// The raw result includes every trade + the full equity curve, which can be
// hundreds of KB. For the list/card view we keep the headline metrics + a
// downsampled equity curve + the first few trades. The GET endpoint returns
// the persisted row (which has the full JSON blob) on demand.
function serializeRun(run: ReturnType<typeof runIdeaBacktest>) {
  const m = run.result?.metrics;
  const equityCurve = run.result?.equityCurve ?? [];
  // Downsample equity curve to ~60 points max for the chart.
  const step = Math.max(1, Math.floor(equityCurve.length / 60));
  const sampledCurve = equityCurve.filter((_, i) => i % step === 0);
  const trades = run.result?.trades ?? [];
  return {
    ideaId: run.ideaId,
    ideaTitle: run.ideaTitle,
    matchedStrategy: run.matchedStrategy,
    matchConfidence: run.matchConfidence,
    matchNotes: run.matchNotes,
    config: run.config,
    verdict: run.verdict,
    verdictReason: run.verdictReason,
    // Surface the verdict rule actually used + the "customized" flag so the
    // UI can show "Rule: mean_reversion (Sharpe≥0.8, DD≤20%, trades≥15)"
    // or "Rule: mean_reversion (custom)" with a tooltip of the overrides.
    verdictRule: run.verdictRule ?? null,
    verdictRuleCustomized: !!run.verdictRuleCustomized,
    engineMs: run.engineMs,
    dataSource: run.dataSource,
    errorMessage: run.errorMessage,
    runAt: run.runAt,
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
    finalEquity: run.result?.finalEquity ?? null,
    initialCapital: run.result?.config.initialCapital ?? null,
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
  };
}
