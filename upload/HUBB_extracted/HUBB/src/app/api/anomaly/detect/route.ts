/**
 * Anomaly Detection API — calls the TypeScript anomaly lib directly.
 *
 * Accepts the body shape the AnomalyPanel sends:
 *   {
 *     config: {
 *       strategy_id | strategyId,
 *       symbol,
 *       startDate?, endDate?,         // camelCase OR
 *       start_date?, end_date?,       // snake_case
 *       initialCapital?, commissionPerTrade?, slippagePct?,
 *       positionSizePct?, timeframe?,
 *       strategyParams?,
 *     },
 *     lookback?: number,
 *   }
 *
 * Normalizes the config to a proper BacktestConfig (camelCase) and runs
 * the anomaly detection lib, which calls runBacktest internally.
 */
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextRequest, NextResponse } from 'next/server';
import { runAnomalyDetection } from '@/lib/anomaly';
import { extractBacktestConfig } from '@/lib/backtest/extract-config';
import { getStrategyById } from '@/lib/strategies/registry';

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

    // Pull config from body.config (preferred) or body itself (flat).
    const rawConfig =
      body && typeof body === 'object' && body.config
        ? body.config
        : body;

    // Extract with the shared helper (handles flat vs nested + camelCase).
    const config = extractBacktestConfig({ config: rawConfig });

    // ── Normalize snake_case → camelCase ──────────────────────────
    // AnomalyPanel sends { strategy_id, symbol } in snake_case.
    if (!config.strategyId && rawConfig?.strategy_id) {
      config.strategyId = rawConfig.strategy_id;
    }
    if (!config.startDate && rawConfig?.start_date) {
      config.startDate = rawConfig.start_date;
    }
    if (!config.endDate && rawConfig?.end_date) {
      config.endDate = rawConfig.end_date;
    }
    if (config.initialCapital === undefined && rawConfig?.initial_capital !== undefined) {
      config.initialCapital = rawConfig.initial_capital;
    }
    if (config.commissionPerTrade === undefined && rawConfig?.commission_per_trade !== undefined) {
      config.commissionPerTrade = rawConfig.commission_per_trade;
    }
    if (config.slippagePct === undefined && rawConfig?.slippage_pct !== undefined) {
      config.slippagePct = rawConfig.slippage_pct;
    }
    if (config.positionSizePct === undefined && rawConfig?.position_size_pct !== undefined) {
      config.positionSizePct = rawConfig.position_size_pct;
    }

    // Sensible defaults so the engine can actually run.
    config.startDate = config.startDate || '2023-01-01';
    config.endDate = config.endDate || '2024-12-31';
    config.initialCapital = config.initialCapital ?? 100000;
    config.commissionPerTrade = config.commissionPerTrade ?? 1;
    config.slippagePct = config.slippagePct ?? 0.001;
    config.positionSizePct = config.positionSizePct ?? 95;
    config.timeframe = config.timeframe || '1d';

    if (!config.strategyId) {
      return NextResponse.json(
        { detail: 'Missing required field: strategyId (or strategy_id)' },
        { status: 400 },
      );
    }

    const strategy = getStrategyById(config.strategyId);
    if (!strategy) {
      return NextResponse.json(
        { detail: `Unknown strategy: ${config.strategyId}` },
        { status: 400 },
      );
    }
    // Fill in the strategy's default params if none were supplied.
    if (!config.strategyParams || Object.keys(config.strategyParams).length === 0) {
      config.strategyParams = { ...strategy.defaultParams };
    }

    const lookback =
      typeof body.lookback === 'number' && body.lookback > 0 ? body.lookback : 50;

    const result = runAnomalyDetection(config, lookback);
    return NextResponse.json(result);
  } catch (error: any) {
    console.error('[anomaly/detect] error:', error);
    return NextResponse.json(
      { detail: error?.message ?? 'Internal error' },
      { status: 400 },
    );
  }
}
