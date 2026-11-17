/**
 * Tournament API — runs tournament using the TS tournament lib.
 *
 * Accepts date range, capital, and data_source from the frontend
 * and forwards them into computeTournament so each backtest
 * respects the user's dashboard settings (not hardcoded values).
 */
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextRequest, NextResponse } from 'next/server';
import { computeTournament } from '@/lib/tournament';

export async function POST(req: NextRequest) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  try {
    const body = await req.json();
    // Tolerate either `entries` (Python API field) or `strategies` (alias)
    const entries = Array.isArray(body.entries)
      ? body.entries
      : Array.isArray(body.strategies)
        ? body.strategies
        : [];
    if (entries.length < 2) {
      return NextResponse.json(
        {
          name: body.name || `Tournament ${new Date().toISOString().slice(0, 10)}`,
          rounds: [],
          champion: null,
          final_rankings: [],
          message:
            'Tournament requires at least 2 entries. Send `entries: [{strategy_id, symbol, params?}, ...]`.',
        },
        { status: 200 },
      );
    }

    // Merge front-end settings into the tournament config so
    // computeTournament backtests use the correct dates / capital / source.
    const config = {
      ...body,
      entries,
      start_date: body.start_date || body.startDate || '2023-01-01',
      end_date: body.end_date || body.endDate || '2024-12-31',
      initial_capital: body.initial_capital || body.initialCapital || 100000,
      data_source: body.data_source || body.dataSource || 'yfinance',
    };

    const result = await computeTournament(config);
    return NextResponse.json(result);
  } catch (error: any) {
    return NextResponse.json({ detail: error.message }, { status: 400 });
  }
}
