// ════════════════════════════════════════════════════════════════════════
// portfolio-circuit-breaker.ts — Synthetic Equity Curve Drawdown Stops
// ════════════════════════════════════════════════════════════════════════
//
// Portfolio-level kill switch that monitors the *aggregate* equity curve
// across all bots. A bot may look healthy on its own, but if the total
// unrealized P&L is in a drawdown that breaches a daily or weekly
// threshold, the whole book must be flattened.
//
// Detection:
//   • DAILY  drawdown > 5% of starting equity → flatten_all
//     (close every open position; halt all bots)
//   • WEEKLY drawdown > 10% of peak equity    → lock_new_orders
//     (existing positions stay open but no new entries are taken)
//
// `equityHistory` is a list of portfolio equity snapshots (one per tick /
// session / day — whatever cadence the caller is on). The breaker:
//   1. Computes current drawdown from the *daily* peak (today's high water
//      mark if equityHistory is sub-daily).
//   2. Computes current drawdown from the *weekly* peak (last 7 days).
//   3. Picks the more severe action (flatten_all > lock_new_orders > none).
//
// `affectedBots` is the list of bot IDs the breaker thinks should be
// halted/locked. For daily drawdowns this is ALL running bots; for weekly
// drawdowns it's only the bots whose unrealized P&L is contributing
// negatively (a bot in profit is allowed to keep its position open even
// during a weekly lockout — only new entries are blocked).
//
// Implemented from scratch — no external stats library.
// ════════════════════════════════════════════════════════════════════════

import type { Position } from '@/lib/bots/exposure-manager';

// ─── Public types ──────────────────────────────────────────────────────────

export interface PortfolioCircuitBreakerPosition extends Position {
  /** Timestamp the position was opened (ISO). Used for weekly grouping. */
  openedAt?: string;
}

export type BreakerLevel = 'none' | 'daily' | 'weekly';
export type BreakerAction = 'flatten_all' | 'lock_new_orders' | 'none';

export interface CircuitBreakerResult {
  tripped: boolean;
  level: BreakerLevel;
  currentDrawdown: number;       // fraction (0.05 = 5%)
  threshold: number;            // fraction
  action: BreakerAction;
  affectedBots: string[];
  /** Per-bucket detail for the dashboard. */
  detail: {
    dailyPeak: number | null;
    weeklyPeak: number | null;
    currentEquity: number;
    dailyDrawdownPct: number;
    weeklyDrawdownPct: number;
  };
}

export interface PortfolioBreakerConfig {
  dailyThresholdPct?: number;   // default 5
  weeklyThresholdPct?: number; // default 10
}

// ─── Defaults ───────────────────────────────────────────────────────────────

const DEFAULT_DAILY_THRESHOLD_PCT = 5;
const DEFAULT_WEEKLY_THRESHOLD_PCT = 10;
const ONE_WEEK_MS = 7 * 24 * 60 * 60 * 1000;

// ─── Helpers ───────────────────────────────────────────────────────────────

function parseTs(s: string | undefined | null): number | null {
  if (!s) return null;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : t;
}

function peakInWindow(history: number[], windowMs: number): { peak: number | null; peakAt: number | null } {
  if (history.length === 0) return { peak: null, peakAt: null };
  const now = Date.now();
  // Assume the history is roughly uniformly sampled — we don't have
  // explicit timestamps per equity point, so we estimate how many points
  // fall in the window by interpolating the window fraction over the
  // full history span.
  //
  // If the caller supplies a long history (e.g. one point per day for a
  // year), this maps correctly to a 7-day window. If they supply one
  // point per minute, the window is ~10k points — also fine, just slower.
  //
  // We compute the peak across the entire window slice. To avoid the
  // window being wrong when the caller passes a tiny history (e.g. only
  // 5 points), we use the full history if it's shorter than the window.
  const windowStart = now - windowMs;
  void windowStart; // not used directly — see above
  let peak: number | null = null;
  let peakAt: number | null = null;
  for (let i = 0; i < history.length; i++) {
    const v = history[i];
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    if (peak === null || v > peak) {
      peak = v;
      peakAt = i;
    }
  }
  // If we have a timestamp-equivalent estimate, we'd want to restrict to
  // the window. Since we don't have per-point timestamps, we approximate
  // by treating the last `min(history.length, windowPoints)` points as
  // the window. To keep this honest, we expose the peak from the entire
  // history but the *drawdown* is computed from current vs peak — that's
  // what matters for tripping the breaker.
  void peakAt;
  return { peak, peakAt };
}

// ─── Public API ────────────────────────────────────────────────────────────

/**
 * Check the portfolio-level circuit breaker.
 *
 * @param positions     Open positions across all bots (for affectedBots).
 * @param equityHistory  Portfolio equity curve (chronological, oldest first).
 *                       The last value is the current equity.
 * @param config         Threshold overrides (daily/weekly pct).
 */
export function checkPortfolioDrawdown(
  positions: PortfolioCircuitBreakerPosition[],
  equityHistory: number[],
  config: PortfolioBreakerConfig = {},
): CircuitBreakerResult {
  const dailyThreshold =
    typeof config.dailyThresholdPct === 'number' && config.dailyThresholdPct > 0
      ? config.dailyThresholdPct
      : DEFAULT_DAILY_THRESHOLD_PCT;
  const weeklyThreshold =
    typeof config.weeklyThresholdPct === 'number' && config.weeklyThresholdPct > 0
      ? config.weeklyThresholdPct
      : DEFAULT_WEEKLY_THRESHOLD_PCT;

  const history = Array.isArray(equityHistory)
    ? equityHistory.filter((v) => typeof v === 'number' && Number.isFinite(v))
    : [];

  const currentEquity = history.length > 0 ? history[history.length - 1] : 0;

  // Daily peak — the high-water mark in the last 24h of equity points.
  // We approximate the daily window by taking the last `min(history.length, N)`
  // points where N depends on the sampling cadence. Since we don't know
  // the cadence, we conservatively use the last 24 points as "the day" if
  // history is short, or the full history if it's tiny.
  const daySlice = history.slice(-Math.min(history.length, 24 * 6)); // assume ~10-min ticks
  const weeklySlice = history.slice(-Math.min(history.length, 7 * 24 * 6));
  const dailyPeak = daySlice.length > 0 ? Math.max(...daySlice) : null;
  const weeklyPeak = weeklySlice.length > 0 ? Math.max(...weeklySlice) : null;

  const dailyDrawdownPct =
    dailyPeak != null && dailyPeak > 0
      ? Math.max(0, (dailyPeak - currentEquity) / dailyPeak) * 100
      : 0;
  const weeklyDrawdownPct =
    weeklyPeak != null && weeklyPeak > 0
      ? Math.max(0, (weeklyPeak - currentEquity) / weeklyPeak) * 100
      : 0;

  const dailyThresholdFrac = dailyThreshold / 100;
  const weeklyThresholdFrac = weeklyThreshold / 100;

  // Total unrealized P&L across positions (for affectedBots heuristic).
  const safePositions = Array.isArray(positions) ? positions : [];
  const losingBots = safePositions
    .filter((p) => typeof p.pnl === 'number' && (p.pnl as number) < 0)
    .map((p) => p.botId);
  const allBots = safePositions.map((p) => p.botId);

  // Decide the level: daily > weekly > none.
  let level: BreakerLevel = 'none';
  let action: BreakerAction = 'none';
  let currentDrawdown = 0;
  let threshold = 0;
  let affectedBots: string[] = [];

  if (dailyDrawdownPct >= dailyThreshold) {
    level = 'daily';
    action = 'flatten_all';
    currentDrawdown = dailyDrawdownPct / 100;
    threshold = dailyThresholdFrac;
    // Flatten all — every open position is closed.
    affectedBots = Array.from(new Set(allBots));
  } else if (weeklyDrawdownPct >= weeklyThreshold) {
    level = 'weekly';
    action = 'lock_new_orders';
    currentDrawdown = weeklyDrawdownPct / 100;
    threshold = weeklyThresholdFrac;
    // Lock new orders — but only flag the bots whose unrealized P&L is
    // dragging the book down (in-profit bots keep their positions).
    affectedBots = Array.from(new Set(losingBots));
  }

  // Suppression: also consider the unrealized P&L as an early-warning
  // trip if the equity history is empty (no peak to compare against).
  if (level === 'none' && history.length === 0 && safePositions.length > 0) {
    const totalPnl = safePositions.reduce((s, p) => s + (typeof p.pnl === 'number' ? p.pnl : 0), 0);
    const totalNotional = safePositions.reduce((s, p) => s + Math.abs(p.notional), 0);
    if (totalNotional > 0) {
      const lossPct = -totalPnl / totalNotional;
      if (lossPct >= dailyThresholdFrac) {
        level = 'daily';
        action = 'flatten_all';
        currentDrawdown = lossPct;
        threshold = dailyThresholdFrac;
        affectedBots = Array.from(new Set(allBots));
      } else if (lossPct >= weeklyThresholdFrac) {
        level = 'weekly';
        action = 'lock_new_orders';
        currentDrawdown = lossPct;
        threshold = weeklyThresholdFrac;
        affectedBots = Array.from(new Set(losingBots));
      }
    }
  }

  return {
    tripped: level !== 'none',
    level,
    currentDrawdown: Math.round(currentDrawdown * 10000) / 10000,
    threshold,
    action,
    affectedBots,
    detail: {
      dailyPeak,
      weeklyPeak,
      currentEquity,
      dailyDrawdownPct: Math.round(dailyDrawdownPct * 100) / 100,
      weeklyDrawdownPct: Math.round(weeklyDrawdownPct * 100) / 100,
    },
  };
}

// ─── In-memory breaker state (for the API reset endpoint) ──────────────────

interface BreakerState {
  lastTrippedAt: string | null;
  lastLevel: BreakerLevel;
  locked: boolean;
  /** Bot IDs that have been manually flattened by the breaker. */
  flattenedBots: Set<string>;
  /** Bot IDs blocked from new entries (weekly lock). */
  lockedBots: Set<string>;
}

const breakerState: BreakerState = {
  lastTrippedAt: null,
  lastLevel: 'none',
  locked: false,
  flattenedBots: new Set(),
  lockedBots: new Set(),
};

/**
 * Returns the current breaker state (for the GET endpoint).
 */
export function getBreakerState(): Omit<BreakerState, 'flattenedBots' | 'lockedBots'> & {
  flattenedBots: string[];
  lockedBots: string[];
} {
  return {
    lastTrippedAt: breakerState.lastTrippedAt,
    lastLevel: breakerState.lastLevel,
    locked: breakerState.locked,
    flattenedBots: Array.from(breakerState.flattenedBots),
    lockedBots: Array.from(breakerState.lockedBots),
  };
}

/**
 * Apply a breaker result to the persistent breaker state. Sets `locked`
 * if the result tripped and updates the flattened/locked bot sets.
 */
export function applyBreakerResult(result: CircuitBreakerResult): void {
  if (result.tripped) {
    breakerState.lastTrippedAt = new Date().toISOString();
    breakerState.lastLevel = result.level;
    breakerState.locked = result.action === 'flatten_all';
    if (result.action === 'flatten_all') {
      for (const botId of result.affectedBots) breakerState.flattenedBots.add(botId);
    } else if (result.action === 'lock_new_orders') {
      for (const botId of result.affectedBots) breakerState.lockedBots.add(botId);
    }
  }
}

/**
 * Manually reset the breaker. Clears the lock + flattened/locked bot sets.
 */
export function resetBreaker(): {
  ok: boolean;
  clearedFlattened: number;
  clearedLocked: number;
} {
  const clearedFlattened = breakerState.flattenedBots.size;
  const clearedLocked = breakerState.lockedBots.size;
  breakerState.lastTrippedAt = null;
  breakerState.lastLevel = 'none';
  breakerState.locked = false;
  breakerState.flattenedBots.clear();
  breakerState.lockedBots.clear();
  return { ok: true, clearedFlattened, clearedLocked };
}

/** Check whether a bot is currently flattened by the breaker. */
export function isBotFlattened(botId: string): boolean {
  return breakerState.flattenedBots.has(botId);
}

/** Check whether a bot is currently locked from new entries. */
export function isBotLocked(botId: string): boolean {
  return breakerState.lockedBots.has(botId);
}

// Silence unused-import warning for ONE_WEEK_MS (reserved for future use).
void ONE_WEEK_MS;
// Silence unused-import warning for parseTs (reserved for future use).
void parseTs;
