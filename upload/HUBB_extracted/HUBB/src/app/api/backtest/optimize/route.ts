import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextResponse } from 'next/server';
import { runGridSearch, runRandomSearch } from '@/lib/optimization';
import { extractBacktestConfig } from '@/lib/backtest/extract-config';
import { rateLimit } from '@/lib/rate-limit';
import type { OptimizationGridResult } from '@/lib/backtest/types';

// BATCH-QFORGE fix: route-level rate limit + function timeout for expensive POST routes.
export const dynamic = 'force-dynamic';
export const maxDuration = 90; // grid search can be slow

export async function POST(request: Request) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  // BATCH-QFORGE fix: rate limit — 5/min per IP. Each call can trigger a
  // Python engine round-trip + heavy math (grid search, Monte Carlo, etc.).
  const ip =
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip')?.trim() ||
    'unknown';
  const rl = rateLimit(`post:backtest-optimize:${ip}`, 5);
  if (!rl.ok) {
    return NextResponse.json(
      {
        error: `Rate limit: max 5 requests/minute. Retry in ${Math.ceil(rl.retryAfterMs / 1000)}s.`,
      },
      {
        status: 429,
        headers: { 'Retry-After': String(Math.ceil(rl.retryAfterMs / 1000)) },
      }
    );
  }
  // Parse body once — used by both the Python proxy attempt and the TS fallback.
  const body: any = await request.json();

  // ── Try the Python engine first ────────────────────────────────────
  try {
    const PYTHON = process.env.PYTHON_ENGINE_URL || 'http://localhost:8001';
    const pyRes = await fetch(`${PYTHON}/api/python/backtest/optimize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60000),
    });
    if (pyRes.ok) {
      return NextResponse.json(await pyRes.json());
    }
    console.warn(`[Optimize API] Python engine returned ${pyRes.status} — falling back to TS`);
  } catch {
    // Python engine not running — fall through to TS
  }

  // ── TS fallback ─────────────────────────────────────────────────────
  try {
    // Panels send flat fields + paramRanges + method; some callers send a
    // nested body.config. extractBacktestConfig normalizes both shapes.
    const config = extractBacktestConfig(body);
    const paramRanges: Record<string, { min: number; max: number; step: number }> =
      body.paramRanges ?? body.ranges;
    const method: 'grid' | 'random' | 'bayesian' = body.method ?? 'grid';

    if (!config.strategyId || !paramRanges || Object.keys(paramRanges).length === 0) {
      return NextResponse.json(
        { error: 'Missing required fields: strategyId/symbol/dates, paramRanges' },
        { status: 400 }
      );
    }

    let result: OptimizationGridResult;
    if (method === 'random') {
      // runRandomSearch expects ranges without `step` — strip it.
      const steplessRanges: Record<string, { min: number; max: number }> = {};
      for (const [k, v] of Object.entries(paramRanges)) {
        steplessRanges[k] = { min: v.min, max: v.max };
      }
      result = runRandomSearch(config, steplessRanges, 100);
    } else {
      // 'grid' and 'bayesian' both fall back to grid search in the TS engine.
      result = runGridSearch(config, paramRanges);
    }
    return NextResponse.json(result);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Optimization failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
