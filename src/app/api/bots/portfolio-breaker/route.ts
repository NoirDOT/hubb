// ─── /api/bots/portfolio-breaker ───────────────────────────────────────────
//
// GET — returns the current portfolio circuit breaker state. Loads all
//       open positions (in-memory bot registry + persisted PaperPosition
//       rows), builds a synthetic portfolio equity curve from the bots'
//       equity history snapshots, and runs checkPortfolioDrawdown().
//
// POST — actions:
//   { action: "check" }
//     Re-evaluates the breaker and returns the result + applies it to
//     the persistent breaker state (flattens/locks bots as needed).
//
//   { action: "reset" }
//     Clears the breaker state. Operator action.

import { NextResponse, type NextRequest } from 'next/server';
import { rateLimit } from '@/lib/rate-limit';
import { db } from '@/lib/db';
import { listBots, type BotEquityPoint } from '@/lib/bots';
import {
  checkPortfolioDrawdown,
  getBreakerState,
  applyBreakerResult,
  resetBreaker,
  type PortfolioCircuitBreakerPosition,
  type PortfolioBreakerConfig,
} from '@/lib/bots/portfolio-circuit-breaker';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

interface BotRow {
  id: string;
  symbol: string;
  direction: string;
  notional: number;
  pnl: number;
  equityHistory: BotEquityPoint[];
}

async function loadPositions(): Promise<{ positions: PortfolioCircuitBreakerPosition[]; bots: BotRow[] }> {
  const positions: PortfolioCircuitBreakerPosition[] = [];
  const bots: BotRow[] = [];

  // 1. In-memory bot registry (running bots).
  try {
    const botList = await listBots();
    for (const b of botList.bots) {
      if (b.status !== 'running') continue;
      if (!b.symbol) continue;
      const direction = (b.params?.direction as string) || 'long';
      const notional = b.current_equity > 0 ? b.current_equity : b.capital;
      positions.push({
        botId: b.id,
        pair: b.symbol,
        direction,
        notional,
        pnl: b.pnl,
        openedAt: b.started_at,
      });
      bots.push({
        id: b.id,
        symbol: b.symbol,
        direction,
        notional,
        pnl: b.pnl,
        equityHistory: b.equity_history ?? [],
      });
    }
  } catch (e) {
    console.warn('[bots/portfolio-breaker] bot registry load failed:', e);
  }

  // 2. Persisted PaperPosition rows (directional only).
  try {
    const paperRows = await db.paperPosition.findMany({
      where: { status: 'running' },
    });
    for (const p of paperRows) {
      if (!p.direction) continue;
      const notional = p.currentEquity > 0 ? p.currentEquity : p.capital;
      positions.push({
        botId: `paper:${p.id}`,
        pair: p.symbol,
        direction: p.direction,
        notional,
        pnl: p.pnl,
        openedAt: p.startedAt?.toISOString?.() ?? undefined,
      });
    }
  } catch (e) {
    console.warn('[bots/portfolio-breaker] paper position load failed:', e);
  }

  return { positions, bots };
}

/**
 * Build a synthetic portfolio equity curve from the per-bot equity histories.
 *
 * Each bot's equity_history is a list of {timestamp, equity, pnl} snapshots.
 * We align all bots on the union of their timestamps, summing equity at
 * each timestamp. This produces a single equity curve that captures the
 * portfolio's drawdown over time.
 *
 * If no bots have equity history, returns an empty array (the breaker will
 * fall back to the unrealized-P&L heuristic in this case).
 */
function buildPortfolioEquityCurve(bots: BotRow[]): number[] {
  if (bots.length === 0) return [];

  // Collect all timestamps across all bots, sorted ascending.
  const allTimestamps = new Set<number>();
  for (const b of bots) {
    for (const pt of b.equityHistory) {
      const ts = Date.parse(pt.timestamp);
      if (!Number.isNaN(ts)) allTimestamps.add(ts);
    }
  }
  if (allTimestamps.size === 0) return [];

  const sortedTs = Array.from(allTimestamps).sort((a, b) => a - b);

  // For each timestamp, compute the portfolio equity as the sum of every
  // bot's most-recent equity point at or before that timestamp. This
  // forward-fills gaps (a bot that doesn't tick every minute still
  // contributes its last-known equity).
  const lastEquity = new Map<string, number>();
  const curve: number[] = [];
  for (const ts of sortedTs) {
    for (const b of bots) {
      // Find the bot's latest equity point at or before ts.
      // Since each bot's history is small (≤500 points), a linear scan
      // is fine. We could binary-search if this became hot.
      let latest: BotEquityPoint | null = null;
      for (const pt of b.equityHistory) {
        const ptTs = Date.parse(pt.timestamp);
        if (Number.isNaN(ptTs)) continue;
        if (ptTs <= ts && (latest == null || Date.parse(latest.timestamp) <= ptTs)) {
          latest = pt;
        }
      }
      if (latest) lastEquity.set(b.id, latest.equity);
    }
    let sum = 0;
    for (const v of lastEquity.values()) sum += v;
    curve.push(sum);
  }

  // Truncate to the last 1000 points to keep the breaker cheap.
  return curve.length > 1000 ? curve.slice(-1000) : curve;
}

export async function GET(req: NextRequest) {
  const ip =
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip')?.trim() ||
    'unknown';
  const rl = rateLimit(`get:bots-portfolio-breaker:${ip}`, 20);
  if (!rl.ok) {
    return NextResponse.json(
      { error: `Rate limit: max 20 requests/minute. Retry in ${Math.ceil(rl.retryAfterMs / 1000)}s.` },
      { status: 429, headers: { 'Retry-After': String(Math.ceil(rl.retryAfterMs / 1000)) } },
    );
  }

  try {
    const { positions, bots } = await loadPositions();
    const equityCurve = buildPortfolioEquityCurve(bots);
    const result = checkPortfolioDrawdown(positions, equityCurve);
    const state = getBreakerState();
    return NextResponse.json({ ...result, state });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Portfolio breaker GET failed';
    console.error('[bots/portfolio-breaker] GET error:', error);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const ip =
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip')?.trim() ||
    'unknown';
  const rl = rateLimit(`post:bots-portfolio-breaker:${ip}`, 10);
  if (!rl.ok) {
    return NextResponse.json(
      { error: `Rate limit: max 10 requests/minute. Retry in ${Math.ceil(rl.retryAfterMs / 1000)}s.` },
      { status: 429, headers: { 'Retry-After': String(Math.ceil(rl.retryAfterMs / 1000)) } },
    );
  }

  try {
    const body: any = await req.json();
    const action: string | undefined = body?.action;

    if (action === 'reset') {
      const result = resetBreaker();
      return NextResponse.json(result);
    }

    if (action === 'check') {
      const config: PortfolioBreakerConfig = {};
      if (typeof body?.dailyThresholdPct === 'number') config.dailyThresholdPct = body.dailyThresholdPct;
      if (typeof body?.weeklyThresholdPct === 'number') config.weeklyThresholdPct = body.weeklyThresholdPct;
      const { positions, bots } = await loadPositions();
      const equityCurve = buildPortfolioEquityCurve(bots);
      const result = checkPortfolioDrawdown(positions, equityCurve, config);
      applyBreakerResult(result);
      const state = getBreakerState();
      return NextResponse.json({ ...result, state });
    }

    return NextResponse.json(
      { error: 'Invalid action. Use: check | reset' },
      { status: 400 },
    );
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Portfolio breaker POST failed';
    console.error('[bots/portfolio-breaker] POST error:', error);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
