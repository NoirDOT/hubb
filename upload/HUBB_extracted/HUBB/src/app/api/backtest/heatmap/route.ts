// ─── POST /api/backtest/heatmap ─────────────────────────────────────────
//
// Builds a 2D parameter heatmap grid from a set of optimization results.
//
// The optimization results can be supplied either:
//   1. Inline: { results: OptimizationResult[] }
//   2. By reference: { optimizationId: string } — loads the most recent
//      QmIdeaBacktest rows for that ideaId and builds an OptimizationResult
//      per row from its stored configJson + resultJson + headline metrics.
//
// Request body:
//   {
//     optimizationId?: string,
//     results?: OptimizationResult[]   // takes precedence if present
//   }
//
// Response:
//   HeatmapGrid {
//     paramNameX, paramNameY,
//     xLabels, yLabels,
//     cells: HeatmapCell[],
//     bestCell: { x, y, sharpe },
//     sensitivities: HeatmapSensitivity[],
//     sharpeRange: { min, max }
//   }

import { NextResponse } from 'next/server';
import { requireAdmin, UnauthorizedError } from '@/lib/auth';
import { rateLimit } from '@/lib/rate-limit';
import { db } from '@/lib/db';
import { buildHeatmapGrid } from '@/lib/backtest/heatmap';
import type { OptimizationResult } from '@/lib/backtest/types';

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
  const rl = rateLimit(`post:backtest-heatmap:${ip}`, 10);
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
    let results: OptimizationResult[] | undefined = Array.isArray(body.results)
      ? (body.results as OptimizationResult[])
      : undefined;
    const optimizationId: string | undefined = body.optimizationId;

    // If no inline results were supplied, load by optimizationId (ideaId).
    if ((!results || results.length === 0) && optimizationId) {
      const rows = await db.qmIdeaBacktest.findMany({
        where: { ideaId: optimizationId },
        orderBy: { createdAt: 'desc' },
        take: 200,
        select: {
          configJson: true,
          resultJson: true,
          sharpeRatio: true,
          maxDrawdown: true,
          totalReturn: true,
          finalEquity: true,
        },
      });
      results = rows
        .map((r) => {
          let params: Record<string, number> = {};
          try {
            const cfg = JSON.parse(r.configJson);
            if (cfg?.strategyParams && typeof cfg.strategyParams === 'object') {
              params = cfg.strategyParams as Record<string, number>;
            }
          } catch {
            /* ignore — params stays empty */
          }
          let metrics: OptimizationResult['metrics'] | Record<string, unknown> =
            {};
          try {
            const res = JSON.parse(r.resultJson);
            if (res?.metrics) metrics = res.metrics;
          } catch {
            /* ignore — metrics stays empty */
          }
          return {
            params,
            metrics: metrics as OptimizationResult['metrics'],
            finalEquity: r.finalEquity,
            totalReturn: r.totalReturn,
            sharpeRatio: r.sharpeRatio,
            maxDrawdown: r.maxDrawdown,
          } as OptimizationResult;
        })
        .filter((r) => Object.keys(r.params).length > 0);
    }

    if (!results || results.length === 0) {
      return NextResponse.json(
        {
          error:
            'No optimization results available. Pass `results` inline or `optimizationId` referencing a stored idea with backtests.',
        },
        { status: 400 },
      );
    }

    const grid = buildHeatmapGrid(results);
    return NextResponse.json(grid);
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : 'Heatmap build failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
