// ─────────────────────────────────────────────────────────────────────────────
// POST /api/quant-mind/ideas/[id]/portfolio-backtest
// GET  /api/quant-mind/ideas/[id]/portfolio-backtest
//
// POST: Runs a multi-symbol portfolio backtest for the idea — translates
//       the idea once, runs the engine on each symbol (1-5), aggregates
//       per-symbol equity curves + metrics into a portfolio, persists the
//       result, and returns the full record.
//
//       Body: { symbols?: string[]; weights?: "equal" | "custom";
//               customWeights?: Record<string, number> }
//
//       When `symbols` is omitted, `pickSymbols(idea)` is used. When
//       `weights` is omitted or "equal", each symbol gets 1/N of the
//       initial capital. When `weights === "custom"`, `customWeights` is
//       validated (must sum to ~1.0; auto-normalised if slightly off).
//
// GET:  Returns the latest persisted portfolio backtest for the idea
//       (or 404). Mirrors the single-symbol GET behaviour.
//
// The idea is resolved from the DB only (mirrors the single-symbol route):
//   1. DB lookup by id (real persisted idea)
//   2. Live ideas (DB via getAllIdeas)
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
  runPortfolioBacktest,
} from "@/lib/quant-mind/portfolio-backtest";
import {
  savePortfolioBacktestRun,
  getLatestPortfolioBacktest,
} from "@/lib/quant-mind/portfolio-backtest-persist";
import {
  pickSymbols,
  pickSymbolsWithLabels,
  type PickedSymbol,
} from "@/lib/quant-mind/idea-backtest";
import { notify } from "@/lib/quant-mind/notifications";
import type { QmTradingIdea } from "@/types/quant-mind";
// BATCH-QMIND: sampleIdeas import removed — DB is the single source of truth.

export const dynamic = "force-dynamic";
export const maxDuration = 120; // portfolio backtests can take longer (1-5 symbols)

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
    console.error("[portfolio-backtest] DB lookup failed:", e);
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

// ── GET: latest persisted portfolio backtest + auto-picked symbols ──────────
//
// Always returns the auto-picked symbols (with labels + rationale) so the
// UI can render the editable symbol list even before the user runs a
// portfolio backtest. Also returns the latest persisted run when one
// exists (so re-opening the panel shows the prior result without
// re-running).

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  // Resolve the idea so we can compute the auto-picked symbols (the
  // pickSymbols helpers need the full QmTradingIdea shape, not just the
  // ideaId). 404 when the idea doesn't exist anywhere.
  const idea = await resolveIdea(id);
  if (!idea) {
    return NextResponse.json(
      // BATCH-QMIND: sample-data fallback removed — 404 when idea not in DB.
      { error: `Idea ${id} not found.` },
      { status: 404 }
    );
  }

  const picked: PickedSymbol[] = pickSymbolsWithLabels(idea);
  const latest = await getLatestPortfolioBacktest(id);

  if (!latest) {
    // No prior run — return just the picked symbols so the UI can render
    // the editable list. Use 200 (not 404) so the panel can render the
    // symbol picker without showing an error.
    return NextResponse.json({
      ideaId: id,
      ideaTitle: idea.title,
      picked,
      latest: null,
    });
  }

  // Re-hydrate the latest run shape from stored JSON.
  return NextResponse.json({
    ideaId: latest.ideaId,
    ideaTitle: latest.ideaTitle,
    picked,
    latest: {
      ideaId: latest.ideaId,
      ideaTitle: latest.ideaTitle,
      // `latest.symbols` (string[]) is just the symbol list; the UI
      // needs the full per-symbol results (metrics + equity curves +
      // verdicts), which live in `latest.perSymbol`.
      symbols: latest.perSymbol,
      portfolio: latest.portfolio,
      equityCurve: latest.equityCurve,
      weights: latest.weights,
      durationMs: latest.durationMs,
      ok: !latest.errorMessage,
      error: latest.errorMessage ?? undefined,
      runAt: latest.createdAt,
      persistedId: latest.id,
    },
  });
}

// ── POST: run the portfolio bridge ──────────────────────────────────────────

interface PostBody {
  symbols?: string[];
  weights?: "equal" | "custom";
  customWeights?: Record<string, number>;
}

// Zod schema for the optional POST body. `symbols` is capped at 10 entries
// (the handler slices to 5 anyway). `weights` is the documented enum.
// `customWeights` is a permissive number map (the handler normalises the
// values). The body itself is optional — `parseOptionalBody` returns null
// when the request has no JSON.
const PortfolioBacktestBodySchema = z
  .object({
    symbols: z.array(z.string().min(1).max(20)).min(1).max(10).optional(),
    weights: z.enum(["equal", "custom"]).optional(),
    customWeights: z.record(z.string(), z.number().finite()).optional(),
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

  // ── Rate limit: 20/min per IP (multi-symbol backtest — 1 to 5 engines) ──
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anonymous";
  const rl = rateLimit(`post:portfolio-backtest:${ip}`, 20);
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
  const parsed = await parseOptionalBody(req, PortfolioBacktestBodySchema);
  if (parsed instanceof NextResponse) return parsed;
  if (parsed) body = parsed as PostBody;

  const idea = await resolveIdea(id);
  if (!idea) {
    return NextResponse.json(
      // BATCH-QMIND: sample-data fallback removed — 404 when idea not in DB.
      { error: `Idea ${id} not found.` },
      { status: 404 }
    );
  }

  // Resolve the symbols. When the body supplies symbols, use them (cap 5);
  // otherwise fall back to pickSymbols(idea).
  const requestedSymbols = (body.symbols ?? [])
    .map((s) => String(s).trim().toUpperCase())
    .filter((s) => s.length > 0);
  const symbols =
    requestedSymbols.length > 0
      ? requestedSymbols.slice(0, 5)
      : pickSymbols(idea).slice(0, 5);

  if (symbols.length === 0) {
    return NextResponse.json(
      { error: "No symbols to backtest — pickSymbols returned an empty list." },
      { status: 400 }
    );
  }

  // Wrap the whole pipeline so any unexpected throw becomes a 500 +
  // an in-app error notification rather than a bare stack trace.
  try {
    const result = await runPortfolioBacktest(idea, {
      symbols,
      weights: body.weights ?? "equal",
      customWeights: body.customWeights,
    });

    // Persist the run.
    let persistedId: string | undefined;
    try {
      persistedId = await savePortfolioBacktestRun(result);
    } catch (e) {
      console.error("[portfolio-backtest] persist failed:", e);
    }

    // ── In-app notification: success / warning ────────────────────────
    // ok + any passed → success; ok + all failed → warning; not ok → error.
    try {
      const anyPassed = result.symbols.some((p) => p.verdict === "passed");
      const anyOk = result.symbols.some((p) => p.ok);
      const type = !anyOk
        ? "error"
        : anyPassed
          ? "success"
          : "warning";
      const title = !anyOk
        ? "Portfolio backtest errored"
        : anyPassed
          ? "Portfolio backtest passed"
          : "Portfolio backtest failed";
      const sharpeLabel =
        result.portfolio.sharpe !== 0 || result.ok
          ? result.portfolio.sharpe.toFixed(2)
          : "n/a";
      const symList = result.symbols.map((p) => p.symbol).join(", ");
      await notify({
        type,
        title,
        message: `"${result.ideaTitle}" — ${result.symbols.length} symbols (${symList}) · Sharpe ${sharpeLabel} · ${result.portfolio.totalTrades} trades`,
        entityType: "backtest",
        entityId: persistedId ?? id,
      });
    } catch {
      /* swallow — notification failure must never break the response */
    }

    return NextResponse.json({
      ...result,
      persistedId,
    });
  } catch (e: unknown) {
    const errMsg = e instanceof Error ? e.message : String(e);
    // ── In-app notification: error path ───────────────────────────────
    try {
      await notify({
        type: "error",
        title: "Portfolio backtest failed",
        message: `Idea "${idea.title}": ${errMsg}`,
        severity: "high",
        entityType: "backtest",
        entityId: id,
      });
    } catch {
      /* swallow */
    }
    return NextResponse.json(
      { error: `Portfolio backtest pipeline failed: ${errMsg}` },
      { status: 500 }
    );
  }
}

// force HMR re-eval
