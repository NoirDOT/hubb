import { NextResponse } from 'next/server';
import { runBacktest } from '@/lib/backtest/engine';
import { getSymbolData } from '@/lib/backtest/data'; // 🆕 Import data function
import type { BacktestConfig, Timeframe } from '@/lib/backtest/types';

export async function POST(request: Request) {
  try {
    const body: any = await request.json();

    // 🆕 Extract timeframe from request (default to '1h')
    const timeframe: Timeframe = body.timeframe || '1d';

    const config: BacktestConfig = {
      strategyId: body.strategyId,
      symbol: body.symbol,
      startDate: body.startDate,
      endDate: body.endDate,
      initialCapital: body.initialCapital ?? 100000,
      commissionPerTrade: body.commissionPerTrade ?? 1,
      slippagePct: body.slippagePct ?? 0.001,
      positionSizePct: body.positionSizePct ?? 100,
      strategyParams: body.strategyParams ?? {},
      timeframe: timeframe, // 🆕 Pass timeframe to engine
    };

    console.log(`[Backtest] Running ${config.strategyId} on ${config.symbol} (${timeframe})`);
    
    const result = runBacktest(config);
    return NextResponse.json(result);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Backtest failed';
    console.error('[Backtest Error]', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
