import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextResponse } from 'next/server';
import { runPerformanceAttribution } from '@/lib/attribution';
import { runBacktest } from '@/lib/backtest/engine';
import { extractBacktestConfig } from '@/lib/backtest/extract-config';
import { rateLimit } from '@/lib/rate-limit';
import { fetchMarketBars } from '@/lib/quant-mind/market-data-router';
import type { Trade, OHLCVBar, EquityPoint, PerformanceAttribution, BacktestConfig } from '@/lib/backtest/types';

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
  const rl = rateLimit(`post:backtest-attribution:${ip}`, 10);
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
  // Parse body once — used by both the Python proxy attempt and the TS fallback.
  const body: any = await request.json();

  // ── Try the Python engine first ────────────────────────────────────
  // Note: the Python engine exposes attribution at `/api/python/attribution`
  // (not under the /backtest prefix). It accepts a BacktestConfig payload
  // while the TS route takes `{trades, bars, equityCurve}` (or, as of this
  // fix, a flat BacktestConfig). We forward the body verbatim — a 4xx from
  // the Python side will trigger the TS fallback.
  try {
    const PYTHON = process.env.PYTHON_ENGINE_URL || 'http://localhost:8001';
    const pyRes = await fetch(`${PYTHON}/api/python/attribution`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60000),
    });
    if (pyRes.ok) {
      return NextResponse.json(await pyRes.json());
    }
    console.warn(`[Attribution API] Python engine returned ${pyRes.status} — falling back to TS`);
  } catch {
    // Python engine not running — fall through to TS
  }

  // ── TS fallback ─────────────────────────────────────────────────────
  try {
    // Accept any of these inputs:
    //   1. {trades, bars, equityCurve}               — direct (legacy)
    //   2. {backtestResult, ...config fields}        — from AttributionPanel
    //   3. {strategyId, symbol, startDate, endDate}  — flat config (run backtest)
    //   4. {config: {...}}                           — nested config
    let trades: Trade[] | undefined = body.trades;
    let bars: OHLCVBar[] | undefined = body.bars;
    let equityCurve: EquityPoint[] | undefined = body.equityCurve;

    // Pull trades + equityCurve from a provided backtestResult if the
    // caller didn't pass them directly.
    if ((!trades || !equityCurve) && body.backtestResult) {
      trades = trades ?? body.backtestResult.trades;
      equityCurve = equityCurve ?? body.backtestResult.equityCurve;
      console.log(`[Attribution API] Extracted ${trades?.length ?? 0} trades and ${equityCurve?.length ?? 0} equity points from backtestResult`);
    }

    // ── Need bars? Fetch them with the market data router ─────────────
    // The AttributionPanel doesn't have raw bars (only the equity curve +
    // trades). We fetch real bars when a config is available; if that
    // fails we fall through to running a fresh backtest (which will
    // generate synthetic bars as a last resort).
    const config: BacktestConfig | null = body.strategyId
      ? extractBacktestConfig(body)
      : body.config
        ? extractBacktestConfig(body)
        : null;

    if (!bars && config && config.symbol && config.startDate && config.endDate) {
      const timeframe = config.timeframe || '1d';
      try {
        const result = await fetchMarketBars({
          symbol: config.symbol,
          timeframe,
          startDate: config.startDate,
          endDate: config.endDate,
          preferSource: 'auto',
        });
        if (result.bars.length > 0) {
          bars = result.bars;
          console.log(`[Attribution API] Fetched ${bars.length} bars from ${result.source}`);
        } else {
          console.warn(`[Attribution API] Market data fetch returned 0 bars — will run a fresh backtest. ${result.error ?? ''}`);
        }
      } catch (e) {
        console.warn(`[Attribution API] Market data fetch failed — will run a fresh backtest:`, e instanceof Error ? e.message : e);
      }
    }

    // ── Still missing data? Run a fresh backtest to populate everything ──
    if ((!trades || !bars || !equityCurve) && config && config.strategyId && config.symbol) {
      console.log('[Attribution API] Running a fresh backtest to populate trades/bars/equityCurve');
      // Reuse the fetched bars if we have them — avoids a second fetch.
      const btConfig: BacktestConfig = {
        ...config,
        ...(bars && bars.length > 0 ? { preFetchedBars: bars } : {}),
      };
      const btResult = runBacktest(btConfig);
      trades = trades ?? btResult.trades;
      equityCurve = equityCurve ?? btResult.equityCurve;
      // If we still don't have bars (e.g. no preFetchedBars and the engine
      // used synthetic), pull them from the engine's data layer via the
      // backtest config — we approximate by using the equity curve dates.
      if (!bars) {
        // The engine generated synthetic bars internally; we can't easily
        // recover them without refactoring. Use the equity curve points
        // as a proxy so the attribution lib at least has price-like data.
        bars = equityCurve.map((p) => ({
          date: p.date,
          open: p.equity,
          high: p.equity,
          low: p.equity,
          close: p.equity,
          volume: 0,
        }));
      }
    }

    if (!trades || !bars || !equityCurve) {
      return NextResponse.json(
        { error: 'Missing required data: provide {trades, bars, equityCurve}, a backtestResult, or a BacktestConfig (strategyId, symbol, startDate, endDate) so the API can run a backtest internally.' },
        { status: 400 }
      );
    }

    const result: PerformanceAttribution = runPerformanceAttribution(trades, bars, equityCurve);
    return NextResponse.json(result);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Performance attribution failed';
    console.error('[Attribution API] Error:', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
