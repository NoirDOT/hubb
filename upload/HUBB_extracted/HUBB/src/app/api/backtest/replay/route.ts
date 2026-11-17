import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextResponse } from 'next/server';
import { generateReplaySteps } from '@/lib/replay';
import { extractBacktestConfig } from '@/lib/backtest/extract-config';
import { rateLimit } from '@/lib/rate-limit';
import { fetchMarketBars } from '@/lib/quant-mind/market-data-router';
import type { BacktestConfig, ReplayStep } from '@/lib/backtest/types';

// BATCH-QFORGE fix: route-level rate limit + function timeout for expensive POST routes.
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
  // BATCH-QFORGE fix: rate limit — 10/min per IP. Each call can trigger a
  // Python engine round-trip + heavy math (grid search, Monte Carlo, etc.).
  const ip =
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip')?.trim() ||
    'unknown';
  const rl = rateLimit(`post:backtest-replay:${ip}`, 10);
  if (!rl.ok) {
    return NextResponse.json(
      {
        error: `Rate limit: max 10 requests/minute. Retry in ${Math.ceil(rl.retryAfterMs / 1000)}s.`,
      },
      {
        status: 429,
        headers: { 'Retry-After': String(Math.ceil(rl.retryAfterMs / 1000)) },
      }
    );
  }
  try {
    const body: any = await request.json();

    // The ReplayScrubber sends flat fields (strategyId, symbol, ...).
    // `extractBacktestConfig` handles both the flat and nested `{config: {...}}`
    // shapes — it falls back to the body itself when `body.config` is missing.
    const config: BacktestConfig = extractBacktestConfig(body);

    if (!config.strategyId || !config.symbol) {
      return NextResponse.json(
        { error: 'Missing required fields: strategyId, symbol' },
        { status: 400 }
      );
    }

    // ── Fetch real market data when a timeframe + date range is provided ──
    // The replay generator needs the same bars the backtest used — otherwise
    // the equity curve in the replay won't match what the user saw in the
    // Backtest panel. If real bars are unavailable we fall back to the
    // synthetic generator inside the replay lib.
    if (
      !config.preFetchedBars ||
      config.preFetchedBars.length === 0
    ) {
      const timeframe = config.timeframe || '1d';
      const startDate = config.startDate;
      const endDate = config.endDate;
      if (startDate && endDate) {
        try {
          const result = await fetchMarketBars({
            symbol: config.symbol,
            timeframe,
            startDate,
            endDate,
            preferSource: 'auto',
          });
          if (result.bars.length > 0) {
            config.preFetchedBars = result.bars;
            config.dataSource = result.source as any;
            console.log(`[Replay API] Using ${result.bars.length} real bars from ${result.source}`);
          } else {
            console.warn(`[Replay API] No real bars available — synthetic fallback. ${result.error ?? ''}`);
          }
        } catch (e) {
          console.warn(`[Replay API] Market data fetch failed — synthetic fallback:`, e instanceof Error ? e.message : e);
        }
      }
    }

    // `generateReplaySteps` honors `config.preFetchedBars` when set, falling
    // back to the synthetic generator otherwise.
    const result: ReplayStep[] = generateReplaySteps(config);
    return NextResponse.json(result);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Replay generation failed';
    console.error('[Replay API] Error:', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

