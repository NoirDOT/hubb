import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextResponse } from 'next/server';
import { runWalkForwardAnalysis } from '@/lib/robustness';
import { extractBacktestConfig } from '@/lib/backtest/extract-config';
import { rateLimit } from '@/lib/rate-limit';
import { getSymbolData } from '@/lib/backtest/data';
import type { WalkForwardWindow } from '@/lib/backtest/types';

// BATCH-QFORGE fix: route-level rate limit + function timeout for expensive POST routes.
export const dynamic = 'force-dynamic';
export const maxDuration = 120; // walk-forward runs N backtests serially

export async function POST(request: Request) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  // BATCH-QFORGE fix: rate limit — 3/min per IP. Each call can trigger a
  // Python engine round-trip + heavy math (grid search, Monte Carlo, etc.).
  const ip =
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip')?.trim() ||
    'unknown';
  const rl = rateLimit(`post:backtest-walk-forward:${ip}`, 3);
  if (!rl.ok) {
    return NextResponse.json(
      {
        error: `Rate limit: max 3 requests/minute. Retry in ${Math.ceil(rl.retryAfterMs / 1000)}s.`,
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
    const pyRes = await fetch(`${PYTHON}/api/python/backtest/walk-forward`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60000),
    });
    if (pyRes.ok) {
      return NextResponse.json(await pyRes.json());
    }
    console.warn(`[Walk-Forward API] Python engine returned ${pyRes.status} — falling back to TS`);
  } catch {
    // Python engine not running — fall through to TS
  }

  // ── TS fallback ─────────────────────────────────────────────────────
  try {
    // Panels send flat fields + numWindows; some callers send a nested
    // body.config and explicit windowSize/stepSize. extractBacktestConfig
    // normalizes both shapes.
    const config = extractBacktestConfig(body);
    let windowSize: number | undefined = body.windowSize;
    let stepSize: number | undefined = body.stepSize;
    const numWindows: number = body.numWindows ?? 5;

    if (!config.strategyId || !config.symbol) {
      return NextResponse.json(
        { error: 'Missing required fields: strategyId, symbol, startDate, endDate' },
        { status: 400 }
      );
    }

    // If windowSize/stepSize are not provided, derive them from numWindows
    // and the number of bars in the configured date range.
    if (!windowSize || !stepSize) {
      const allData = getSymbolData(config.symbol, 800, config.timeframe);
      const barsInRange = allData.filter(
        (b) => b.date >= config.startDate && b.date <= config.endDate
      );
      const totalBars = Math.max(barsInRange.length, 60);
      // Each window covers ~1/numWindows of the data, with 50% overlap.
      windowSize = Math.max(30, Math.floor(totalBars / numWindows));
      stepSize = Math.max(15, Math.floor(windowSize / 2));
    }

    const result: WalkForwardWindow[] = runWalkForwardAnalysis(
      config,
      windowSize,
      stepSize
    );
    return NextResponse.json({ windows: result });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Walk-forward analysis failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
