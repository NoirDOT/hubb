import { NextResponse } from 'next/server';
import { resolveToYfinance, resolveSymbol } from '@/lib/symbol-resolver';

export async function POST(request: Request) {
  try {
    const { symbol: rawSymbol } = await request.json();

    if (!rawSymbol) {
      return NextResponse.json({ ok: false, error: 'Symbol is required' }, { status: 400 });
    }

    // Resolve the symbol using our smart resolver
    const info = resolveSymbol(rawSymbol);
    const resolved = info.resolved;

    const yahooUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(resolved)}?range=2y&interval=1d`;

    try {
      const res = await fetch(yahooUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; QuantHub/1.0)',
        },
        signal: AbortSignal.timeout(10000),
      });

      if (!res.ok) {
        return NextResponse.json({
          ok: true,
          message: `Yahoo Finance unavailable for ${rawSymbol} (resolved: ${resolved}) — unavailable — no synthetic fallback`,
          bars: 0,
          fallback: false,
          resolved_symbol: resolved,
          asset_type: info.asset_type,
          display: info.display,
        });
      }

      const data = await res.json();
      const result = data?.chart?.result?.[0];

      if (!result || !result.timestamp || !result.indicators?.quote) {
        return NextResponse.json({
          ok: true,
          message: `No data returned for ${rawSymbol} (resolved: ${resolved}) — unavailable — no synthetic fallback`,
          bars: 0,
          fallback: false,
          resolved_symbol: resolved,
          asset_type: info.asset_type,
          display: info.display,
        });
      }

      const timestamps = result.timestamp as number[];
      const quote = result.indicators.quote[0];
      const bars = timestamps.length;

      return NextResponse.json({
        ok: true,
        message: `Fetched ${bars} daily bars for ${info.display} (${resolved})`,
        bars,
        fallback: false,
        resolved_symbol: resolved,
        asset_type: info.asset_type,
        display: info.display,
        meta: {
          symbol: result.meta?.symbol || resolved,
          currency: result.meta?.currency || info.quote_currency,
          exchange: result.meta?.exchangeName || 'Unknown',
          start: timestamps[0] ? new Date(timestamps[0] * 1000).toISOString().slice(0, 10) : '',
          end: timestamps[timestamps.length - 1] ? new Date(timestamps[timestamps.length - 1] * 1000).toISOString().slice(0, 10) : '',
        },
      });
    } catch {
      return NextResponse.json({
        ok: true,
        message: `Yahoo Finance request failed for ${rawSymbol} (resolved: ${resolved}) — unavailable — no synthetic fallback`,
        bars: 0,
        fallback: false,
        resolved_symbol: resolved,
        asset_type: info.asset_type,
        display: info.display,
      });
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Fetch failed';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
