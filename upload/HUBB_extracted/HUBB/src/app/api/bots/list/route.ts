/**
 * Bots List API — TS-only.
 *
 * Calls the in-memory bot registry in @/lib/bots. Supports GET (list bots)
 * and POST (register a new bot — used by PaperTradingPanel + the demo
 * launcher in BotDashboardPanel).
 *
 * AUTO-SEED: if the bot registry is empty on first GET, autoSeedDemoBots()
 * populates 3 demo bots (1 running, 1 stopped, 1 pending_approval) so the
 * BotLeaderboard on the Hub isn't blank on first load.
 */
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextRequest, NextResponse } from 'next/server';
import { listBots, registerBot, autoSeedDemoBots } from '@/lib/bots';

export async function GET() {
  // Auto-seed demo bots on first load if the registry is empty
  await autoSeedDemoBots();
  const result = await listBots();
  return NextResponse.json(result);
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
    const result = await registerBot({
      id: body.id,
      strategy_id: body.strategy_id ?? body.strategyId,
      symbol: body.symbol,
      capital: body.capital,
      params: body.params,
    });
    return NextResponse.json(result);
  } catch (error: any) {
    return NextResponse.json(
      { detail: error?.message ?? 'Internal error' },
      { status: 400 }
    );
  }
}
