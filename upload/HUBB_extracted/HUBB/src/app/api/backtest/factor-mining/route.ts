// ─── POST /api/backtest/factor-mining ──────────────────────────────────
//
// Mines cross-asset factor signals: for each (symbol × indicator) pair,
// computes the Spearman rank correlation between the indicator's value on
// day T and the forward 1-day return on day T+1.
//
// Default symbols: EURUSD, GBPUSD, USDJPY, XAUUSD, SP500
// Default indicators: rsi, macd, atr, bb_width, momentum, volume_ratio
//
// Request body:
//   {
//     symbols?: string[],        // default see above
//     indicators?: FactorName[], // default see above
//     lookbackDays?: number      // default 200
//   }
//
// Response:
//   FactorMiningResult {
//     factors: FactorResult[],
//     topFactors: FactorName[],
//     summary: string,
//     totalSymbols, totalIndicators
//   }

import { NextResponse } from 'next/server';
import { requireAdmin, UnauthorizedError } from '@/lib/auth';
import { rateLimit } from '@/lib/rate-limit';
import {
  mineFactors,
  type FactorName,
} from '@/lib/backtest/factor-mining';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

const DEFAULT_SYMBOLS = ['EURUSD', 'GBPUSD', 'USDJPY', 'XAUUSD', 'SP500'];
const DEFAULT_INDICATORS: FactorName[] = [
  'rsi',
  'macd',
  'atr',
  'bb_width',
  'momentum',
  'volume_ratio',
];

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
  const rl = rateLimit(`post:backtest-factor-mining:${ip}`, 5);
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
    const body: any = await request.json().catch(() => ({}));
    const symbols: string[] =
      Array.isArray(body.symbols) && body.symbols.length > 0
        ? body.symbols
        : DEFAULT_SYMBOLS;
    const indicators: FactorName[] =
      Array.isArray(body.indicators) && body.indicators.length > 0
        ? body.indicators
        : DEFAULT_INDICATORS;
    const lookbackDays: number =
      typeof body.lookbackDays === 'number' ? body.lookbackDays : 200;

    const result = mineFactors(symbols, indicators, lookbackDays);
    return NextResponse.json(result);
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : 'Factor mining failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
