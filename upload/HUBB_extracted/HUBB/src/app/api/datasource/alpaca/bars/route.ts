/** Alpaca API — Fetch historical bars DIRECTLY from Alpaca (no Python engine needed). */
import { NextRequest, NextResponse } from 'next/server';

interface BarsRequestBody {
  apiKey?: string;
  apiSecret?: string;
  isPaper?: boolean;
  symbol: string;
  timeframe?: string; // 1Min, 5Min, 15Min, 1H, 4H, 1D
  start?: string;     // ISO date or YYYY-MM-DD
  end?: string;       // ISO date or YYYY-MM-DD
  limit?: number;     // max bars (default 1000, max 10000)
  adjustment?: 'raw' | 'split' | 'divided' | 'all';
}

// Map common timeframes to Alpaca format
function normalizeTimeframe(tf?: string): string {
  if (!tf) return '1D';
  const map: Record<string, string> = {
    '1m': '1Min', '5m': '5Min', '15m': '15Min', '30m': '30Min',
    '1h': '1H', '4h': '4H', '1d': '1D', '1day': '1D', 'daily': '1D',
    '1min': '1Min', '5min': '5Min', '15min': '15Min', '30min': '30Min',
    '1hour': '1H', '4hour': '4H', '1w': '1W', '1week': '1W',
  };
  return map[tf.toLowerCase()] || tf;
}

export async function POST(req: NextRequest) {
  try {
    const body: BarsRequestBody = await req.json();
    const {
      apiKey,
      apiSecret,
      isPaper = true,
      symbol,
      timeframe = '1D',
      start,
      end,
      limit = 1000,
      adjustment = 'all',
    } = body;

    // Validate required fields
    if (!symbol) {
      return NextResponse.json(
        { ok: false, error: 'Symbol is required (e.g. AAPL, SPY)' },
        { status: 400 }
      );
    }

    // Fall back to .env if no keys in request body
    const resolvedKey = apiKey || process.env.ALPACA_API_KEY;
    const resolvedSecret = apiSecret || process.env.ALPACA_API_SECRET;

    if (!resolvedKey || !resolvedSecret) {
      return NextResponse.json(
        { ok: false, error: 'Alpaca API key and secret are required (set in .env or pass in request)' },
        { status: 400 }
      );
    }

    // Determine base URL based on paper/live mode
    const baseUrl = isPaper
      ? 'https://data.alpaca.markets'
      : 'https://data.alpaca.markets';

    const tf = normalizeTimeframe(timeframe);

    // Build query params
    const params = new URLSearchParams();
    params.set('limit', Math.min(limit, 10000).toString());
    if (adjustment) params.set('adjustment', adjustment);
    if (start) params.set('start', start);
    if (end) params.set('end', end);
    // Always request some data - default to last 6 months if no dates
    if (!start && !end) {
      const sixMonthsAgo = new Date();
      sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
      params.set('start', sixMonthsAgo.toISOString());
    }

    // Fetch bars from Alpaca Data API v2
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 30000);

    try {
      const res = await fetch(
        `${baseUrl}/v2/stocks/${symbol.toUpperCase()}/bars/${tf}?${params.toString()}`,
        {
          method: 'GET',
          headers: {
            'APCA-API-KEY-ID': resolvedKey,
            'APCA-API-SECRET-KEY': resolvedSecret,
            'Content-Type': 'application/json',
          },
          signal: controller.signal,
        }
      );

      clearTimeout(timeoutId);

      if (res.status === 401 || res.status === 403) {
        return NextResponse.json({
          ok: false,
          error: 'Invalid API key or secret. Check your Alpaca credentials.',
        });
      }

      if (res.status === 429) {
        return NextResponse.json({
          ok: false,
          error: 'Rate limited by Alpaca. Wait a moment and try again.',
        });
      }

      if (res.status === 404) {
        return NextResponse.json({
          ok: false,
          error: `Symbol "${symbol.toUpperCase()}" not found on Alpaca.`,
        });
      }

      if (res.status === 422) {
        return NextResponse.json({
          ok: false,
          error: `Invalid parameters for ${tf} bars. Check your date range and timeframe.`,
        });
      }

      if (!res.ok) {
        const errText = await res.text().catch(() => 'Unknown error');
        console.error(`[Alpaca Bars] API error ${res.status}:`, errText);
        return NextResponse.json({
          ok: false,
          error: `Alpaca data error (${res.status}): ${errText}`,
        });
      }

      const data = await res.json();

      // Alpaca returns { bars: [...], symbol: "...", next_page_token?: "..." }
      const rawBars = data.bars || [];

      if (rawBars.length === 0) {
        return NextResponse.json({
          ok: true,
          message: `No bars found for ${symbol.toUpperCase()} with given parameters`,
          bars: [],
          symbol: symbol.toUpperCase(),
        });
      }

      // Transform to standard OHLCV format
      const bars = rawBars.map((bar: any) => ({
        timestamp: bar.t,           // ISO timestamp
        date: bar.t.split('T')[0],   // YYYY-MM-DD
        open: parseFloat(bar.o),
        high: parseFloat(bar.h),
        low: parseFloat(bar.l),
        close: parseFloat(bar.c),
        volume: parseInt(bar.v, 10),
        tradeCount: bar.n ? parseInt(bar.n, 10) : null,
        vwap: bar.vw ? parseFloat(bar.vw) : null,
      }));

      console.log(`[Alpaca Bars] Fetched ${bars.length} bars for ${symbol.toUpperCase()} (${tf})`);

      return NextResponse.json({
        ok: true,
        message: `Fetched ${bars.length} bars for ${symbol.toUpperCase()}`,
        bars,
        metadata: {
          symbol: symbol.toUpperCase(),
          timeframe: tf,
          startDate: bars[0]?.date,
          endDate: bars[bars.length - 1]?.date,
          totalBars: bars.length,
          nextPageToken: data.next_page_token || null,
        },
      });
    } catch (fetchErr: any) {
      clearTimeout(timeoutId);

      if (fetchErr.name === 'AbortError') {
        return NextResponse.json({
          ok: false,
          error: 'Request timed out after 30 seconds. Try a shorter date range.',
        });
      }

      console.error('[Alpaca Bars] Network error:', fetchErr);
      return NextResponse.json({
        ok: false,
        error: `Network error: ${fetchErr.message || 'Failed to reach Alpaca data API'}`,
      });
    }
  } catch (error: any) {
    console.error('[Alpaca Bars] Request parse error:', error);
    return NextResponse.json(
      { ok: false, error: `Invalid request: ${error.message}` },
      { status: 400 }
    );
  }
}
