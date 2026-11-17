import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextResponse } from 'next/server';
import { runStressTest } from '@/lib/stress';
import { extractBacktestConfig } from '@/lib/backtest/extract-config';
import { rateLimit } from '@/lib/rate-limit';
import { fetchMarketBars } from '@/lib/quant-mind/market-data-router';
import type { BacktestConfig, StressTestResult } from '@/lib/backtest/types';

// BATCH-QFORGE fix: route-level rate limit + function timeout for expensive POST routes.
export const dynamic = 'force-dynamic';
export const maxDuration = 90; // stress tests span multiple crisis windows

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
  const rl = rateLimit(`post:backtest-stress:${ip}`, 5);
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
  // Note: the Python engine exposes stress at `/api/python/stress` (not under
  // the /backtest prefix). It accepts `{config, crisis_ids?}` — the TS route
  // only takes `{config}`, which is a valid subset of the Python payload, so
  // we forward the body verbatim.
  try {
    const PYTHON = process.env.PYTHON_ENGINE_URL || 'http://localhost:8001';
    const pyRes = await fetch(`${PYTHON}/api/python/stress`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60000),
    });
    if (pyRes.ok) {
      return NextResponse.json(await pyRes.json());
    }
    console.warn(`[Stress API] Python engine returned ${pyRes.status} — falling back to TS`);
  } catch {
    // Python engine not running — fall through to TS
  }

  // ── TS fallback ─────────────────────────────────────────────────────
  try {
    // The StressTestPanel sends flat fields (strategyId, symbol, ...).
    // Some callers may still send the nested `{config: {...}}` shape.
    // `extractBacktestConfig` handles both — it falls back to the body
    // itself when `body.config` is missing.
    const config: BacktestConfig = extractBacktestConfig(body);

    if (!config.strategyId || !config.symbol) {
      return NextResponse.json(
        { error: 'Missing required fields: strategyId, symbol' },
        { status: 400 }
      );
    }

    // ── Fetch real market data when a timeframe + date range is provided ──
    // Stress test windows span historical crisis periods (e.g. 2008 GFC) that
    // pre-date the synthetic data generator. Without real bars the backtest
    // would silently run on synthetic data and produce nonsense results.
    const timeframe = config.timeframe || '1d';
    try {
      const result = await fetchMarketBars({
        symbol: config.symbol,
        timeframe,
        startDate: '2008-01-01', // Earliest crisis window start
        endDate: new Date().toISOString().slice(0, 10),
        preferSource: 'yfinance',
      });
      if (result.bars.length > 0) {
        config.preFetchedBars = result.bars;
        config.dataSource = result.source as any;
        console.log(`[Stress API] Using ${result.bars.length} real bars from ${result.source} for crisis windows`);
      } else {
        console.warn(`[Stress API] No real bars available — falling back to synthetic data. ${result.error ?? ''}`);
      }
    } catch (e) {
      console.warn(`[Stress API] Market data fetch failed — falling back to synthetic data:`, e instanceof Error ? e.message : e);
    }

    const result: StressTestResult[] = runStressTest(config);
    return NextResponse.json(result);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Stress test failed';
    console.error('[Stress API] Error:', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
