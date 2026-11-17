// ============================================================
// QuantForge — Paper Trading with yfinance Live Prices
// Port of python-engine/app/api/paper_routes.py
//
// Manages paper trading positions and the kill switch. Uses yfinance
// (Yahoo Finance) for live market prices when available, falling back to
// Gaussian random-walk simulation when yfinance is unreachable or the
// market is closed.
//
// Positions are persisted via Prisma (PaperPosition model) — this used to
// be an in-memory Map, which meant every paper trade vanished on a server
// restart or redeploy. That's fine for a demo, but not for anything meant
// to be a real track record (e.g. Quant Macro's "Potential Plays"
// tracker). The public function signatures and response shapes are
// unchanged, so every existing caller (the four /api/paper/* routes,
// agent-paper-bridge.ts) keeps working without modification.
//
// Also adds direction/stop/target: a position can now optionally carry a
// direction ('LONG'/'SHORT') and stop/target prices, and listPositions()
// will flip its status to 'target_hit' or 'stopped_out' once the price
// crosses them. Generic strategy paper trading (no direction/stop/target
// supplied) behaves exactly as before — running, pnl-only, never
// auto-closes.
//
// Known remaining gap, not fixed here: the kill switch flag and the
// recent-trades log are still in-memory (killSwitchActive, tradeLog
// below). Losing kill-switch state on restart defaults back to "not
// active", which could silently resume trading you'd intentionally
// halted. Low-stakes for a personal single-user tool, but worth moving
// to the database (a one-row Settings table, or the params bag on a
// synthetic position) if this ever needs to be relied on unattended.
// ============================================================

import { getYfinancePrice } from '@/lib/yfinance-live';
import { db } from '@/lib/db';

// ── Types ────────────────────────────────────────────────────

export type PaperPositionStatus = 'running' | 'stopped' | 'killed' | 'target_hit' | 'stopped_out';

export interface PaperPosition {
  id: string;
  session_id?: string; // alias for id (kept for callers expecting session_id)
  strategy_id: string;
  symbol: string;
  capital: number;
  params: Record<string, any>;
  /** Optional — only set when the caller supplied a directional thesis (e.g. a macro play). */
  direction?: 'LONG' | 'SHORT' | null;
  stop_price?: number | null;
  target_price?: number | null;
  status: PaperPositionStatus;
  started_at: string;
  stopped_at?: string;
  killed_at?: string;
  current_equity: number;
  pnl: number;
  pnl_pct: number;
  trades: number;
  last_price?: number;
  simulated: boolean;
  /** Whether the last price update came from yfinance (true) or simulation (false). */
  live_price?: boolean;
  /** Price at which the position was opened (from yfinance or synthetic). */
  entry_price?: number;
}

export interface PaperStartConfig {
  strategy_id: string;
  symbol?: string;
  capital?: number;
  params?: Record<string, any>;
  direction?: 'LONG' | 'SHORT';
  stop_price?: number;
  target_price?: number;
  api_key?: string;
  api_secret?: string;
  is_paper?: boolean;
  /** Optional explicit id (used when caller has its own id scheme). */
  id?: string;
}

export interface PaperStartResponse {
  position_id: string;
  session_id: string;
  status: 'running';
  message: string;
  simulated: boolean;
}

export interface PaperStopResponse {
  status: 'stopped';
  position_id: string;
}

export interface KillSwitchResponse {
  kill_switch_active: boolean;
  message: string;
}

export interface PaperTradeLogEntry {
  timestamp: string;
  session_id: string;
  symbol: string;
  direction: 'long' | 'short';
  pnl: number;
}

// ── In-memory state (see "known remaining gap" note above) ─────
const tradeLog: PaperTradeLogEntry[] = [];
let killSwitchActive = false;

function pushTradeLog(sessionId: string, symbol: string, direction: 'long' | 'short', pnl: number): void {
  tradeLog.push({ timestamp: new Date().toISOString(), session_id: sessionId, symbol, direction, pnl });
  if (tradeLog.length > 500) tradeLog.splice(0, tradeLog.length - 500);
}

// ── ID helpers ──────────────────────────────────────────────

function generateSessionId(strategyId: string, symbol: string): string {
  const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const rnd = Math.floor(Math.random() * 1e6).toString(36).padStart(4, '0');
  return `paper_${strategyId}_${symbol}_${ts}_${rnd}`;
}

// ── Random helpers ──────────────────────────────────────────

function gaussian(mean = 0, stdDev = 1): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  const z = Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
  return mean + z * stdDev;
}

// ── yfinance price fetch ────────────────────────────────────

async function fetchLivePrice(symbol: string): Promise<number | null> {
  try {
    return await getYfinancePrice(symbol);
  } catch (err) {
    console.warn(`[paper] yfinance price fetch failed for ${symbol}:`, err instanceof Error ? err.message : err);
    return null;
  }
}

// ── DB row <-> public shape ─────────────────────────────────

function rowToPosition(row: any): PaperPosition {
  let params: Record<string, any> = {};
  try {
    params = row.paramsJson ? JSON.parse(row.paramsJson) : {};
  } catch {
    params = {};
  }
  return {
    id: row.id,
    session_id: row.id,
    strategy_id: row.strategyId,
    symbol: row.symbol,
    capital: row.capital,
    params,
    direction: row.direction ?? undefined,
    stop_price: row.stopPrice ?? undefined,
    target_price: row.targetPrice ?? undefined,
    status: row.status,
    started_at: row.startedAt.toISOString(),
    stopped_at: row.stoppedAt ? row.stoppedAt.toISOString() : undefined,
    killed_at: row.killedAt ? row.killedAt.toISOString() : undefined,
    current_equity: row.currentEquity,
    pnl: row.pnl,
    pnl_pct: row.pnlPct,
    trades: row.trades,
    last_price: row.lastPrice ?? undefined,
    simulated: row.simulated,
    live_price: row.livePrice,
    entry_price: row.entryPrice ?? undefined,
  };
}

// ── Public API ──────────────────────────────────────────────

/**
 * Start a paper trading position for a strategy/symbol. Persists to the
 * database. Tries to get a live price from yfinance for the initial entry
 * price; falls back to synthetic.
 */
export async function startPaper(config: PaperStartConfig): Promise<PaperStartResponse> {
  if (killSwitchActive) {
    const err = new Error('Kill switch is active — all trading halted') as any;
    err.statusCode = 403;
    throw err;
  }

  const strategyId = config.strategy_id || '';
  const symbol = config.symbol || 'SPY';
  const capital = config.capital ?? 100000;
  const sessionId = config.id || generateSessionId(strategyId, symbol);

  const liveEntryPrice = await fetchLivePrice(symbol);
  const isLive = liveEntryPrice !== null;
  const entryPrice = liveEntryPrice ?? (50 + Math.random() * 200); // synthetic fallback
  const roundedEntry = Math.round(entryPrice * 10000) / 10000;

  await db.paperPosition.create({
    data: {
      id: sessionId,
      strategyId,
      symbol,
      capital,
      direction: config.direction ?? null,
      entryPrice: roundedEntry,
      stopPrice: config.stop_price ?? null,
      targetPrice: config.target_price ?? null,
      lastPrice: roundedEntry,
      currentEquity: Math.round(capital * 100) / 100,
      status: 'running',
      simulated: !isLive,
      livePrice: isLive,
      paramsJson: JSON.stringify(config.params || {}),
    },
  });

  return {
    position_id: sessionId,
    session_id: sessionId,
    status: 'running',
    message: isLive
      ? `Paper trading started for ${strategyId} on ${symbol} (live price: ${entryPrice.toFixed(2)})`
      : `Paper trading started for ${strategyId} on ${symbol} (synthetic price)`,
    simulated: !isLive,
  };
}

/** Stop a paper trading position. */
export async function stopPaper(
  sessionIdOrBody: string | { position_id?: string; session_id?: string; id?: string },
): Promise<PaperStopResponse> {
  const sessionId =
    typeof sessionIdOrBody === 'string'
      ? sessionIdOrBody
      : sessionIdOrBody.position_id || sessionIdOrBody.session_id || sessionIdOrBody.id || '';

  const existing = await db.paperPosition.findUnique({ where: { id: sessionId } });
  if (!existing) {
    const err = new Error(`Position not found: ${sessionId}`) as any;
    err.statusCode = 404;
    throw err;
  }

  await db.paperPosition.update({
    where: { id: sessionId },
    data: { status: 'stopped', stoppedAt: new Date() },
  });

  return { status: 'stopped', position_id: sessionId };
}

/**
 * List paper positions. Optionally filter by session id.
 * Updates equity using yfinance live prices when available, falling back
 * to Gaussian random-walk simulation. Also checks direction/stop/target
 * (when set) and flips status to 'target_hit'/'stopped_out' accordingly.
 */
export async function listPositions(sessionId?: string): Promise<{ positions: PaperPosition[] }> {
  if (sessionId) {
    const row = await db.paperPosition.findUnique({ where: { id: sessionId } });
    if (!row) return { positions: [] };
    if (row.status === 'running') {
      await applyPriceUpdateRow(row, await fetchLivePrice(row.symbol));
      const fresh = await db.paperPosition.findUnique({ where: { id: sessionId } });
      return { positions: fresh ? [rowToPosition(fresh)] : [] };
    }
    return { positions: [rowToPosition(row)] };
  }

  const runningRows = await db.paperPosition.findMany({ where: { status: 'running' } });
  if (runningRows.length > 0) {
    const symbols = [...new Set(runningRows.map((r) => r.symbol))];
    const priceMap = new Map<string, number | null>();
    await Promise.all(
      symbols.map(async (sym) => {
        priceMap.set(sym, await fetchLivePrice(sym));
      }),
    );
    await Promise.all(runningRows.map((row) => applyPriceUpdateRow(row, priceMap.get(row.symbol) ?? null)));
  }

  const allRows = await db.paperPosition.findMany({ orderBy: { startedAt: 'desc' } });
  return { positions: allRows.map(rowToPosition) };
}

/**
 * Activate/deactivate the global kill switch.
 * When activated, all running positions are immediately marked 'killed'.
 */
export async function killSwitch(
  activateOrBody?: boolean | { activate?: boolean },
): Promise<KillSwitchResponse> {
  const activate = typeof activateOrBody === 'boolean' ? activateOrBody : activateOrBody?.activate ?? true;

  killSwitchActive = activate;

  if (activate) {
    await db.paperPosition.updateMany({
      where: { status: 'running' },
      data: { status: 'killed', killedAt: new Date() },
    });
  }

  return {
    kill_switch_active: killSwitchActive,
    message: killSwitchActive
      ? 'Kill switch ACTIVATED — all trading halted'
      : 'Kill switch DEACTIVATED — trading resumed',
  };
}

/** Get current kill switch state. */
export async function getKillSwitch(): Promise<{ kill_switch_active: boolean }> {
  return { kill_switch_active: killSwitchActive };
}

/** Get paper trading log (last 500 entries). */
export async function getTradeLog(): Promise<{ trades: PaperTradeLogEntry[]; count: number }> {
  return { trades: tradeLog.slice(-500), count: tradeLog.length };
}

// ── Helpers ─────────────────────────────────────────────────

/**
 * Compute this update's new equity/price/status for a running position and
 * persist it in one write. If direction + stop/target are set, checks
 * whether the new price crossed either and flips status accordingly —
 * positions without a direction (generic strategy paper trading) are
 * unaffected and keep running exactly as before.
 */
async function applyPriceUpdateRow(row: any, livePrice: number | null): Promise<void> {
  if (row.status !== 'running') return;

  const prevPrice: number = row.lastPrice ?? livePrice ?? 0;
  let lastPrice: number | null = row.lastPrice ?? null;
  let currentEquity: number = row.currentEquity;
  let simulated = row.simulated;
  let livePriceFlag = row.livePrice;
  let tradeFired = false;
  let tradeDirection: 'long' | 'short' = 'long';
  let tradePnl = 0;

  if (livePrice !== null && livePrice > 0) {
    // ── Live price path ──
    lastPrice = Math.round(livePrice * 10000) / 10000;
    livePriceFlag = true;
    simulated = false;

    if (row.entryPrice && row.entryPrice > 0) {
      const priceChangePct = (livePrice - row.entryPrice) / row.entryPrice;
      currentEquity = Math.round(Math.max(row.capital * 0.1, row.capital * (1 + priceChangePct)) * 100) / 100;
    } else {
      const priceChangePct = prevPrice > 0 ? (livePrice - prevPrice) / prevPrice : 0;
      currentEquity = Math.round(Math.max(row.capital * 0.1, row.currentEquity + row.currentEquity * priceChangePct) * 100) / 100;
    }

    if (Math.random() < 0.05 && prevPrice > 0 && Math.abs(livePrice - prevPrice) / prevPrice > 0.001) {
      tradeFired = true;
      tradeDirection = livePrice > prevPrice ? 'long' : 'short';
    }
  } else {
    // ── Fallback: Gaussian random-walk ──
    const change = gaussian(0, row.capital * 0.002);
    currentEquity = Math.round(Math.max(row.capital * 0.1, row.currentEquity + change) * 100) / 100;
    livePriceFlag = false;

    if (lastPrice) {
      const priceChange = lastPrice * gaussian(0, 0.001);
      lastPrice = Math.round(Math.max(0.01, lastPrice + priceChange) * 100) / 100;
    }

    if (Math.random() < 0.1) {
      tradeFired = true;
      tradeDirection = Math.random() > 0.5 ? 'long' : 'short';
    }
  }

  const pnl = Math.round((currentEquity - row.capital) * 100) / 100;
  const pnlPct = row.capital > 0 ? Math.round(((currentEquity - row.capital) / row.capital) * 10000) / 100 : 0;
  tradePnl = livePrice !== null ? Math.round(pnl * 0.01 * 100) / 100 : Math.round(gaussian(0, row.capital * 0.002) * 100) / 100;

  // Direction + stop/target status transition.
  let status: string = row.status;
  if (row.direction && lastPrice != null) {
    if (row.targetPrice != null) {
      const hitTarget = row.direction === 'LONG' ? lastPrice >= row.targetPrice : lastPrice <= row.targetPrice;
      if (hitTarget) status = 'target_hit';
    }
    if (status === row.status && row.stopPrice != null) {
      const hitStop = row.direction === 'LONG' ? lastPrice <= row.stopPrice : lastPrice >= row.stopPrice;
      if (hitStop) status = 'stopped_out';
    }
  }

  await db.paperPosition.update({
    where: { id: row.id },
    data: {
      currentEquity,
      pnl,
      pnlPct,
      lastPrice,
      simulated,
      livePrice: livePriceFlag,
      status,
      ...(tradeFired ? { trades: { increment: 1 } } : {}),
    },
  });

  if (tradeFired) {
    pushTradeLog(row.id, row.symbol, tradeDirection, tradePnl);
  }
}

/** Convenience: clear all positions + reset kill switch (dev/test reset). */
export async function resetPaper(): Promise<void> {
  await db.paperPosition.deleteMany({});
  tradeLog.length = 0;
  killSwitchActive = false;
}
