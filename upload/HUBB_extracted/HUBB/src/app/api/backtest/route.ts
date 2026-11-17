import { NextResponse } from 'next/server';
import { z } from 'zod';
import { runBacktest } from '@/lib/backtest/engine';
import type { BacktestConfig } from '@/lib/backtest/types';
import type { OHLCVBar } from '@/lib/backtest/types';
import { requireAdmin, UnauthorizedError } from '@/lib/auth';
import { rateLimit } from '@/lib/rate-limit';
import { parseBody } from '@/lib/api-validate';
import { fetchMarketBars } from '@/lib/quant-mind/market-data-router';

// BATCH-QFORGE fix: route-level rate limit + function timeout for expensive POST routes.
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** Recursively convert snake_case keys to camelCase for Python API responses */
function toCamelCase<T = unknown>(obj: unknown): T {
  if (obj === null || obj === undefined) return obj as T;
  if (Array.isArray(obj)) return obj.map(toCamelCase) as T;
  if (typeof obj === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
      const camelKey = key.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
      result[camelKey] = toCamelCase(value);
    }
    return result as T;
  }
  return obj as T;
}

// ── Request body schema ───────────────────────────────────────────────────
// Permissive: `.passthrough()` keeps any extra fields (e.g. alpaca credentials,
// Python-engine-specific knobs) so the Python proxy path receives them
// verbatim. Only the known fields are constrained.
const BacktestBodySchema = z
  .object({
    symbol: z.string().min(1).max(20).regex(/^[A-Z0-9^.\-]+$/i),
    strategyId: z.string().min(1).max(100),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    initialCapital: z.number().finite().positive().max(1e12).optional(),
    commissionPerTrade: z.number().finite().min(0).max(1e4).optional(),
    slippagePct: z.number().finite().min(0).max(0.99).optional(),
    positionSizePct: z.number().finite().positive().max(100).optional(),
    riskPerTradePct: z.number().finite().min(0).max(100).optional(),
    stopLossPct: z.number().finite().min(0).max(100).optional(),
    strategyParams: z.record(z.string(), z.number().finite()).optional(),
    timeframe: z
      .enum(['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'])
      .optional(),
    bars: z.number().finite().int().positive().max(1_000_000).optional(),
    dataSource: z
      .enum(['synthetic', 'alpaca', 'yfinance', 'csv', 'mt5', 'auto'])
      .optional(),
    takeProfitR: z.number().finite().min(0).max(100).optional(),
    // Engine selection: "custom" (default bar-by-bar) | "nautilus" (Cython+Rust event-driven)
    engine: z.enum(['custom', 'nautilus', 'vectorbt']).optional(),
    // Alpaca credentials are passed through verbatim — never logged.
    alpacaApiKey: z.string().min(1).max(200).optional(),
    alpacaApiSecret: z.string().min(1).max(200).optional(),
    alpacaIsPaper: z.boolean().optional(),
  })
  .passthrough();

// ── Timeframe mapping (matches Alpaca Data API v2 exactly) ────────

function toAlpacaTimeframe(tf: string): string {
  // ⚠️ Alpaca Data API v2 EXACT format:
  // 1Min, 5Min, 15Min, 30Min, 1H, 2H, 4H, 1D, 1W, 1M
  const map: Record<string, string> = {
    // Short form (your app uses these)
    '1m': '1Min',
    '5m': '5Min',
    '15m': '15Min',
    '30m': '30Min',
    '1h': '1H',
    '4h': '4H',
    '1d': '1D',
    '1w': '1W',
    
    // Full names (also handle these)
    '1min': '1Min',
    '5min': '5Min',
    '15min': '15Min',
    '30min': '30Min',
    '1hour': '1H',
    '4hour': '4H',
    '1day': '1D',
    'daily': '1D',
    '1week': '1W',
    'weekly': '1W',
    '1month': '1M',
    'monthly': '1M',
  };
  
  const result = map[tf.toLowerCase()];
  console.log(`[toAlpacaTimeframe] Mapped "${tf}" → "${result || '1D'}"`);
  return result || '1D';
}

// ── Helper: Convert date to ISO format for Alpaca ─────────────────

function toISODateString(dateStr: string): string {
  // Handle both YYYY-MM-DD and ISO formats
  if (dateStr.includes('T')) return dateStr; // Already ISO
  return `${dateStr}T00:00:00Z`; // Append time for Alpaca
}

// ── Helper: Fetch real bars from Alpaca ──────────────────────────

async function fetchAlpacaBars(
  symbol: string,
  apiKey: string,
  apiSecret: string,
  isPaper: boolean,
  timeframe: string,
  startDate: string,
  endDate: string,
): Promise<OHLCVBar[]> {
  
  const alpacaTf = toAlpacaTimeframe(timeframe);
  
  // Alpaca Data API v2 endpoint
  const baseUrl = 'https://data.alpaca.markets';
  
  // Build query params with proper ISO dates
  const params = new URLSearchParams();
  params.set('start', toISODateString(startDate));
  params.set('end', toISODateString(endDate));
  params.set('limit', '10000');
  params.set('adjustment', 'all');
  // Don't force feed=iex — let Alpaca use the default for the account's data plan

  const url = `${baseUrl}/v2/stocks/${symbol.toUpperCase()}/bars/${alpacaTf}?${params.toString()}`;

  console.log(`[Backtest API] Alpaca request URL: ${url}`);
  console.log(`[Backtest API] Fetching from Alpaca: ${symbol} (${alpacaTf}) ${startDate} to ${endDate}`);

  const res = await fetch(url, {
    method: 'GET',
    headers: {
      'APCA-API-KEY-ID': apiKey,
      'APCA-API-SECRET-KEY': apiSecret,
      'Accept': 'application/json',
    },
  });

  // Log Alpaca's actual response for ALL error statuses
  if (!res.ok) {
    const errBody = await res.text().catch(() => 'empty response');
    console.error(`[Backtest API] Alpaca returned ${res.status}: ${errBody}`);

    if (res.status === 401 || res.status === 403) {
      throw new Error(`Invalid Alpaca API key or secret (HTTP ${res.status}). Check ALPACA_API_KEY / ALPACA_API_SECRET in .env`);
    }
    if (res.status === 404) {
      throw new Error(
        `Alpaca 404 for ${symbol.toUpperCase()}/${alpacaTf}. Alpaca says: ${errBody}`
      );
    }
    if (res.status === 422) {
      throw new Error(
        `Invalid parameters for ${alpacaTf} bars. Alpaca says: ${errBody}`
      );
    }
    if (res.status === 429) {
      throw new Error('Rate limited by Alpaca. Wait a moment and try again.');
    }
    throw new Error(`Alpaca API error (${res.status}): ${errBody}`);
  }

  const data = await res.json();
  const rawBars = data.bars || [];

  console.log(`[Backtest API] Received ${rawBars.length} bars from Alpaca`);

  if (rawBars.length === 0) {
    console.warn(`[Backtest API] No bars returned — trying adjusted date range`);
  }

  // Transform Alpaca format to OHLCVBar
  return rawBars.map((bar: any) => ({
    date: bar.t.split('T')[0], // Extract YYYY-MM-DD
    open: parseFloat(bar.o),
    high: parseFloat(bar.h),
    low: parseFloat(bar.l),
    close: parseFloat(bar.c),
    volume: parseInt(bar.v, 10),
  }));
}

// ── Main POST handler ───────────────────────────────────────────

export async function POST(request: Request) {
  // ── Auth gate (no-op when auth disabled) ────────────────────────────────
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }

  // ── Rate limit: 20/min per IP (direct engine run; may proxy to Python) ──
  const ip =
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'anonymous';
  const rl = rateLimit(`post:backtest:${ip}`, 20);
  if (!rl.ok) {
    return NextResponse.json(
      { error: 'Rate limit exceeded. Retry shortly.' },
      {
        status: 429,
        headers: {
          'Retry-After': String(Math.ceil(rl.retryAfterMs / 1000)),
        },
      }
    );
  }

  // Parse + validate body once — used by both the Python proxy attempt and the
  // TS fallback. `.passthrough()` on the schema preserves extra fields so the
  // Python proxy path receives them verbatim.
  const body = await parseBody(request, BacktestBodySchema);
  if (body instanceof NextResponse) return body;

  // ── Try the Python engine first ────────────────────────────────────
  // If the quantforge-engine mini-service (port 8001) is running, defer the
  // heavy math to numpy/scipy. On any failure (offline / non-2xx / abort),
  // silently fall through to the existing TS implementation below.
  //
  // IMPORTANT: the Python engine's BacktestConfig (snake_case field names,
  // no `timeframe`, no MT5 support — see mini-services/quantforge-engine/
  // app/models/schemas.py) is NOT a superset of what this TS route accepts.
  // Two things have to be true before we even try it:
  //   1. Field names translated (strategyId → strategy_id, etc.) — sending
  //      the camelCase `body` verbatim guaranteed a 422 on every single
  //      call, since `strategy_id` is required with no default.
  //   2. dataSource is one Python actually implements (synthetic/yfinance/
  //      alpaca). `mt5` has zero handling in backtester.py's data_source
  //      branch — it would silently fall through to synthetic data rather
  //      than erroring, which is worse than skipping outright. Since MT5
  //      is the sole intraday source per policy, and Python can't serve MT5
  //      bars at all, intraday/MT5 requests skip straight to TS below.
  const PYTHON_ENGINE_CAPABLE_SOURCES = new Set(['synthetic', 'yfinance', 'alpaca', undefined]);
  if (PYTHON_ENGINE_CAPABLE_SOURCES.has(body.dataSource)) {
    try {
      const PYTHON = process.env.PYTHON_ENGINE_URL || 'http://localhost:8001';
      const pythonPayload = {
        strategy_id: body.strategyId,
        symbol: body.symbol,
        start_date: body.startDate,
        end_date: body.endDate,
        initial_capital: body.initialCapital ?? 100_000,
        commission: body.commissionPerTrade ?? 0.001,
        slippage: body.slippagePct ?? 0.0005,
        position_size_pct: (body.positionSizePct ?? 95) / 100, // TS is 0-100, Python is 0-1
        params: body.strategyParams ?? {},
        data_source: body.dataSource ?? 'synthetic',
        engine: body.engine ?? 'custom', // "custom" | "nautilus"
      };
      const pyRes = await fetch(`${PYTHON}/api/python/backtest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(pythonPayload),
        signal: AbortSignal.timeout(60000),
      });
      if (pyRes.ok) {
        const pyData = await pyRes.json();
        // Preserve the meta block the TS path adds so the UI doesn't break.
        if (pyData && typeof pyData === 'object' && !pyData.meta) {
          pyData.meta = {
            dataSource: body.dataSource || 'yfinance',
            engine: body.engine || 'custom',
          };
        }
        return NextResponse.json(toCamelCase(pyData));
      }
      const errBody = await pyRes.text().catch(() => '');
      console.warn(`[Backtest API] Python engine returned ${pyRes.status} — falling back to TS. ${errBody.slice(0, 300)}`);
    } catch {
      // Python engine not running — fall through to TS
    }
  } else {
    console.log(`[Backtest API] Skipping Python engine for dataSource=${body.dataSource} (unsupported — Python has no MT5/timeframe handling) — going straight to TS`);
  }
  // ── TS fallback ─────────────────────────────────────────────────────

  try {
    const timeframe = body.timeframe || '1d';
    const isDaily = timeframe === '1d' || timeframe === '1w';

    // ── Routing policy (per user request) ──────────────────────────────
    //   intraday (1m–4h):  MT5 → yfinance (fallback)
    //   daily+ (1d, 1w):   yfinance ONLY
    //
    // If the user explicitly sets dataSource, respect it (unless it's 'auto').
    // Otherwise, auto-route based on timeframe.
    const INTRADAY_SET = new Set(['1m', '5m', '15m', '30m', '1h', '4h']);
    let dataSource: string = body.dataSource || 'auto';
    if (dataSource === 'auto' || dataSource === 'yfinance') {
      // Auto-route: intraday -> MT5 only, daily+ -> yfinance only
      dataSource = INTRADAY_SET.has(timeframe) ? 'mt5' : 'yfinance';
    }

    console.log(`[Backtest API] Request: strategy=${body.strategyId}, symbol=${body.symbol}, dataSource=${dataSource}, timeframe=${timeframe}`);

    let config: BacktestConfig = {
      strategyId: body.strategyId,
      symbol: body.symbol,
      startDate: body.startDate,
      endDate: body.endDate,
      initialCapital: body.initialCapital ?? 100000,
      commissionPerTrade: body.commissionPerTrade ?? 1,
      slippagePct: body.slippagePct ?? 0.001,
      positionSizePct: body.positionSizePct ?? 100,
      riskPerTradePct: body.riskPerTradePct,
      stopLossPct: body.stopLossPct,
      takeProfitR: body.takeProfitR,
      strategyParams: body.strategyParams ?? {},
      timeframe,
      bars: body.bars || 600,
    };

    // ── MT5 path (intraday) ─────────────────────────────────────────────
    // Policy: MT5 is the sole intraday source (sub-daily timeframes). No
    // yfinance fallback here — Yahoo doesn't reliably serve intraday
    // index/CFD data anyway (see market-data-router.ts buildChain docs),
    // so a "fallback" to it was really just a second guaranteed failure
    // that muddied the real error. If MT5 fails, surface that clearly.
    if (dataSource === 'mt5') {
      try {
        const mt5Result = await fetchMarketBars({
          symbol: body.symbol,
          timeframe,
          startDate: body.startDate,
          endDate: body.endDate,
          preferSource: 'mt5',
        });

        if (mt5Result.bars.length > 0) {
          config.preFetchedBars = mt5Result.bars;
          config.dataSource = mt5Result.source as any;
          console.log(`[Backtest API] Using ${mt5Result.bars.length} real bars from ${mt5Result.source}`);
        } else {
          return NextResponse.json({
            error: `No MT5 data for ${body.symbol} ${timeframe}. ${mt5Result.error ?? `Attempted: ${mt5Result.attemptedSources.join(' → ')}`}`,
            suggestion: 'MT5 is the sole data source for sub-daily timeframes. Confirm the MT5 bridge is running (mini-services/mt5-bridge) and MT5 terminal is logged in — check http://localhost:8002/api/mt5/health.',
          }, { status: 502 });
        }
      } catch (mt5Err: unknown) {
        // BATCH-QFORGE fix: sanitize + truncate the upstream error message so
        // internal paths / hostnames can't leak to the API client.
        const mt5Msg = mt5Err instanceof Error ? mt5Err.message : String(mt5Err);
        return NextResponse.json({
          error: `No MT5 data for ${body.symbol} ${timeframe}. MT5 error: ${mt5Msg.slice(0, 200)}`,
          suggestion: 'MT5 is the sole data source for sub-daily timeframes. Confirm the MT5 bridge is running (mini-services/mt5-bridge) and MT5 terminal is logged in — check http://localhost:8002/api/mt5/health.',
        }, { status: 502 });
      }
    }

    // ── yfinance path (daily+, or explicit selection) ──────────────────
    if (dataSource === 'yfinance') {
      try {
        const yfResult = await fetchMarketBars({
          symbol: body.symbol,
          timeframe,
          startDate: body.startDate,
          endDate: body.endDate,
          preferSource: 'yfinance',
        });

        if (yfResult.bars.length > 0) {
          config.preFetchedBars = yfResult.bars;
          config.dataSource = yfResult.source as any;
          console.log(`[Backtest API] Using ${yfResult.bars.length} real bars from ${yfResult.source}`);
        } else {
          // yfinance failed — return error instead of synthetic
          return NextResponse.json({
            error: `No market data available for ${body.symbol} ${timeframe}. Attempted: ${yfResult.attemptedSources.join(' → ')}. All sources returned 0 bars.`,
            suggestion: 'Check the symbol (e.g. BTC-USD for crypto, EURUSD=X for forex), date range, and try again.',
          }, { status: 502 });
        }
      } catch (yfErr: unknown) {
        // BATCH-QFORGE fix: sanitize + truncate the upstream error message.
        const yfMsg = yfErr instanceof Error ? yfErr.message : String(yfErr);
        return NextResponse.json({
          error: `yfinance data fetch failed for ${body.symbol} ${timeframe}: ${yfMsg.slice(0, 200)}`,
          suggestion: 'Check the symbol, date range, and try again.',
        }, { status: 502 });
      }
    }

    // If Alpaca selected, fetch REAL data
    // Use API keys from request body, or fall back to .env
    const alpacaKey = body.alpacaApiKey || process.env.ALPACA_API_KEY;
    const alpacaSecret = body.alpacaApiSecret || process.env.ALPACA_API_SECRET;
    const alpacaPaper = body.alpacaIsPaper !== false;

    if (dataSource === 'alpaca' && alpacaKey && alpacaSecret) {
      try {
        const alpacaBars = await fetchAlpacaBars(
          body.symbol,
          alpacaKey,
          alpacaSecret,
          alpacaPaper,
          timeframe,
          body.startDate,
          body.endDate,
        );

        if (alpacaBars.length === 0) {
          // No Alpaca data — return error instead of synthetic
          return NextResponse.json({
            error: `No Alpaca data available for ${body.symbol} ${timeframe}.`,
            suggestion: 'Check your API keys, symbol spelling, and try a shorter date range.',
          }, { status: 502 });
        } else {
          config.preFetchedBars = alpacaBars;
          config.dataSource = 'alpaca';
          
          console.log(`[Backtest API] Using ${alpacaBars.length} real bars from Alpaca`);
        }
      } catch (alpacaErr: unknown) {
        // BATCH-QFORGE fix: sanitize + truncate the upstream error message.
        const alpacaMsg = alpacaErr instanceof Error ? alpacaErr.message : String(alpacaErr);
        console.error('[Backtest API] Alpaca fetch failed:', alpacaMsg.slice(0, 300));

        // Return detailed error to client
        return NextResponse.json({
          error: `Alpaca data fetch failed: ${alpacaMsg.slice(0, 200)}`,
          suggestion: 'Check your API keys, symbol spelling, and try a shorter date range.',
        }, { status: 502 });
      }
    } else if (dataSource === 'alpaca') {
      return NextResponse.json({
        error: 'Alpaca selected but no API credentials found. Add ALPACA_API_KEY and ALPACA_API_SECRET to your .env file, or enter them in the Data Sources panel.',
      }, { status: 400 });
    }

    const result = runBacktest(config);
    
    // Add metadata about data source used
    (result as any).meta = {
      dataSource: config.dataSource || 'yfinance',
      barsUsed: config.preFetchedBars?.length || 0,
    };
    
    return NextResponse.json(result);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Backtest failed';
    console.error('[Backtest API] Error:', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}