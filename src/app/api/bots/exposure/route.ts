// ─── /api/bots/exposure ─────────────────────────────────────────────────────
//
// GET — loads the open positions from the in-memory bot registry + the
//        persisted PaperPosition table, decomposes them into currency
//        legs, and computes the portfolio-wide exposure. Returns the
//        ExposureResult:
//
//          {
//            currencyExposure: [{ ccy, notional, pct, status }],
//            correlations:     [{ pair, direction, correlationType, correlatedWith }],
//            warnings:         [string],
//            recommendedScaling: { "bot-1": 0.5, "bot-3": 0.0, ... },
//            summary:           { totalNotional, totalPositions, ... }
//          }
//
// Positions are sourced from two places (in priority order):
//   1. The in-memory Bot registry — running bots only.
//   2. The PaperPosition table — all running positions (status = "running").
//
// Notional for each position is approximated from the bot's capital × a
// fixed 1× leverage assumption (the bots module doesn't track notional
// separately from equity — they're equivalent at 1× leverage). For
// PaperPosition rows that have an explicit direction, we use that; for
// generic (non-directional) paper rows we skip them (no leg to decompose).

import { NextResponse } from 'next/server';
import { rateLimit } from '@/lib/rate-limit';
import { db } from '@/lib/db';
import { listBots } from '@/lib/bots';
import { computeExposure, type Position } from '@/lib/bots/exposure-manager';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export async function GET(request: Request) {
  const ip =
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip')?.trim() ||
    'unknown';
  const rl = rateLimit(`get:bots-exposure:${ip}`, 20);
  if (!rl.ok) {
    return NextResponse.json(
      { error: `Rate limit: max 20 requests/minute. Retry in ${Math.ceil(rl.retryAfterMs / 1000)}s.` },
      { status: 429, headers: { 'Retry-After': String(Math.ceil(rl.retryAfterMs / 1000)) } },
    );
  }

  try {
    const positions: Position[] = [];

    // 1. In-memory bot registry (running bots).
    try {
      const botList = await listBots();
      for (const b of botList.bots) {
        if (b.status !== 'running') continue;
        if (!b.symbol) continue;
        positions.push({
          botId: b.id,
          pair: b.symbol,
          direction: (b.params?.direction as string) || 'long',
          notional: b.current_equity > 0 ? b.current_equity : b.capital,
          pnl: b.pnl,
          entryPrice: b.entry_price,
          markPrice: b.last_signal?.price,
        });
      }
    } catch (e) {
      console.warn('[bots/exposure] bot registry load failed:', e);
    }

    // 2. Persisted PaperPosition rows (directional only).
    try {
      const paperRows = await db.paperPosition.findMany({
        where: { status: 'running' },
      });
      for (const p of paperRows) {
        if (!p.direction) continue; // skip generic (non-directional) rows
        positions.push({
          botId: `paper:${p.id}`,
          pair: p.symbol,
          direction: p.direction,
          notional: p.currentEquity > 0 ? p.currentEquity : p.capital,
          pnl: p.pnl,
          entryPrice: p.entryPrice ?? undefined,
          markPrice: p.lastPrice ?? undefined,
        });
      }
    } catch (e) {
      console.warn('[bots/exposure] paper position load failed:', e);
    }

    const result = computeExposure(positions);
    return NextResponse.json(result);
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Exposure check failed';
    console.error('[bots/exposure] GET error:', error);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
