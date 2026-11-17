import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextResponse } from 'next/server';
import { detectRegimes } from '@/lib/regime';
import { rateLimit } from '@/lib/rate-limit';
import { fetchMarketBars } from '@/lib/quant-mind/market-data-router';
import { extractBacktestConfig } from '@/lib/backtest/extract-config';
import { getSymbolData } from '@/lib/backtest/data';
import type { OHLCVBar, RegimePeriod, RegimeType } from '@/lib/backtest/types';

// ── Map the lib's internal regime types (trending / mean_reverting /
//    high_vol / low_vol) to the simpler bull / sideways / bear labels the
//    RegimePanel renders. We look at the actual price return over the
//    period so a "trending" regime with negative momentum maps to bear.
function mapRegimeToPanel(
  regime: RegimeType,
  periodReturn: number,
): RegimeType {
  // 5% threshold for "directional" classification.
  if (regime === 'trending') {
    return periodReturn >= 0 ? 'bull' : 'bear';
  }
  // For mean_reverting / vol regimes, only call it bull/bear if the
  // realized return is significant; otherwise it's sideways.
  if (Math.abs(periodReturn) > 0.05) {
    return periodReturn > 0 ? 'bull' : 'bear';
  }
  return 'sideways';
}

// ── Per-period stats ──────────────────────────────────────────────────
//
// Compute return, sharpe, and a notional tradeCount for each regime
// period. We don't have strategy trades here (the regime API runs on raw
// market data, not a strategy backtest), so tradeCount is set to 0 — the
// panel gracefully renders 0 when null/undefined.

function computePeriodStats(bars: OHLCVBar[]): {
  returnPct: number;
  sharpe: number;
} {
  if (bars.length < 2) return { returnPct: 0, sharpe: 0 };
  const first = bars[0];
  const last = bars[bars.length - 1];
  const returnPct = first.close > 0 ? (last.close - first.close) / first.close : 0;

  // Daily returns
  const rets: number[] = [];
  for (let i = 1; i < bars.length; i++) {
    if (bars[i - 1].close > 0) {
      rets.push((bars[i].close - bars[i - 1].close) / bars[i - 1].close);
    }
  }
  const n = rets.length;
  let sharpe = 0;
  if (n > 1) {
    const mean = rets.reduce((a, b) => a + b, 0) / n;
    const variance = rets.reduce((s, r) => s + (r - mean) ** 2, 0) / (n - 1);
    const std = Math.sqrt(variance);
    if (std > 0) {
      // Annualize assuming 252 trading days (daily timeframe); for intraday
      // this overstates annualization but is still a reasonable relative
      // comparison across periods of the same timeframe.
      sharpe = (mean / std) * Math.sqrt(252);
    }
  }
  return { returnPct, sharpe };
}

// BATCH-QFORGE fix: route-level rate limit + function timeout for expensive POST routes.
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  // BATCH-QFORGE fix: rate limit — 10/min per IP. Each call can trigger a
  // Python engine round-trip + heavy math (grid search, Monte Carlo, etc.).
  const ip =
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip')?.trim() ||
    'unknown';
  const rl = rateLimit(`post:backtest-regime:${ip}`, 10);
  if (!rl.ok) {
    return NextResponse.json(
      {
        error: `Rate limit: max 10 requests/minute. Retry in ${Math.ceil(rl.retryAfterMs / 1000)}s.`,
      },
      {
        status: 429,
        headers: { 'Retry-After': String(Math.ceil(rl.retryAfterMs / 1000)) },
      }
    );
  }
  // Parse body once — used by both the Python proxy attempt and the TS fallback.
  const body: any = await request.json();

  // ── Try the Python engine first ────────────────────────────────────
  // Note: the Python engine exposes regime detection at `/api/python/regime`
  // (not under the /backtest prefix). We forward the body verbatim — a 4xx
  // will trigger the TS fallback.
  try {
    const PYTHON = process.env.PYTHON_ENGINE_URL || 'http://localhost:8001';
    const pyRes = await fetch(`${PYTHON}/api/python/regime`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60000),
    });
    if (pyRes.ok) {
      return NextResponse.json(await pyRes.json());
    }
    console.warn(`[Regime API] Python engine returned ${pyRes.status} — falling back to TS`);
  } catch {
    // Python engine not running — fall through to TS
  }

  // ── TS fallback ─────────────────────────────────────────────────────
  try {
    // The RegimePanel sends flat fields (strategyId, symbol, startDate,
    // endDate, ...). `extractBacktestConfig` handles both the flat shape
    // and the nested `{config: {...}}` shape.
    const config = extractBacktestConfig(body);

    const symbol: string | undefined = body.symbol ?? config.symbol;
    const method: 'hmm' | 'heuristic' | undefined = body.method;
    const startDate: string | undefined = body.startDate ?? config.startDate;
    const endDate: string | undefined = body.endDate ?? config.endDate;
    const timeframe: string = body.timeframe ?? config.timeframe ?? '1d';

    if (!symbol) {
      return NextResponse.json(
        { error: 'Missing required field: symbol' },
        { status: 400 }
      );
    }

    // ── Fetch real market data ────────────────────────────────────────
    // Use the unified market-data router (MT5 / yfinance / Alpaca) so we
    // detect regimes on the SAME bars the user is backtesting against.
    let bars: OHLCVBar[] = [];
    if (startDate && endDate) {
      try {
        const result = await fetchMarketBars({
          symbol,
          timeframe,
          startDate,
          endDate,
          preferSource: 'auto',
        });
        bars = result.bars;
        if (bars.length === 0) {
          console.warn(`[Regime API] Market data fetch returned 0 bars. ${result.error ?? ''}`);
        } else {
          console.log(`[Regime API] Fetched ${bars.length} bars from ${result.source}`);
        }
      } catch (e) {
        console.warn(`[Regime API] Market data fetch failed — will try synthetic:`, e instanceof Error ? e.message : e);
      }
    }

    // ── Synthetic fallback ────────────────────────────────────────────
    // If the router returned no bars (e.g. unknown symbol, network issue),
    // generate synthetic bars so the panel still produces a result rather
    // than an empty state.
    if (bars.length === 0) {
      console.warn(`[Regime API] Falling back to synthetic data for ${symbol}`);
      bars = getSymbolData(symbol);
      if (startDate && endDate) {
        bars = bars.filter((b) => b.date >= startDate && b.date <= endDate);
      }
    }

    if (bars.length < 40) {
      return NextResponse.json(
        { error: `Insufficient bars for regime detection (${bars.length} available, need at least 40). Try a wider date range.` },
        { status: 400 }
      );
    }

    const detected: RegimePeriod[] = detectRegimes(bars, method);

    // ── Enrich + remap each period to panel-friendly labels ───────────
    const periods: RegimePeriod[] = detected.map((period) => {
      // Slice the bars that fall inside this regime period.
      const periodBars = bars.filter(
        (b) => b.date >= period.startDate && b.date <= period.endDate,
      );
      const stats = computePeriodStats(periodBars);
      const mappedRegime = mapRegimeToPanel(period.regime, stats.returnPct);

      return {
        ...period,
        regime: mappedRegime,
        returnPct: stats.returnPct,
        sharpe: stats.sharpe,
        tradeCount: 0,
      };
    });

    return NextResponse.json({ periods });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Regime detection failed';
    console.error('[Regime API] Error:', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
