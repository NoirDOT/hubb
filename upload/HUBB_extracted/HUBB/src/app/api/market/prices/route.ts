/**
 * POST /api/market/prices
 * ----------------------
 * Batch-fetch live prices for multiple symbols via yfinance.
 *
 * Request body: { symbols: string[] }
 * Response: { prices: Record<string, LivePriceResult | null> }
 *
 * Used by Paper Trading and Bot Dashboard panels to get prices
 * for all active positions/bots in a single request.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getYfinanceLivePrices } from '@/lib/yfinance-live';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const symbols: string[] = Array.isArray(body?.symbols) ? body.symbols : [];

    if (symbols.length === 0) {
      return NextResponse.json({ prices: {} });
    }

    // Limit batch size to prevent abuse
    const limited = symbols.slice(0, 50);

    const priceMap = await getYfinanceLivePrices(limited);

    // Convert Map to Record for JSON serialization
    const prices: Record<string, any> = {};
    for (const [sym, result] of priceMap) {
      prices[sym] = result;
    }

    return NextResponse.json({ prices });
  } catch (err) {
    console.error('[market/prices] fatal:', err);
    return NextResponse.json(
      { prices: {}, error: err instanceof Error ? err.message : 'Unknown error' },
      { status: 200 },
    );
  }
}
