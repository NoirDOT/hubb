// ─── POST /api/backtest/sweep ────────────────────────────────────────────────
//
// Proxies to the Python quantforge-engine's /api/python/backtest/sweep endpoint
// which uses vectorbt to run a vectorized parameter sweep.
//
// This is much faster than the existing /api/backtest/optimize route for
// path-independent strategies — 36 combinations × 600 bars completes in ~6s
// vs. minutes with the bar-by-bar optimizer.
//
// Falls back to a 503 (service unavailable) when the Python engine isn't running,
// so the UI can gracefully degrade to /api/backtest/optimize.
//
// ─── Request body ──────────────────────────────────────────────────────────
//
//   {
//     config: {
//       strategyId: "rsi-mean-reversion",
//       symbol: "SPY",
//       startDate: "2023-01-01",
//       endDate: "2024-12-31",
//       dataSource: "synthetic" | "yfinance" | "alpaca",
//       engine: "vectorbt",
//       strategyParams: { ... base params ... },
//       initialCapital: 100000,
//       commissionPerTrade: 0.001,
//       slippagePct: 0.0005,
//       positionSizePct: 95,
//     },
//     paramRanges: {
//       rsi_period: { min: 10, max: 30, step: 2 }
//     },
//     method: "grid" | "random",
//     maxCombinations: 100
//   }
//
// ─── Response ──────────────────────────────────────────────────────────────
//
//   {
//     ok: true,
//     method: "grid",
//     paramRanges: {...},
//     results: [
//       { params: {...}, sharpe: 0.5, totalReturn: 12.3, maxDrawdown: 5.4, trades: 17 },
//       ...
//     ],
//     bestParams: {...},
//     overfitScore: 0.12,
//     nCombinations: 11,
//     runtimeMs: 4852.0,
//     engineUsed: "vectorbt"
//   }

import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 120; // 2 min — large sweeps can take ~30s

// ─── Snake_case → camelCase converter (matches the existing pattern in route.ts) ──
function toCamelCase<T = unknown>(obj: unknown): T {
  if (obj === null || obj === undefined) return obj as T;
  if (Array.isArray(obj)) return obj.map(toCamelCase) as T;
  if (typeof obj === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
      const camelKey = key.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
      result[camelKey] = toCamelCase(value);
    }
    return result as T;
  }
  return obj as T;
}

// ─── camelCase → snake_case (for sending to Python) ──────────────────────
function toSnakeCase<T = unknown>(obj: unknown): T {
  if (obj === null || obj === undefined) return obj as T;
  if (Array.isArray(obj)) return obj.map(toSnakeCase) as T;
  if (typeof obj === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
      const snakeKey = key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
      result[snakeKey] = toSnakeCase(value);
    }
    return result as T;
  }
  return obj as T;
}

// ─── Request body schema ──────────────────────────────────────────────────
const SweepConfigSchema = z.object({
  strategyId: z.string().min(1).max(100),
  symbol: z.string().min(1).max(20).regex(/^[A-Z0-9^.\-]+$/i),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dataSource: z.enum(["synthetic", "alpaca", "yfinance"]).default("synthetic"),
  engine: z.enum(["custom", "nautilus", "vectorbt"]).default("vectorbt"),
  strategyParams: z.record(z.string(), z.number().finite()).optional(),
  initialCapital: z.number().finite().positive().max(1e12).default(100_000),
  commissionPerTrade: z.number().finite().min(0).max(1e4).default(0.001),
  slippagePct: z.number().finite().min(0).max(0.99).default(0.0005),
  positionSizePct: z.number().finite().positive().max(100).default(95),
});

const SweepBodySchema = z.object({
  config: SweepConfigSchema,
  paramRanges: z.record(
    z.string(),
    z.object({
      min: z.number().finite(),
      max: z.number().finite(),
      step: z.number().finite().positive(),
    })
  ),
  method: z.enum(["grid", "random"]).default("grid"),
  maxCombinations: z.number().finite().int().positive().max(10_000).default(100),
});

// ─── POST handler ──────────────────────────────────────────────────────────

export async function POST(request: Request) {
  // ── Auth gate ────────────────────────────────────────────────────────
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }

  // ── Rate limit: 5/min per IP (sweeps are CPU-heavy) ──────────────────
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anonymous";
  const rl = rateLimit(`post:backtest:sweep:${ip}`, 5);
  if (!rl.ok) {
    return NextResponse.json(
      { error: "Rate limit exceeded. Retry shortly." },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) },
      }
    );
  }

  // ── Parse body ───────────────────────────────────────────────────────
  let body: z.infer<typeof SweepBodySchema>;
  try {
    const raw = await request.json();
    body = SweepBodySchema.parse(raw);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json(
      { error: "Invalid request body", details: msg },
      { status: 400 }
    );
  }

  // ── Build Python payload (snake_case + Python's expected shape) ──────
  const pythonPayload = {
    config: {
      strategy_id: body.config.strategyId,
      symbol: body.config.symbol,
      start_date: body.config.startDate,
      end_date: body.config.endDate,
      data_source: body.config.dataSource,
      engine: body.config.engine,
      params: body.config.strategyParams ?? {},
      initial_capital: body.config.initialCapital,
      commission: body.config.commissionPerTrade,
      slippage: body.config.slippagePct,
      position_size_pct:
        body.config.positionSizePct > 1
          ? body.config.positionSizePct / 100
          : body.config.positionSizePct,
    },
    param_ranges: toSnakeCase(body.paramRanges),
    method: body.method,
    max_combinations: body.maxCombinations,
  };

  // ── Proxy to Python engine ───────────────────────────────────────────
  const PYTHON = process.env.PYTHON_ENGINE_URL || "http://localhost:8001";

  try {
    const pyRes = await fetch(`${PYTHON}/api/python/backtest/sweep`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(pythonPayload),
      signal: AbortSignal.timeout(110_000), // 110s — slightly less than maxDuration
    });

    if (!pyRes.ok) {
      const errBody = await pyRes.text().catch(() => "");
      console.error(
        `[backtest/sweep] Python returned ${pyRes.status}: ${errBody.slice(0, 300)}`
      );
      return NextResponse.json(
        {
          ok: false,
          error: `Python engine returned ${pyRes.status}`,
          details: errBody.slice(0, 500),
          engineUsed: body.config.engine,
        },
        { status: 502 }
      );
    }

    const pyData = await pyRes.json();
    const camelData = toCamelCase(pyData) as Record<string, unknown>;

    return NextResponse.json({
      ok: true,
      method: camelData.method,
      paramRanges: body.paramRanges,
      results: camelData.results ?? [],
      bestParams: camelData.bestParams ?? {},
      overfitScore: camelData.overfitScore ?? 0,
      nCombinations: camelData.nCombinations ?? 0,
      runtimeMs: camelData.runtimeMs ?? 0,
      engineUsed: body.config.engine,
    });
  } catch (e) {
    const msg = (e as Error)?.message ?? String(e);
    if (/abort|timeout|ECONNREFUSED/i.test(msg)) {
      // Python engine not running — return a clear 503 so the UI can fall back
      return NextResponse.json(
        {
          ok: false,
          error:
            "Python backtest engine is not running. Start it with: cd mini-services/quantforge-engine && python -m uvicorn app.main:app --port 8001",
          engineUsed: body.config.engine,
        },
        { status: 503 }
      );
    }
    console.error("[backtest/sweep] proxy failed:", msg);
    return NextResponse.json(
      { ok: false, error: msg, engineUsed: body.config.engine },
      { status: 500 }
    );
  }
}

