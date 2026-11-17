/**
 * Sentiment News API — calls the TypeScript sentiment lib directly.
 * Replaces the previous Python-engine proxy.
 *
 * Body shape matches Python engine: { api_key, api_secret, symbol, limit }
 * Falls back to env-based ALPACA_API_KEY / ALPACA_API_SECRET when the body
 * doesn't include credentials — so the user doesn't have to re-enter them
 * in every panel.
 */
import { NextRequest, NextResponse } from 'next/server';
import { fetchAlpacaNews } from '@/lib/sentiment';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();

    // Use body credentials first, then fall back to environment variables
    const apiKey = body.api_key ?? body.apiKey ?? process.env.ALPACA_API_KEY;
    const apiSecret = body.api_secret ?? body.apiSecret ?? process.env.ALPACA_API_SECRET;
    if (!apiKey || !apiSecret) {
      return NextResponse.json(
        {
          detail:
            'Alpaca API key and secret required. Set ALPACA_API_KEY and ALPACA_API_SECRET in .env, or provide them in the Data Source panel.',
        },
        { status: 400 }
      );
    }
    const result = await fetchAlpacaNews(
      apiKey,
      apiSecret,
      body.symbol,
      body.limit
    );
    return NextResponse.json(result);
  } catch (error: any) {
    return NextResponse.json(
      { detail: error?.message ?? 'Internal error' },
      { status: 400 }
    );
  }
}
