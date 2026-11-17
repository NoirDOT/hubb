import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextResponse } from 'next/server';
import { checkAlertConditions } from '@/lib/alerts';
import { rateLimit } from '@/lib/rate-limit';
import type { AlertConfig, BacktestMetrics, AlertEvent } from '@/lib/backtest/types';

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
  const rl = rateLimit(`post:backtest-alerts:${ip}`, 10);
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
  try {
    const body: any = await request.json();

    const configs: AlertConfig[] = body.configs;
    const metrics: BacktestMetrics = body.metrics;
    const drawdownPct: number = body.drawdownPct;

    if (!configs || !metrics || drawdownPct === undefined) {
      return NextResponse.json(
        { error: 'Missing required fields: configs, metrics, drawdownPct' },
        { status: 400 }
      );
    }

    const result: AlertEvent[] = checkAlertConditions(configs, metrics, drawdownPct);
    return NextResponse.json(result);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Alert check failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
