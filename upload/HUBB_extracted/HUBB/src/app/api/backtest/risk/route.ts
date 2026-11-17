import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextResponse } from 'next/server';
import { checkPreTradeRisk } from '@/lib/risk';
import { rateLimit } from '@/lib/rate-limit';
import type { RiskRule, RiskCheckResult } from '@/lib/backtest/types';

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
  const rl = rateLimit(`post:backtest-risk:${ip}`, 10);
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
  // Note: the Python engine exposes risk checks at `/api/python/risk/check`
  // (not under the /backtest prefix). The Python endpoint expects a payload
  // like `{rules, position_size, capital, current_drawdown, open_positions,
  // daily_pnl, portfolio_correlation?, custom_rules?}` while the TS route
  // takes `{direction, quantity, price, portfolioValue, existingPositions,
  // rules}`. We forward the body verbatim — a 4xx from the Python side will
  // trigger the TS fallback.
  try {
    const PYTHON = process.env.PYTHON_ENGINE_URL || 'http://localhost:8001';
    const pyRes = await fetch(`${PYTHON}/api/python/risk/check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60000),
    });
    if (pyRes.ok) {
      return NextResponse.json(await pyRes.json());
    }
    console.warn(`[Risk API] Python engine returned ${pyRes.status} — falling back to TS`);
  } catch {
    // Python engine not running — fall through to TS
  }

  // ── TS fallback ─────────────────────────────────────────────────────
  try {
    // Accept either an explicit pre-trade payload
    //   { direction, quantity, price, portfolioValue, rules, existingPositions? }
    // or a backtestResult the panel wants to sanity-check:
    //   { backtestResult, rules }
    // In the second case we use the most recent trade as the proposed trade.
    let direction: 'long' | 'short' | undefined = body.direction;
    let quantity: number | undefined = body.quantity;
    let price: number | undefined = body.price;
    let portfolio: number | undefined = body.portfolioValue ?? body.portfolio;
    let existingPositions: any[] = body.existingPositions ?? [];

    if (body.backtestResult && (!direction || quantity === undefined || price === undefined)) {
      const br = body.backtestResult;
      portfolio = portfolio ?? br.initialCapital;
      if (br.trades && br.trades.length > 0) {
        const last = br.trades[br.trades.length - 1];
        direction = direction ?? last.direction;
        quantity = quantity ?? last.quantity;
        price = price ?? last.entryPrice;
      } else if (br.equityCurve && br.equityCurve.length > 0) {
        const lastEquity = br.equityCurve[br.equityCurve.length - 1]?.equity ?? portfolio;
        direction = direction ?? 'long';
        price = price ?? 100;
        quantity = quantity ?? (lastEquity * 0.10) / price;
      }
    }

    const rules: RiskRule | RiskRule[] = body.rules;

    if (!direction || quantity === undefined || price === undefined || portfolio === undefined || !rules) {
      return NextResponse.json(
        {
          error:
            'Missing required fields: direction, quantity, price, portfolioValue, rules ' +
            '(or send backtestResult + rules to derive them).',
        },
        { status: 400 }
      );
    }

    const rulesArray: RiskRule[] = Array.isArray(rules) ? rules : [rules];

    const result: RiskCheckResult = checkPreTradeRisk({
      direction,
      quantity,
      price,
      portfolio,
      existingPositions,
      rules: rulesArray,
    });
    return NextResponse.json(result);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Risk check failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
