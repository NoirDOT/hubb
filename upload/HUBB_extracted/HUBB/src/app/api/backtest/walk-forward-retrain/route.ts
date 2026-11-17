// ─── POST /api/backtest/walk-forward-retrain ────────────────────────────
//
// Walk-forward analysis with per-window parameter re-optimimization.
//
// The strategy is split into N rolling windows. For each window:
//   1. Train (in-sample): run optimization on the IS bars, pick the params
//      that maximize Sharpe.
//   2. Test (out-of-sample): run the backtest on the NEXT window's bars
//      using those optimized params.
//   3. Record both Sharpes + the degradation (how much edge was lost).
//
// Request body (any of these shapes):
//   {
//     config?: BacktestConfig,
//     symbol?: string,
//     timeframe?: string,
//     from?: string,
//     to?: string,
//     numWindows?: number,           // default 10
//     paramRanges?: Record<string, { min, max, step }>,
//     trainFraction?: number,        // default 0.7
//
//     // OR flat fields at the top level (extractBacktestConfig handles both):
//     strategyId, symbol, startDate, endDate, ...
//   }
//
// Response:
//   WalkForwardResult {
//     windows: WalkForwardRetrainWindow[],
//     summary: { avgDegradation, consistencyRatio, avgInSampleSharpe, avgOutOfSampleSharpe }
//   }

import { NextResponse } from 'next/server';
import { requireAdmin, UnauthorizedError } from '@/lib/auth';
import { rateLimit } from '@/lib/rate-limit';
import { extractBacktestConfig } from '@/lib/backtest/extract-config';
import {
  runWalkForwardRetrain,
  type WalkForwardConfig,
} from '@/lib/backtest/walk-forward-retrain';

export const dynamic = 'force-dynamic';
export const maxDuration = 120; // walk-forward with retraining runs N×(optimize+test) backtests

export async function POST(request: Request) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }

  const ip =
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip')?.trim() ||
    'unknown';
  const rl = rateLimit(`post:backtest-walk-forward-retrain:${ip}`, 3);
  if (!rl.ok) {
    return NextResponse.json(
      {
        error: `Rate limit: max 3 requests/minute. Retry in ${Math.ceil(rl.retryAfterMs / 1000)}s.`,
      },
      {
        status: 429,
        headers: { 'Retry-After': String(Math.ceil(rl.retryAfterMs / 1000)) },
      },
    );
  }

  try {
    const body: any = await request.json();

    // extractBacktestConfig handles both the flat and nested `{config: {...}}`
    // shapes — falls back to the body itself when `body.config` is missing.
    const config = extractBacktestConfig(body.config ?? body);

    // Allow convenience overrides: { symbol, timeframe, from, to } at the
    // top level of the request body.
    if (body.symbol) config.symbol = body.symbol;
    if (body.timeframe) config.timeframe = body.timeframe;
    if (body.from) config.startDate = body.from;
    if (body.to) config.endDate = body.to;

    if (
      !config.strategyId ||
      !config.symbol ||
      !config.startDate ||
      !config.endDate
    ) {
      return NextResponse.json(
        {
          error:
            'Missing required fields: strategyId, symbol, startDate (from), endDate (to)',
        },
        { status: 400 },
      );
    }

    const walkConfig: WalkForwardConfig = {
      ...config,
      numWindows: body.numWindows,
      paramRanges: body.paramRanges,
      trainFraction: body.trainFraction,
    };

    const result = runWalkForwardRetrain(walkConfig);
    return NextResponse.json(result);
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : 'Walk-forward retrain failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
