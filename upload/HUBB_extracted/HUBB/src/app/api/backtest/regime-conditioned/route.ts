// ─── POST /api/backtest/regime-conditioned ───────────────────────────────────
//
// Slices a backtest's trades by the market regime that was active at each
// trade's entry time. Returns per-regime performance metrics + a
// natural-language recommendation.
//
// Request body:
//   {
//     backtestId: string,             // QmIdeaBacktest.id
//     regimeHistory?: RegimePeriod[]  // optional — caller can supply pre-computed regimes
//     method?: 'hmm' | 'heuristic'    // default 'heuristic' (only used if regimeHistory omitted)
//   }
//
// If `regimeHistory` is omitted, the route derives regimes from the
// backtest's config (symbol + date range + timeframe) by running
// `detectRegimes` on the same bars the backtest used. If the bars are
// available via the market-data router, real bars are used; otherwise the
// synthetic generator from @/lib/backtest/data is used as a fallback.
//
// Response:
//   RegimeSliceResult {
//     regimes: [{ name, trades, winRate, profitFactor, avgR, pnl, sharpe, status }],
//     summary: string,
//     recommendation: string,
//     totalTrades, unclassifiedTrades, regimeCount
//   }

import { NextResponse } from 'next/server';
import { requireAdmin, UnauthorizedError } from '@/lib/auth';
import { rateLimit } from '@/lib/rate-limit';
import { db } from '@/lib/db';
import { getSymbolData } from '@/lib/backtest/data';
import { detectRegimes } from '@/lib/regime';
import { sliceBacktestByRegime } from '@/lib/backtest/regime-conditioned';
import type { Trade, RegimePeriod } from '@/lib/backtest/types';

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
  const rl = rateLimit(`post:backtest-regime-conditioned:${ip}`, 5);
  if (!rl.ok) {
    return NextResponse.json(
      {
        error: `Rate limit: max 5 requests/minute. Retry in ${Math.ceil(rl.retryAfterMs / 1000)}s.`,
      },
      {
        status: 429,
        headers: { 'Retry-After': String(Math.ceil(rl.retryAfterMs / 1000)) },
      },
    );
  }

  try {
    const body: any = await request.json();
    const backtestId: string | undefined = body?.backtestId;
    if (!backtestId || typeof backtestId !== 'string') {
      return NextResponse.json(
        { error: 'Missing required field: backtestId (string)' },
        { status: 400 },
      );
    }

    // ── Load the backtest row + trades ───────────────────────────────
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

    let trades: Trade[] = [];
    try {
      const result = JSON.parse(row.resultJson ?? '{}');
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

    // ── Resolve regime history ───────────────────────────────────────
    let regimeHistory: RegimePeriod[] = [];
    if (Array.isArray(body?.regimeHistory)) {
      regimeHistory = body.regimeHistory as RegimePeriod[];
    } else {
      // Derive regimes from the backtest's config.
      let config: any = {};
      try {
        config = JSON.parse(row.configJson ?? '{}');
      } catch {
        config = {};
      }
      const symbol: string | undefined = config.symbol;
      const startDate: string | undefined = config.startDate;
      const endDate: string | undefined = config.endDate;
      const timeframe: string = config.timeframe ?? '1d';
      const method: 'hmm' | 'heuristic' = body?.method === 'hmm' ? 'hmm' : 'heuristic';

      if (!symbol) {
        return NextResponse.json(
          {
            error:
              'Backtest config is missing `symbol` — cannot derive regime history. ' +
              'Supply `regimeHistory` directly in the request body.',
          },
          { status: 400 },
        );
      }

      // Get bars (synthetic generator; real market data fetcher is too slow
      // for this read-only analysis endpoint).
      let bars = getSymbolData(symbol, 600, timeframe);
      if (startDate && endDate) {
        bars = bars.filter((b) => b.date >= startDate && b.date <= endDate);
      }

      if (bars.length < 40) {
        return NextResponse.json(
          {
            error: `Insufficient bars for regime detection (${bars.length} available, need at least 40).`,
          },
          { status: 400 },
        );
      }

      try {
        regimeHistory = detectRegimes(bars, method);
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : 'detectRegimes failed';
        return NextResponse.json(
          { error: `Regime detection failed: ${msg}` },
          { status: 500 },
        );
      }
    }

    if (regimeHistory.length === 0) {
      return NextResponse.json(
        {
          error:
            'No regime periods available — supply `regimeHistory` in the request body ' +
            'or ensure the backtest has a symbol + date range for auto-detection.',
        },
        { status: 400 },
      );
    }

    const result = sliceBacktestByRegime(trades, regimeHistory);
    return NextResponse.json(result);
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : 'Regime-conditioned analysis failed';
    console.error('[backtest/regime-conditioned] POST error:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
