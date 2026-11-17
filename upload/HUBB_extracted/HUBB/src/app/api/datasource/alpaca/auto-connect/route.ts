/** Auto-connect to Alpaca using .env credentials (no keys needed in request body). */
import { NextResponse } from 'next/server';

export async function GET() {
  const apiKey = process.env.ALPACA_API_KEY;
  const apiSecret = process.env.ALPACA_API_SECRET;
  const isPaper = process.env.ALPACA_IS_PAPER !== 'false';

  if (!apiKey || !apiSecret) {
    return NextResponse.json({
      ok: false,
      configured: false,
      error: 'No ALPACA_API_KEY / ALPACA_API_SECRET found in .env',
    });
  }

  // Test the connection using the paper/live account endpoint
  const baseUrl = isPaper
    ? 'https://paper-api.alpaca.markets'
    : 'https://api.alpaca.markets';

  try {
    const res = await fetch(`${baseUrl}/v2/account`, {
      method: 'GET',
      headers: {
        'APCA-API-KEY-ID': apiKey,
        'APCA-API-SECRET-KEY': apiSecret,
      },
      signal: AbortSignal.timeout(10000),
    });

    if (res.status === 401 || res.status === 403) {
      return NextResponse.json({
        ok: false,
        configured: true,
        error: 'Keys found in .env but Alpaca rejected them (401/403). Check your credentials.',
      });
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => 'Unknown error');
      return NextResponse.json({
        ok: false,
        configured: true,
        error: `Alpaca API error (${res.status}): ${errText}`,
      });
    }

    const account = await res.json();

    return NextResponse.json({
      ok: true,
      configured: true,
      fromEnv: true,
      isPaper,
      keyPrefix: apiKey.substring(0, 8) + '...',
      message: `Connected to ${isPaper ? 'paper' : 'live'} account via .env`,
      account: {
        id: account.id,
        status: account.status,
        currency: account.currency,
        buying_power: account.buying_power,
      },
    });
  } catch (err: any) {
    return NextResponse.json({
      ok: false,
      configured: true,
      error: `Network error: ${err.message || 'Failed to reach Alpaca'}`,
    });
  }
}