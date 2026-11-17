import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextResponse } from 'next/server';
import { runMonteCarloSimulation } from '@/lib/robustness';
import { runBacktest } from '@/lib/backtest/engine';
import { extractBacktestConfig } from '@/lib/backtest/extract-config';
import { rateLimit } from '@/lib/rate-limit';
import type { Trade, MonteCarloResult } from '@/lib/backtest/types';

// BATCH-QFORGE fix: route-level rate limit + function timeout for expensive POST routes.
export const dynamic = 'force-dynamic';
export const maxDuration = 120; // Monte Carlo is expensive (n_simulations × backtests)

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
  const rl = rateLimit(`post:backtest-monte-carlo:${ip}`, 3);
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
    const pyRes = await fetch(`${PYTHON}/api/python/backtest/monte-carlo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60000),
    });
    if (pyRes.ok) {
      return NextResponse.json(await pyRes.json());
    }
    console.warn(`[Monte Carlo API] Python engine returned ${pyRes.status} — falling back to TS`);
  } catch {
    // Python engine not running — fall through to TS
  }

  // ── TS fallback ─────────────────────────────────────────────────────
  try {
    // Accept three input shapes:
    //   1. { trades, initialCapital, nSimulations }            ← original API contract
    //   2. { backtestResult, simulations }                     ← what RobustnessPanel sends
    //   3. flat BacktestConfig fields + simulations            ← run a backtest internally
    let trades: Trade[] | undefined = body.trades;
    let initialCapital: number | undefined = body.initialCapital;
    const nSimulations: number | undefined = body.nSimulations ?? body.simulations;

    if (body.backtestResult) {
      const br = body.backtestResult;
      trades = trades ?? br.trades;
      initialCapital = initialCapital ?? br.initialCapital;
    }

    // If still no trades but a config is provided (flat or nested), run a
    // backtest to materialize the trade list.
    if ((!trades || trades.length === 0) && (body.config || body.strategyId)) {
      const config = extractBacktestConfig(body);
      if (config.strategyId && config.symbol) {
        const result = runBacktest(config);
        trades = result.trades;
        initialCapital = initialCapital ?? config.initialCapital ?? result.initialCapital;
      }
    }

    if (!trades || initialCapital === undefined) {
      return NextResponse.json(
        {
          error:
            'Missing required fields. Send either {trades, initialCapital}, ' +
            '{backtestResult} (with .trades and .initialCapital), or a flat/nested ' +
            'BacktestConfig to run a backtest internally.',
        },
        { status: 400 }
      );
    }

    const result: MonteCarloResult = runMonteCarloSimulation(
      trades,
      initialCapital,
      nSimulations
    );
    return NextResponse.json(result);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Monte Carlo simulation failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
