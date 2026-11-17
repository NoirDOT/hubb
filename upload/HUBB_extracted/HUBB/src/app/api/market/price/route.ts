/**
 * GET /api/market/price?symbol=EURUSD
 * ----------------------
 * Returns the live market price for a single symbol via yfinance.
 * Uses the same 15s stale-while-revalidate cache as the yfinance-live module.
 *
 * Response:
 *   {
 *     symbol: "EURUSD",
 *     yahooSymbol: "EURUSD=X",
 *     price: 1.0842,
 *     prevClose: 1.0835,
 *     change: 0.0007,
 *     changePercent: 0.0646,
 *     currency: "USD",
 *     exchange: "FX",
 *     marketState: "REGULAR",
 *     fetchedAt: "2025-01-15T10:30:00.000Z",
 *     fromCache: true
 *   }
 *
 * Returns 404 if the symbol is not provided.
 * Returns null price if yfinance can't fetch (market closed, bad symbol, etc.).
 */

import { NextRequest, NextResponse } from 'next/server';
import { getYfinanceLivePrice } from '@/lib/yfinance-live';

export const dynamic = 'force-dynamic';
export const revalidate = 15;

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const symbol = searchParams.get('symbol');

  if (!symbol) {
    return NextResponse.json(
      { error: 'Missing ?symbol= query parameter' },
      { status: 400 },
    );
  }

  try {
    const result = await getYfinanceLivePrice(symbol);

    if (!result) {
      return NextResponse.json({
        symbol,
        price: null,
        error: 'Price unavailable — yfinance could not fetch data for this symbol',
      });
    }

    return NextResponse.json(result, {
      headers: {
        'Cache-Control': 'public, max-age=10, stale-while-revalidate=15',
      },
    });
  } catch (err) {
    console.error('[market/price] fatal:', err);
    return NextResponse.json(
      {
        symbol,
        price: null,
        error: err instanceof Error ? err.message : 'Unknown error',
      },
      { status: 200 }, // 200 with null price — UI shows graceful fallback
    );
  }
}
