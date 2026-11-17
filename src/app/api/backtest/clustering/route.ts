// ─── POST /api/backtest/clustering ─────────────────────────────────────
//
// Loads the trades recorded for a previously-run backtest (QmIdeaBacktest
// row by `backtestId`) and runs k-means clustering (k=4 by default) on the
// trade feature vectors:
//   R-multiple, hold time, entry hour, day of week, direction, instrument,
//   ATR at entry, RSI at entry.
//
// K-means is implemented from scratch (no external ML library) with
// k-means++ initialization, z-score normalization, and a deterministic
// seed so the same trades always produce the same clusters.
//
// Request body:
//   {
//     backtestId: string,
//     k?: number,        // default 4
//     maxIter?: number,  // default 100
//     seed?: number      // default 42
//   }
//
// Response:
//   TradeClusterResult {
//     clusters: TradeCluster[],
//     summary: string,
//     totalTrades, k, iterations
//   }

import { NextResponse } from 'next/server';
import { requireAdmin, UnauthorizedError } from '@/lib/auth';
import { rateLimit } from '@/lib/rate-limit';
import { db } from '@/lib/db';
import { clusterTrades } from '@/lib/backtest/clustering';
import type { Trade } from '@/lib/backtest/types';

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
  const rl = rateLimit(`post:backtest-clustering:${ip}`, 10);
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
    const k: number | undefined =
      typeof body.k === 'number' ? body.k : undefined;
    const maxIter: number | undefined =
      typeof body.maxIter === 'number' ? body.maxIter : undefined;
    const seed: number | undefined =
      typeof body.seed === 'number' ? body.seed : undefined;

    if (!backtestId) {
      return NextResponse.json(
        { error: 'Missing required field: backtestId' },
        { status: 400 },
      );
    }

    const row = await db.qmIdeaBacktest.findUnique({
      where: { id: backtestId },
      select: { id: true, resultJson: true },
    });
    if (!row) {
      return NextResponse.json(
        { error: `Backtest not found: ${backtestId}` },
        { status: 404 },
      );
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

    const opts: { k?: number; maxIter?: number; seed?: number } = {};
    if (k !== undefined) opts.k = k;
    if (maxIter !== undefined) opts.maxIter = maxIter;
    if (seed !== undefined) opts.seed = seed;

    const result = clusterTrades(trades, opts);
    return NextResponse.json(result);
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : 'Trade clustering failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
