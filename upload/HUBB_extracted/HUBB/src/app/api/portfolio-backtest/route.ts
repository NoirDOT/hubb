/**
 * Portfolio Backtest API — Multi-asset portfolio backtesting (TS-only).
 *
 * Accepts the shape the PortfolioPanel sends:
 *   {
 *     symbols: [{ symbol: string, weight: number }, ...],  // weights are 0-100
 *     startDate, endDate, initialCapital,
 *     commissionPerTrade, slippagePct,
 *     strategyId?: string,                                 // default 'rsi-mean-reversion'
 *     strategyParams?: Record<string, number>,
 *     timeframe?: string,
 *   }
 *
 * Returns the shape the PortfolioPanel renders:
 *   {
 *     equityCurve: [{ date: string, portfolio: number, [symbol]: number }, ...],
 *     metrics: { totalReturn, sharpeRatio, maxDrawdown, annualizedReturn },
 *     perAssetResults: [{ symbol, weight, totalReturn, sharpeRatio, maxDrawdown, totalTrades, winRate }, ...],
 *     correlationMatrix: number[][],
 *     symbols: string[],
 *     weights: number[],
 *   }
 */
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextRequest, NextResponse } from 'next/server';
import { runBacktest } from '@/lib/backtest/engine';
import { getStrategyById } from '@/lib/strategies/registry';
import type { EquityPoint } from '@/lib/backtest/types';

interface PortfolioSymbolEntry {
  symbol: string;
  weight?: number;
}

function extractSymbolEntry(raw: unknown): PortfolioSymbolEntry {
  if (typeof raw === 'string' && raw.trim()) return { symbol: raw.trim() };
  if (raw && typeof raw === 'object') {
    const o = raw as Record<string, unknown>;
    const sym =
      typeof o.symbol === 'string' && o.symbol.trim()
        ? o.symbol.trim()
        : typeof o.ticker === 'string' && o.ticker.trim()
          ? o.ticker.trim()
          : typeof o.name === 'string' && o.name.trim()
            ? o.name.trim()
            : '';
    if (!sym)
      throw new Error(`Invalid portfolio entry: ${JSON.stringify(raw).slice(0, 200)}`);
    return { symbol: sym, weight: typeof o.weight === 'number' ? o.weight : undefined };
  }
  throw new Error(`Invalid portfolio entry: ${JSON.stringify(raw).slice(0, 200)}`);
}

/** Pearson correlation between two equal-length numeric series. */
function pearson(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  if (n < 2) return 0;
  const ma = a.slice(0, n).reduce((s, v) => s + v, 0) / n;
  const mb = b.slice(0, n).reduce((s, v) => s + v, 0) / n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    const xa = a[i] - ma;
    const xb = b[i] - mb;
    num += xa * xb;
    da += xa * xa;
    db += xb * xb;
  }
  const den = Math.sqrt(da * db);
  return den === 0 ? 0 : num / den;
}

/** Compute a simple Sharpe ratio from per-bar returns. */
function sharpeFromReturns(returns: number[], barsPerYear = 252): number {
  if (returns.length < 2) return 0;
  const m = returns.reduce((s, v) => s + v, 0) / returns.length;
  let ss = 0;
  for (const r of returns) ss += (r - m) * (r - m);
  const sd = Math.sqrt(ss / (returns.length - 1));
  if (sd === 0) return 0;
  return (m / sd) * Math.sqrt(barsPerYear);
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

    // ─── normalize symbol entries ───
    const rawList = Array.isArray(body.symbols) ? body.symbols : [];
    let entries: PortfolioSymbolEntry[];
    try {
      entries = rawList.map(extractSymbolEntry);
    } catch (e: unknown) {
      return NextResponse.json(
        { error: (e instanceof Error ? e.message : String(e)) || 'invalid symbols' },
        { status: 400 },
      );
    }
    if (entries.length === 0) {
      return NextResponse.json({ error: 'symbols array is empty' }, { status: 400 });
    }

    // ─── normalize weights to fractions (0-1) that sum to 1 ───
    // Panel sends weights as percentages (0-100); convert to fractions.
    const rawTotal = entries.reduce(
      (sum, e) => sum + (e.weight ?? 0),
      0,
    );
    const finalEntries = entries.map((e) => ({
      symbol: e.symbol,
      weight:
        rawTotal > 0
          ? (e.weight ?? 0) / rawTotal
          : 1 / entries.length,
    }));

    // ─── resolve strategy + dates ───
    const strategyId: string = body.strategyId || 'rsi-mean-reversion';
    const strategy = getStrategyById(strategyId);
    if (!strategy) {
      return NextResponse.json(
        { error: `Unknown strategy: ${strategyId}` },
        { status: 400 },
      );
    }

    const startDate: string = body.startDate || '2023-01-01';
    const endDate: string = body.endDate || '2024-12-31';
    const initialCapital: number = Number(body.initialCapital) || 100000;
    const commissionPerTrade: number = Number(body.commissionPerTrade) || 1.0;
    const slippagePct: number = Number(body.slippagePct) || 0.001;
    const timeframe: string = body.timeframe || '1d';
    const params: Record<string, number> = body.strategyParams || {};
    const btParams = { ...strategy.defaultParams, ...params };

    // ─── per-asset backtests ───
    const perAssetResults: Array<{
      symbol: string;
      weight: number;
      totalReturn: number;
      sharpeRatio: number;
      maxDrawdown: number;
      totalTrades: number;
      winRate: number;
      equityCurve: EquityPoint[];
    }> = [];
    const perAssetErrors: Array<{ symbol: string; error: string }> = [];

    for (const e of finalEntries) {
      try {
        const allocatedCapital = Math.max(1000, initialCapital * e.weight);
        const result = runBacktest({
          strategyId,
          symbol: e.symbol,
          startDate,
          endDate,
          initialCapital: allocatedCapital,
          commissionPerTrade,
          slippagePct,
          positionSizePct: 95,
          strategyParams: btParams,
          timeframe,
        });
        perAssetResults.push({
          symbol: e.symbol,
          weight: e.weight,
          totalReturn: result.metrics.totalReturn,
          sharpeRatio: result.metrics.sharpeRatio,
          maxDrawdown: result.metrics.maxDrawdown,
          totalTrades: result.metrics.totalTrades,
          winRate: result.metrics.winRate,
          equityCurve: result.equityCurve,
        });
      } catch (err: any) {
        perAssetErrors.push({
          symbol: e.symbol,
          error: err?.message || 'backtest failed',
        });
      }
    }

    if (perAssetResults.length === 0) {
      const firstErr = perAssetErrors[0]?.error || 'All per-asset backtests failed';
      return NextResponse.json(
        {
          error: `Portfolio backtest failed: ${firstErr}`,
          perAssetErrors,
        },
        { status: 500 },
      );
    }

    // ─── build a unified equity curve on a common date axis ───
    // Each per-asset equity curve uses its own date series (same range, but
    // a symbol may have a slightly different trading calendar). We align on
    // the union of dates and forward-fill missing values per symbol.
    const allDates = new Set<string>();
    for (const r of perAssetResults) {
      for (const pt of r.equityCurve) allDates.add(pt.date);
    }
    const sortedDates = Array.from(allDates).sort();

    // Per-symbol last-seen equity (forward fill).
    const lastEquity: Record<string, number> = {};
    for (const r of perAssetResults) lastEquity[r.symbol] = initialCapital * r.weight;

    const equityCurve = sortedDates.map((date) => {
      const row: { date: string; portfolio: number; [key: string]: number | string } = {
        date,
        portfolio: 0,
      };
      let portfolio = 0;
      for (const r of perAssetResults) {
        const pt = r.equityCurve.find((p) => p.date === date);
        if (pt) lastEquity[r.symbol] = pt.equity;
        const eq = lastEquity[r.symbol] ?? 0;
        row[r.symbol] = Math.round(eq * 100) / 100;
        portfolio += eq;
      }
      row.portfolio = Math.round(portfolio * 100) / 100;
      return row;
    });

    // ─── portfolio-level metrics ───
    const portfolioEquitySeries = equityCurve.map((r) => Number(r.portfolio));
    const portfolioReturns: number[] = [];
    for (let i = 1; i < portfolioEquitySeries.length; i++) {
      const prev = portfolioEquitySeries[i - 1];
      if (prev > 0) portfolioReturns.push((portfolioEquitySeries[i] - prev) / prev);
    }
    const totalReturn =
      portfolioEquitySeries.length > 0
        ? (portfolioEquitySeries[portfolioEquitySeries.length - 1] - initialCapital) /
          initialCapital
        : 0;

    // Annualized return (years between first and last date).
    let years = 1;
    if (sortedDates.length >= 2) {
      const ms =
        new Date(sortedDates[sortedDates.length - 1]).getTime() -
        new Date(sortedDates[0]).getTime();
      years = Math.max(ms / (1000 * 60 * 60 * 24 * 365), 0.01);
    }
    const annualizedReturn = Math.pow(1 + totalReturn, 1 / years) - 1;

    // Max drawdown of the portfolio equity series.
    let peak = -Infinity;
    let maxDrawdown = 0;
    for (const v of portfolioEquitySeries) {
      peak = Math.max(peak, v);
      const dd = peak > 0 ? (peak - v) / peak : 0;
      if (dd > maxDrawdown) maxDrawdown = dd;
    }

    const sharpeRatio = sharpeFromReturns(portfolioReturns);

    // ─── correlation matrix (per-asset return series) ───
    const returnSeries: Record<string, number[]> = {};
    for (const r of perAssetResults) {
      const eq = r.equityCurve.map((p) => p.equity);
      const rets: number[] = [];
      for (let i = 1; i < eq.length; i++) {
        if (eq[i - 1] > 0) rets.push((eq[i] - eq[i - 1]) / eq[i - 1]);
      }
      returnSeries[r.symbol] = rets;
    }
    const symbols = perAssetResults.map((r) => r.symbol);
    const correlationMatrix: number[][] = symbols.map((s1) =>
      symbols.map((s2) => {
        if (s1 === s2) return 1;
        return Math.round(pearson(returnSeries[s1] || [], returnSeries[s2] || []) * 100) / 100;
      }),
    );

    return NextResponse.json({
      equityCurve,
      metrics: {
        totalReturn,
        sharpeRatio: Math.round(sharpeRatio * 100) / 100,
        maxDrawdown,
        annualizedReturn,
      },
      perAssetResults: perAssetResults.map((r) => ({
        symbol: r.symbol,
        weight: r.weight,
        totalReturn: r.totalReturn,
        sharpeRatio: r.sharpeRatio,
        maxDrawdown: r.maxDrawdown,
        totalTrades: r.totalTrades,
        winRate: r.winRate,
      })),
      correlationMatrix,
      symbols,
      weights: finalEntries.map((e) => e.weight),
      ...(perAssetErrors.length > 0 ? { perAssetErrors } : {}),
    });
  } catch (error: any) {
    return NextResponse.json(
      { error: error?.message || 'Portfolio backtest failed' },
      { status: 500 },
    );
  }
}
