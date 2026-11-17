/**
 * Genetic Breeder API — calls the TypeScript genetic lib directly.
 * Replaces the previous Python-engine proxy.
 *
 * Body shape matches Python engine (snake_case). Converted to camelCase
 * for the TS GeneticBreederConfig interface.
 *
 * The response is transformed to include snake_case percentage-point
 * aliases on evolved_metrics so the GeneticBreederPanel can read
 * evolved_metrics.total_return_pct, sharpe_ratio, etc.
 *
 * 🆕 Pre-fetches live bars from yfinance so the breeder runs on real
 * market data instead of synthetic GARCH random walks.
 */
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextRequest, NextResponse } from 'next/server';
import { runGeneticBreeder, type GeneticBreederConfig } from '@/lib/genetic';
import { fetchMarketBars } from '@/lib/quant-mind/market-data-router';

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

    const symbol = body.symbol ?? 'SPY';
    const startDate = body.startDate ?? body.start_date ?? '2020-01-01';
    const endDate = body.endDate ?? body.end_date ?? '2024-12-31';
    const timeframe = body.timeframe ?? '1d';

    // ── Pre-fetch live bars so the breeder runs on real data ──────
    // This is the key fix: instead of defaulting to synthetic data,
    // we fetch real yfinance bars once and reuse them across all
    // population×generation backtests in the breeder.
    let preFetchedBars;
    try {
      const result = await fetchMarketBars({
        symbol,
        timeframe,
        startDate,
        endDate,
        preferSource: 'yfinance',
      });
      if (result.bars.length > 0) {
        preFetchedBars = result.bars;
        console.debug(
          `[genetic/breed] Pre-fetching live bars: symbol=${symbol} tf=${timeframe} ` +
          `range=${startDate}→${endDate} prefer=yfinance → ${result.bars.length} bars from ${result.source}`
        );
      } else {
        console.warn(
          `[genetic/breed] yfinance returned 0 bars for ${symbol} — falling back to synthetic data`
        );
      }
    } catch (fetchErr: any) {
      console.warn(
        `[genetic/breed] Live data fetch failed (${fetchErr.message}) — falling back to synthetic data`
      );
    }

    const cfg: GeneticBreederConfig = {
      strategyId: body.strategy_id ?? body.strategyId,
      symbol,
      populationSize: body.population_size ?? body.populationSize,
      generations: body.generations,
      mutationRate: body.mutation_rate ?? body.mutationRate,
      dataSource: preFetchedBars ? 'yfinance' : (body.data_source ?? body.dataSource ?? 'synthetic'),
      preFetchedBars,
      startDate,
      endDate,
      timeframe,
      initialCapital: body.initialCapital ?? body.initial_capital ?? 100000,
      commissionPerTrade: body.commissionPerTrade ?? body.commission_per_trade ?? 1,
      slippagePct: body.slippagePct ?? body.slippage_pct ?? 0.001,
      positionSizePct: body.positionSizePct ?? body.position_size_pct ?? 100,
      aiGuided: body.ai_guided ?? body.aiGuided ?? false,
    };

    if (preFetchedBars) {
      console.debug(
        `[genetic/breed] Using ${preFetchedBars.length} live bars from yfinance ` +
        `(all ${cfg.populationSize}×${cfg.generations} backtests will reuse them)`
      );
    }

    const rawResult = await runGeneticBreeder(cfg);

    // Transform evolved_metrics and default_metrics to include snake_case
    // percentage-point aliases that the GeneticBreederPanel expects:
    //   total_return_pct  = totalReturn * 100
    //   sharpe_ratio      = sharpeRatio
    //   max_drawdown_pct  = maxDrawdown * 100
    //   total_trades      = totalTrades
    const transformMetrics = (m: any) => {
      if (!m) return null;
      return {
        ...m,
        total_return_pct: Math.round((m.totalReturn ?? 0) * 10000) / 100,
        sharpe_ratio: Math.round((m.sharpeRatio ?? 0) * 100) / 100,
        max_drawdown_pct: Math.round((m.maxDrawdown ?? 0) * 10000) / 100,
        total_trades: m.totalTrades ?? 0,
      };
    };

    const result = {
      ...rawResult,
      evolved_metrics: transformMetrics(rawResult.evolved_metrics),
      default_metrics: transformMetrics(rawResult.default_metrics),
    };

    return NextResponse.json(result);
  } catch (error: any) {
    return NextResponse.json(
      { detail: error?.message ?? 'Internal error' },
      { status: 400 }
    );
  }
}
