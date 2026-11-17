import { NextRequest, NextResponse } from 'next/server';

/**
 * CoinGecko proxy route — forwards requests to the CoinGecko API
 * from the backend to avoid CORS issues when calling from the browser.
 *
 * Supported query params:
 *   type: 'markets' | 'chart' | 'exchanges'
 *   coin_id: CoinGecko coin ID (e.g. 'bitcoin')
 *   days: number of days for chart data
 */

const COINGECKO_BASE = 'https://api.coingecko.com/api/v3';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const type = searchParams.get('type') || 'markets';
  const coinId = searchParams.get('coin_id') || 'bitcoin';
  const days = searchParams.get('days') || '30';

  let url: string;

  switch (type) {
    case 'markets':
      url = `${COINGECKO_BASE}/coins/markets?vs_currency=usd&ids=${coinId}&order=market_cap_desc&sparkline=false`;
      break;
    case 'chart':
      url = `${COINGECKO_BASE}/coins/${coinId}/market_chart?vs_currency=usd&days=${days}`;
      break;
    case 'exchanges':
      url = `${COINGECKO_BASE}/exchanges?per_page=10`;
      break;
    default:
      return NextResponse.json({ error: 'Invalid type parameter' }, { status: 400 });
  }

  try {
    // Use CoinGecko API key if available for higher rate limits
    const cgApiKey = process.env.COINGECKO_API_KEY;
    const headers: Record<string, string> = {
      'Accept': 'application/json',
    };
    if (cgApiKey) {
      headers['x-cg-demo-api-key'] = cgApiKey;
    }

    const res = await fetch(url, {
      headers,
      next: { revalidate: 60 }, // Cache for 60 seconds
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      if (res.status === 429) {
        return NextResponse.json(
          {
            error: 'CoinGecko API rate limit exceeded',
            detail: 'You have hit the CoinGecko free tier rate limit. Please wait a moment and try again, or set COINGECKO_API_KEY env var for higher limits.',
            retryAfter: res.headers.get('Retry-After') || '60',
          },
          { status: 429, headers: { 'Retry-After': res.headers.get('Retry-After') || '60' } }
        );
      }
      if (res.status === 401 || res.status === 403) {
        return NextResponse.json(
          { error: 'CoinGecko API authentication error', detail: 'Invalid or missing API key. Set COINGECKO_API_KEY env var for authenticated access.' },
          { status: res.status }
        );
      }
      return NextResponse.json(
        { error: `CoinGecko API error: ${res.status}`, detail: text },
        { status: res.status }
      );
    }

    const data = await res.json();
    return NextResponse.json(data);
  } catch (err) {
    return NextResponse.json(
      { error: 'Failed to fetch from CoinGecko', detail: String(err) },
      { status: 502 }
    );
  }
}
