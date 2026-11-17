/**
 * A/B Test API — calls the TypeScript ab-test lib directly.
 *
 * Accepts the body shape the ABTestPanel sends:
 *   {
 *     config_a: { strategy_id | strategyId, symbol, ... },
 *     config_b: { strategy_id | strategyId, symbol, ... },
 *     label_a?: string,
 *     label_b?: string,
 *   }
 *
 * Normalizes both configs (snake_case → camelCase) and runs `runAbTest`,
 * which executes two backtests and statistically compares their trade P&L.
 */
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextRequest, NextResponse } from 'next/server';
import { runAbTest } from '@/lib/anomaly';
import { extractBacktestConfig } from '@/lib/backtest/extract-config';
import { getStrategyById } from '@/lib/strategies/registry';
import type { BacktestConfig } from '@/lib/backtest/types';

/** Normalize a single variant config — accept snake_case OR camelCase, flat OR nested. */
function normalizeConfig(raw: any): BacktestConfig {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid variant config: expected an object');
  }
  const cfg = extractBacktestConfig({ config: raw });

  // snake_case → camelCase
  if (!cfg.strategyId && raw.strategy_id) cfg.strategyId = raw.strategy_id;
  if (!cfg.startDate && raw.start_date) cfg.startDate = raw.start_date;
  if (!cfg.endDate && raw.end_date) cfg.endDate = raw.end_date;
  if (cfg.initialCapital === undefined && raw.initial_capital !== undefined) {
    cfg.initialCapital = raw.initial_capital;
  }
  if (cfg.commissionPerTrade === undefined && raw.commission_per_trade !== undefined) {
    cfg.commissionPerTrade = raw.commission_per_trade;
  }
  if (cfg.slippagePct === undefined && raw.slippage_pct !== undefined) {
    cfg.slippagePct = raw.slippage_pct;
  }
  if (cfg.positionSizePct === undefined && raw.position_size_pct !== undefined) {
    cfg.positionSizePct = raw.position_size_pct;
  }

  // Sensible defaults
  cfg.startDate = cfg.startDate || '2023-01-01';
  cfg.endDate = cfg.endDate || '2024-12-31';
  cfg.initialCapital = cfg.initialCapital ?? 100000;
  cfg.commissionPerTrade = cfg.commissionPerTrade ?? 1;
  cfg.slippagePct = cfg.slippagePct ?? 0.001;
  cfg.positionSizePct = cfg.positionSizePct ?? 95;
  cfg.timeframe = cfg.timeframe || '1d';

  if (!cfg.strategyId) {
    throw new Error('Missing required field: strategyId (or strategy_id)');
  }

  const strategy = getStrategyById(cfg.strategyId);
  if (!strategy) {
    throw new Error(`Unknown strategy: ${cfg.strategyId}`);
  }
  if (!cfg.strategyParams || Object.keys(cfg.strategyParams).length === 0) {
    cfg.strategyParams = { ...strategy.defaultParams };
  }

  return cfg;
}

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

    const configA = normalizeConfig(body.config_a ?? body.configA ?? body.variant_a);
    const configB = normalizeConfig(body.config_b ?? body.configB ?? body.variant_b);

    const labelA: string = body.label_a ?? body.labelA ?? 'Variant A';
    const labelB: string = body.label_b ?? body.labelB ?? 'Variant B';

    const result = runAbTest(configA, configB, labelA, labelB);
    return NextResponse.json(result);
  } catch (error: any) {
    console.error('[ab-test] error:', error);
    return NextResponse.json(
      { detail: error?.message ?? 'Internal error' },
      { status: 400 },
    );
  }
}
