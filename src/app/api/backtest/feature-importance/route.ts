// ─── POST /api/backtest/feature-importance ──────────────────────────────
//
// Loads the trades recorded for a previously-run backtest (QmIdeaBacktest
// row by `backtestId`) and runs `computeFeatureImportance` to correlate
// entry-time features (RSI, ATR, volume, day of week, hour, trend direction,
// volatility regime, spread) with the trade's R-multiple outcome.
//
// Request body:
//   { backtestId: string }
//
// Response:
//   FeatureImportanceResult {
//     features: FeatureImportanceEntry[]
//     summary: string
//     totalTrades: number
//   }

import { NextResponse } from 'next/server';
import { requireAdmin, UnauthorizedError } from '@/lib/auth';
import { rateLimit } from '@/lib/rate-limit';
import { db } from '@/lib/db';
import { computeFeatureImportance } from '@/lib/backtest/feature-importance';
import type { BacktestConfig, Trade } from '@/lib/backtest/types';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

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
  const rl = rateLimit(`post:backtest-feature-importance:${ip}`, 10);
  if (!rl.ok) {
    return NextResponse.json(
      {
        error: `Rate limit: max 10 requests/minute. Retry in ${Math.ceil(rl.retryAfterMs / 1000)}s.`,
      },
      {
        status: 429,
        headers: { 'Retry-After': String(Math.ceil(rl.retryAfterMs / 1000)) },
      },
    );
  }

  try {
    const body: any = await request.json();
    const backtestId: string | undefined = body.backtestId;
    if (!backtestId) {
      return NextResponse.json(
        { error: 'Missing required field: backtestId' },
        { status: 400 },
      );
    }

    // Look up the backtest row by id.
    const row = await db.qmIdeaBacktest.findUnique({
      where: { id: backtestId },
      select: { id: true, configJson: true, resultJson: true },
    });
    if (!row) {
      return NextResponse.json(
        { error: `Backtest not found: ${backtestId}` },
        { status: 404 },
      );
    }

    // Parse the stored BacktestConfig + trades array.
    let config: BacktestConfig;
    try {
      config = JSON.parse(row.configJson) as BacktestConfig;
    } catch {
      config = { strategyId: '', symbol: '', startDate: '', endDate: '' };
    }
    let trades: Trade[] = [];
    try {
      const result = JSON.parse(row.resultJson);
      trades = Array.isArray(result?.trades) ? (result.trades as Trade[]) : [];
    } catch {
      trades = [];
    }
    if (trades.length === 0) {
      return NextResponse.json(
        { error: 'No trades recorded for this backtest.' },
        { status: 400 },
      );
    }

    const result = computeFeatureImportance(trades, config);
    return NextResponse.json(result);
  } catch (error: unknown) {
    const message =
      error instanceof Error
        ? error.message
        : 'Feature importance analysis failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
