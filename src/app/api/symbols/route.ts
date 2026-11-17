import { NextResponse } from 'next/server';
import { SYMBOL_DB, searchSymbols, resolveSymbol } from '@/lib/backtest/symbol-db';

/**
 * GET /api/symbols?q=EURUSD
 *   → searches the symbol database for matches (by canonical symbol, alias,
 *     prefix, or name substring). Returns up to 12 results.
 *
 * GET /api/symbols
 *   → returns ALL symbols in the database (for initial dropdown population).
 *
 * GET /api/symbols?resolve=EUR/USD
 *   → returns the single canonical symbol entry for the given variation.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const query = searchParams.get('q')?.trim() ?? '';
  const resolve = searchParams.get('resolve')?.trim() ?? '';

  // Resolve mode — return single canonical entry for a variation
  if (resolve) {
    const entry = resolveSymbol(resolve);
    if (!entry) {
      return NextResponse.json(
        { error: `No symbol matches "${resolve}".` },
        { status: 404 },
      );
    }
    return NextResponse.json({ symbol: entry });
  }

  // Search mode
  if (query) {
    const results = searchSymbols(query, 12);
    return NextResponse.json({ symbols: results, query });
  }

  // Full list
  return NextResponse.json({ symbols: SYMBOL_DB });
}
