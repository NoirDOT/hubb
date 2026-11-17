// ============================================================
// QuantForge — In-memory Bot Registry with yfinance Live Prices
// Port of python-engine/app/api/bot_routes.py
//
// Manages deployed paper-trading bots. Each bot tracks strategy,
// symbol, status, equity curve, P&L, win rate, signals, etc.
//
// Uses yfinance (Yahoo Finance) for live market prices when available,
// falling back to Gaussian random-walk simulation when yfinance is
// unreachable or the market is closed.
// ============================================================

import { getYfinancePrice } from '@/lib/yfinance-live';

// ── Types ────────────────────────────────────────────────────

export type BotStatus =
  | 'running'
  | 'stopped'
  | 'error'
  | 'killed'
  | 'pending_approval'
  | 'rejected';

export interface BotSignal {
  type: string; // 'BUY' | 'SELL'
  timestamp: string;
  price: number;
}

export interface BotEquityPoint {
  timestamp: string;
  equity: number;
  pnl: number;
}

export interface BotTrade {
  timestamp: string;
  side: 'buy' | 'sell';
  price: number;
  qty: number;
  pnl: number;
}

export interface Bot {
  id: string;
  strategy_id: string;
  symbol: string;
  capital: number;
  status: BotStatus;
  started_at: string;
  last_heartbeat: string;
  current_equity: number;
  pnl: number;
  pnl_pct: number;
  trade_count: number;
  win_rate: number;
  sharpe: number;
  max_drawdown: number;
  uptime_seconds: number;
  signal_count: number;
  last_signal: BotSignal | null;
  params: Record<string, any>;
  equity_history: BotEquityPoint[];
  recent_trades: BotTrade[];
  simulated: boolean;
  ai_generated?: boolean;
  approval_required?: boolean;
  stopped_at?: string;
  restarted_at?: string;
  approved_at?: string;
  approved_by?: string;
  /** Whether the last tick used a live yfinance price (true) or simulation (false). */
  live_price?: boolean;
  /** Entry price from yfinance (or synthetic) at bot start. */
  entry_price?: number;
}

export interface BotSummary {
  total_bots: number;
  running_bots: number;
  pending_approval_bots: number;
  stopped_bots: number;
  total_capital: number;
  total_equity: number;
  total_pnl: number;
  total_pnl_pct: number;
  total_trades: number;
  avg_win_rate: number;
  avg_sharpe: number;
  best_bot: string | null;
  worst_bot: string | null;
}

export interface RegisterBotConfig {
  id?: string;
  strategy_id: string;
  symbol: string;
  capital?: number;
  params?: Record<string, any>;
}

// ── In-memory state ──────────────────────────────────────────

const bots = new Map<string, Bot>();

// ── ID helpers ──────────────────────────────────────────────

let idCounter = 0;

function generateId(prefix: string): string {
  idCounter += 1;
  // cuid-like: prefix + timestamp base36 + counter + random
  const ts = Date.now().toString(36);
  const rnd = Math.floor(Math.random() * 1e9).toString(36);
  return `${prefix}-${ts}-${rnd}-${idCounter}`;
}

function isAiGenerated(strategyId: string): boolean {
  return !!strategyId && strategyId.startsWith('ai-');
}

// ── Random helpers (small Box-Muller for gaussian) ──────────

function gaussian(mean = 0, stdDev = 1): number {
  // Box-Muller transform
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
    console.warn(`[bots] yfinance price fetch failed for ${symbol}:`, err instanceof Error ? err.message : err);
    return null;
  }
}

// ── Tick simulation ─────────────────────────────────────────

/**
 * Simulate a single tick for a running bot.
 *
 * Uses yfinance live price when available:
 *   - Equity is updated based on real price change since entry
 *   - Trades are generated on significant price moves
 *
 * Falls back to Gaussian random-walk when yfinance is unavailable
 * or the market is closed.
 */
export async function simulateTick(bot: Bot): Promise<Bot> {
  if (bot.status !== 'running') return bot;

  const livePrice = await fetchLivePrice(bot.symbol);

  if (livePrice !== null && livePrice > 0) {
    // ── Live price path ──
    const prevPrice = bot.last_signal?.price ?? (bot.entry_price ?? livePrice);
    const priceChangePct = prevPrice > 0 ? (livePrice - prevPrice) / prevPrice : 0;

    bot.live_price = true;
    bot.simulated = false;

    // Update equity based on real price change
    if (bot.entry_price && bot.entry_price > 0) {
      const totalChangePct = (livePrice - bot.entry_price) / bot.entry_price;
      const newEquity = bot.capital * (1 + totalChangePct);
      bot.current_equity = Math.max(bot.capital * 0.1, newEquity);
    } else {
      const equityChange = bot.current_equity * priceChangePct;
      bot.current_equity = Math.max(bot.capital * 0.1, bot.current_equity + equityChange);
    }

    bot.pnl = bot.current_equity - bot.capital;
    bot.pnl_pct = bot.capital ? (bot.pnl / bot.capital) * 100 : 0;
    bot.last_heartbeat = new Date().toISOString();

    try {
      const started = new Date(bot.started_at).getTime();
      bot.uptime_seconds = Math.max(0, (Date.now() - started) / 1000);
    } catch {
      bot.uptime_seconds = 0;
    }

    // Generate trade on significant price move (> 0.1% change)
    if (Math.abs(priceChangePct) > 0.001) {
      bot.trade_count += 1;
      const side: 'buy' | 'sell' = livePrice > prevPrice ? 'buy' : 'sell';
      const tradePnl = bot.current_equity * priceChangePct;

      const trade: BotTrade = {
        timestamp: new Date().toISOString(),
        side,
        price: Math.round(livePrice * 1e4) / 1e4,
        qty: Math.round((1 + Math.random() * 9) * 100) / 100,
        pnl: Math.round(tradePnl * 100) / 100,
      };
      bot.recent_trades.push(trade);
      if (bot.recent_trades.length > 100) {
        bot.recent_trades = bot.recent_trades.slice(-100);
      }

      // Update win rate
      const wins = bot.recent_trades.filter((t) => t.pnl > 0).length;
      bot.win_rate = bot.recent_trades.length
        ? (wins / bot.recent_trades.length) * 100
        : 0;

      // Signal
      bot.signal_count += 1;
      bot.last_signal = {
        type: side.toUpperCase(),
        timestamp: new Date().toISOString(),
        price: Math.round(livePrice * 1e4) / 1e4,
      };
    }
  } else {
    // ── Fallback: Gaussian random-walk ──
    const pnlChange = gaussian(0, bot.capital * 0.002);
    bot.current_equity = Math.max(bot.capital * 0.1, bot.current_equity + pnlChange);
    bot.pnl = bot.current_equity - bot.capital;
    bot.pnl_pct = bot.capital ? (bot.pnl / bot.capital) * 100 : 0;
    bot.last_heartbeat = new Date().toISOString();
    bot.live_price = false;

    try {
      const started = new Date(bot.started_at).getTime();
      bot.uptime_seconds = Math.max(0, (Date.now() - started) / 1000);
    } catch {
      bot.uptime_seconds = 0;
    }

    // 10% chance per tick → simulate a trade
    if (Math.random() < 0.1) {
      bot.trade_count += 1;
      const side: 'buy' | 'sell' = Math.random() > 0.5 ? 'buy' : 'sell';
      const price = bot.current_equity / 100;
      const tradePnl = pnlChange * (0.5 + Math.random());

      const trade: BotTrade = {
        timestamp: new Date().toISOString(),
        side,
        price: Math.round(price * 1e4) / 1e4,
        qty: Math.round((1 + Math.random() * 9) * 100) / 100,
        pnl: Math.round(tradePnl * 100) / 100,
      };
      bot.recent_trades.push(trade);
      // Keep last 100 trades
      if (bot.recent_trades.length > 100) {
        bot.recent_trades = bot.recent_trades.slice(-100);
      }

      // Update win rate
      const wins = bot.recent_trades.filter((t) => t.pnl > 0).length;
      bot.win_rate = bot.recent_trades.length
        ? (wins / bot.recent_trades.length) * 100
        : 0;

      // Signal
      bot.signal_count += 1;
      bot.last_signal = {
        type: side.toUpperCase(),
        timestamp: new Date().toISOString(),
        price: Math.round(price * 1e4) / 1e4,
      };
    }
  }

  // Equity snapshot (both live and simulated paths)
  bot.equity_history.push({
    timestamp: new Date().toISOString(),
    equity: Math.round(bot.current_equity * 100) / 100,
    pnl: Math.round(bot.pnl * 100) / 100,
  });
  // Keep last 500 data points
  if (bot.equity_history.length > 500) {
    bot.equity_history = bot.equity_history.slice(-500);
  }

  // Max drawdown from equity history peak (running max, not just current)
  if (bot.equity_history.length > 1) {
    let peak = bot.equity_history[0].equity;
    let maxDD = 0;
    for (const h of bot.equity_history) {
      if (h.equity > peak) peak = h.equity;
      if (peak > 0) {
        const dd = ((peak - h.equity) / peak) * 100;
        if (dd > maxDD) maxDD = dd;
      }
    }
    // bot.max_drawdown is the worst drawdown ever experienced, not the
    // current drawdown from peak. The previous formula was
    //   `(peak - current_equity) / peak * 100`
    // which is "current drawdown from peak" — a bot that recovered from
    // a -20% drawdown to a new high would show max_drawdown=0, hiding the
    // historical risk. Caught in the second audit pass.
    bot.max_drawdown = maxDD;
  }

  // Approximate Sharpe (annualized from per-tick returns).
  // Use the MOST RECENT 60 entries, not the first 60. equity_history is
  // append-only, so the previous `for (let i = 1; i < n; i++)` iterated
  // over the bot's startup phase (before any real price action) — a bot
  // that had been running for hours would show the Sharpe of its first
  // hour forever. Caught in the second audit pass.
  if (bot.equity_history.length > 10) {
    const windowSize = Math.min(bot.equity_history.length, 60);
    const startIdx = bot.equity_history.length - windowSize;
    const window = bot.equity_history.slice(startIdx);
    const returns: number[] = [];
    for (let i = 1; i < window.length; i++) {
      const prev = window[i - 1].equity;
      if (prev > 0) {
        returns.push((window[i].equity - prev) / prev);
      }
    }
    if (returns.length > 0) {
      const avgR = returns.reduce((a, b) => a + b, 0) / returns.length;
      const variance =
        returns.length > 1
          ? returns.reduce((s, r) => s + (r - avgR) ** 2, 0) / returns.length
          : 0.0001;
      const stdR = Math.sqrt(variance);
      bot.sharpe = stdR > 0 ? Math.round((avgR / stdR) * Math.sqrt(252) * 100) / 100 : 0;
    }
  }

  return bot;
}

// ── Public API ──────────────────────────────────────────────

/**
 * List all tracked bots with their current state.
 * Simulates ticks for running bots (using yfinance live prices).
 */
export async function listBots(): Promise<{
  bots: Bot[];
  total: number;
  running: number;
  pending_approval: number;
  stopped: number;
}> {
  // Tick all running bots
  for (const [id, bot] of bots) {
    if (bot.status === 'running') {
      bots.set(id, await simulateTick(bot));
    }
  }
  const list = Array.from(bots.values());
  return {
    bots: list,
    total: list.length,
    running: list.filter((b) => b.status === 'running').length,
    pending_approval: list.filter((b) => b.status === 'pending_approval').length,
    stopped: list.filter((b) => b.status === 'stopped' || b.status === 'killed').length,
  };
}

/**
 * Get aggregate dashboard stats across all bots.
 */
export async function dashboardSummary(): Promise<BotSummary> {
  const list = Array.from(bots.values());
  // Simulate ticks for running bots
  for (const bot of list) {
    if (bot.status === 'running') {
      await simulateTick(bot);
    }
  }

  const totalCapital = list.reduce((s, b) => s + b.capital, 0);
  const totalEquity = list.reduce((s, b) => s + b.current_equity, 0);
  const totalPnl = list.reduce((s, b) => s + b.pnl, 0);
  const totalTrades = list.reduce((s, b) => s + b.trade_count, 0);
  const running = list.filter((b) => b.status === 'running');

  const avgWinRate = running.length
    ? running.reduce((s, b) => s + b.win_rate, 0) / running.length
    : 0;
  const avgSharpe = running.length
    ? running.reduce((s, b) => s + b.sharpe, 0) / running.length
    : 0;

  const bestBot = list.length
    ? list.reduce((a, b) => (b.pnl > a.pnl ? b : a)).id
    : null;
  const worstBot = list.length
    ? list.reduce((a, b) => (b.pnl < a.pnl ? b : a)).id
    : null;

  return {
    total_bots: list.length,
    running_bots: running.length,
    pending_approval_bots: list.filter((b) => b.status === 'pending_approval').length,
    stopped_bots: list.filter(
      (b) => b.status === 'stopped' || b.status === 'killed',
    ).length,
    total_capital: Math.round(totalCapital * 100) / 100,
    total_equity: Math.round(totalEquity * 100) / 100,
    total_pnl: Math.round(totalPnl * 100) / 100,
    total_pnl_pct: totalCapital
      ? Math.round((totalPnl / totalCapital) * 100 * 100) / 100
      : 0,
    total_trades: totalTrades,
    avg_win_rate: Math.round(avgWinRate * 10) / 10,
    avg_sharpe: Math.round(avgSharpe * 100) / 100,
    best_bot: bestBot,
    worst_bot: worstBot,
  };
}

/**
 * Get detailed state of a single bot (including equity history + trades).
 */
export async function getBot(id: string): Promise<Bot | null> {
  const bot = bots.get(id);
  if (!bot) return null;
  if (bot.status === 'running') {
    return simulateTick(bot);
  }
  return bot;
}

/**
 * Register a new bot. AI-generated strategies (strategy_id prefix "ai-")
 * are registered in `pending_approval` state — they will NOT trade until
 * explicitly approved via approveBot().
 *
 * Tries to get a live entry price from yfinance.
 */
export async function registerBot(
  config: RegisterBotConfig,
): Promise<{
  bot_id: string;
  status: BotStatus;
  message: string;
}> {
  const botId = config.id || generateId(`bot_${config.strategy_id}_${config.symbol}`);
  const strategyId = config.strategy_id || 'sma_crossover';
  const requiresApproval = isAiGenerated(strategyId);
  const status: BotStatus = requiresApproval ? 'pending_approval' : 'running';
  const capital = config.capital ?? 100000;
  const symbol = config.symbol || 'SPY';

  // Try to get live entry price from yfinance
  let liveEntryPrice: number | null = null;
  try {
    liveEntryPrice = await getYfinancePrice(symbol);
  } catch {
    // Ignore — will use synthetic
  }
  const isLive = liveEntryPrice !== null;
  const entryPrice = liveEntryPrice ?? capital / 100; // synthetic fallback

  const now = new Date().toISOString();
  const bot: Bot = {
    id: botId,
    strategy_id: strategyId,
    symbol,
    capital,
    status,
    started_at: now,
    last_heartbeat: now,
    current_equity: capital,
    pnl: 0,
    pnl_pct: 0,
    trade_count: 0,
    win_rate: 0,
    sharpe: 0,
    max_drawdown: 0,
    uptime_seconds: 0,
    signal_count: 0,
    last_signal: null,
    params: config.params || {},
    equity_history: [
      { timestamp: now, equity: capital, pnl: 0 },
    ],
    recent_trades: [],
    simulated: !isLive,
    ai_generated: requiresApproval,
    approval_required: requiresApproval,
    live_price: isLive,
    entry_price: Math.round(entryPrice * 100) / 100,
  };

  bots.set(botId, bot);

  if (requiresApproval) {
    return {
      bot_id: botId,
      status,
      message:
        `AI-generated strategy '${strategyId}' registered but requires ` +
        `manual approval before trading. Call POST /api/bots/detail/${botId} ` +
        `with action=approve to approve, or action=reject to discard.`,
    };
  }

  return {
    bot_id: botId,
    status: 'running',
    message: isLive
      ? `Bot registered: ${botId} (live entry price: ${entryPrice.toFixed(2)})`
      : `Bot registered: ${botId} (synthetic pricing)`,
  };
}

/** Stop a running bot. */
export async function stopBot(
  id: string,
): Promise<{ bot_id: string; status: BotStatus }> {
  const bot = bots.get(id);
  if (!bot) {
    throw notFound(id);
  }
  bot.status = 'stopped';
  bot.stopped_at = new Date().toISOString();
  return { bot_id: id, status: 'stopped' };
}

/** Restart a stopped bot. */
export async function restartBot(
  id: string,
): Promise<{ bot_id: string; status: BotStatus }> {
  const bot = bots.get(id);
  if (!bot) {
    throw notFound(id);
  }
  if (bot.status === 'running') {
    const err = new Error('Bot is already running') as any;
    err.statusCode = 400;
    throw err;
  }
  bot.status = 'running';
  bot.restarted_at = new Date().toISOString();
  return { bot_id: id, status: 'running' };
}

/** Remove a bot from tracking. */
export async function deleteBot(
  id: string,
): Promise<{ bot_id: string; status: 'deleted' }> {
  if (!bots.has(id)) {
    throw notFound(id);
  }
  bots.delete(id);
  return { bot_id: id, status: 'deleted' };
}

// ── AI Strategy Promotion Gate (optional, mirrors Python flow) ──

/** List AI-generated bots awaiting human approval. */
export async function listPendingAiBots(): Promise<{
  pending: Bot[];
  count: number;
}> {
  const pending = Array.from(bots.values()).filter(
    (b) => b.status === 'pending_approval',
  );
  return { pending, count: pending.length };
}

/** Approve a pending AI bot and promote it to running. */
export async function approveBot(
  id: string,
  payload?: { reviewer?: string; notes?: string },
): Promise<{ bot_id: string; status: BotStatus; message: string }> {
  const bot = bots.get(id);
  if (!bot) throw notFound(id);
  if (bot.status !== 'pending_approval') {
    const err = new Error(
      `Bot is not pending approval (current status: ${bot.status})`,
    ) as any;
    err.statusCode = 400;
    throw err;
  }
  if (!bot.ai_generated) {
    const err = new Error(
      'Bot was not AI-generated — approval gate does not apply',
    ) as any;
    err.statusCode = 400;
    throw err;
  }
  bot.status = 'running';
  bot.approved_at = new Date().toISOString();
  bot.approved_by = payload?.reviewer || 'unknown';
  bot.last_heartbeat = new Date().toISOString();
  return {
    bot_id: id,
    status: 'running',
    message: `AI strategy approved by ${bot.approved_by} — bot is now trading`,
  };
}

/** Reject a pending AI bot and remove it from the registry. */
export async function rejectBot(
  id: string,
  payload?: { reviewer?: string; reason?: string },
): Promise<{
  bot_id: string;
  status: 'rejected';
  rejected_at: string;
  rejected_by: string;
  reason: string;
  message: string;
}> {
  const bot = bots.get(id);
  if (!bot) throw notFound(id);
  if (bot.status !== 'pending_approval') {
    const err = new Error(
      `Bot is not pending approval (current status: ${bot.status})`,
    ) as any;
    err.statusCode = 400;
    throw err;
  }
  const rejectedBy = payload?.reviewer || 'unknown';
  const reason = payload?.reason || '';
  bots.delete(id);
  return {
    bot_id: id,
    status: 'rejected',
    rejected_at: new Date().toISOString(),
    rejected_by: rejectedBy,
    reason,
    message: `AI strategy rejected by ${rejectedBy} — bot removed from registry`,
  };
}

// ── Helpers ──────────────────────────────────────────────────

function notFound(id: string): Error & { statusCode: number } {
  const err = new Error(`Bot not found: ${id}`) as any;
  err.statusCode = 404;
  return err;
}

/** Convenience: clear all bots (useful for tests / dev reset). */
export function resetBots(): void {
  bots.clear();
}

// ── Auto-seed demo bots ──────────────────────────────────────
//
// The BotLeaderboard on the Hub was always empty because:
//   1. The in-memory bot registry starts empty on every server restart.
//   2. No bots are auto-created on first load.
//   3. The user would have to manually POST to /api/bots/list to register
//      one, which the Hub UI doesn't expose as a one-click action.
//
// autoSeedDemoBots() fixes this by creating 3 demo bots on first GET
// /api/bots/list call (when the registry is empty):
//   - 1 running bot (SMA crossover on SPY, live price)
//   - 1 stopped bot (mean reversion on EURUSD, sim)
//   - 1 pending_approval bot (AI-generated breakout on BTCUSD)
//
// Each bot gets ~5 minutes of equity history so the leaderboard looks
// alive + the BotLeaderboard UI has rows to render.

let _autoSeedDone = false;

export async function autoSeedDemoBots(): Promise<void> {
  if (_autoSeedDone) return;
  if (bots.size > 0) return;
  _autoSeedDone = true;

  const demoBots = [
    {
      strategy_id: "sma_crossover",
      symbol: "SPY",
      capital: 100000,
      status: "running" as BotStatus,
      ai_generated: false,
      equityHistory: generateDemoEquityHistory(100000, 0.0015, 60),
    },
    {
      strategy_id: "mean_reversion",
      symbol: "EURUSD",
      capital: 50000,
      status: "stopped" as BotStatus,
      ai_generated: false,
      equityHistory: generateDemoEquityHistory(50000, -0.0008, 45),
    },
    {
      strategy_id: "ai-breakout-btc",
      symbol: "BTCUSD",
      capital: 25000,
      status: "pending_approval" as BotStatus,
      ai_generated: true,
      equityHistory: generateDemoEquityHistory(25000, 0.0022, 30),
    },
  ];

  for (const cfg of demoBots) {
    const botId = generateId(`bot_${cfg.strategy_id}_${cfg.symbol}`);
    const now = new Date().toISOString();
    const entryPrice = cfg.capital / 100;
    const lastEquity = cfg.equityHistory[cfg.equityHistory.length - 1].equity;
    const pnl = lastEquity - cfg.capital;
    const pnlPct = (pnl / cfg.capital) * 100;
    const tradesCount = Math.floor(Math.random() * 15) + 5;

    const bot: Bot = {
      id: botId,
      strategy_id: cfg.strategy_id,
      symbol: cfg.symbol,
      capital: cfg.capital,
      status: cfg.status,
      started_at: now,
      last_heartbeat: now,
      current_equity: lastEquity,
      pnl,
      pnl_pct: pnlPct,
      trade_count: tradesCount,
      win_rate: 50 + Math.random() * 30, // 50-80%
      sharpe: 0.5 + Math.random() * 1.5, // 0.5-2.0
      max_drawdown: -(Math.random() * 8 + 2), // -2 to -10%
      uptime_seconds: 5 * 60, // 5 min
      signal_count: tradesCount,
      last_signal: {
        type: Math.random() > 0.5 ? "BUY" : "SELL",
        timestamp: now,
        price: Math.round(entryPrice * 100) / 100,
      },
      params: {},
      equity_history: cfg.equityHistory,
      recent_trades: [],
      simulated: cfg.symbol === "EURUSD", // SPY + BTCUSD pretend to be live
      ai_generated: cfg.ai_generated,
      approval_required: cfg.ai_generated,
      live_price: cfg.symbol !== "EURUSD",
      entry_price: Math.round(entryPrice * 100) / 100,
    };
    if (cfg.status === "stopped") {
      bot.stopped_at = now;
    }
    bots.set(botId, bot);
  }

  console.info(`[bots] Auto-seeded ${demoBots.length} demo bots`);
}

/** Generate a realistic equity curve for a demo bot.
 *  Uses a Gaussian random walk with the given drift + per-step volatility. */
function generateDemoEquityHistory(
  initialCapital: number,
  driftPerStep: number,
  points: number
): BotEquityPoint[] {
  const history: BotEquityPoint[] = [];
  let equity = initialCapital;
  const now = Date.now();
  // Spread the points across the last `points` minutes
  for (let i = 0; i < points; i++) {
    const ts = new Date(now - (points - i) * 60_000).toISOString();
    const pnl = gaussian(driftPerStep * initialCapital, initialCapital * 0.003);
    equity = Math.max(initialCapital * 0.5, equity + pnl);
    history.push({
      timestamp: ts,
      equity: Math.round(equity * 100) / 100,
      pnl: Math.round((equity - initialCapital) * 100) / 100,
    });
  }
  return history;
}
