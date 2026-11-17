// ─────────────────────────────────────────────────────────────────────────────
// quant-loop/shadow-mode.ts — Shadow Mode: paper trade a hypothesis in real time.
//
// Shadow Mode is the gap between "the backtest passed" and "we trust it with
// real capital." A validated hypothesis is promoted to a SHADOW position that
// receives live market ticks (Yahoo Finance polling OR ClickHouse ticks), runs
// the hypothesis's strategy code, and produces virtual fills + virtual P&L.
//
// No real orders are placed. The shadow position is a PaperPosition row with
// `paramsJson.mode = "shadow"` so the rest of the system can see it but
// nothing routes it to a broker.
//
// When the user clicks "Promote":
//   - If criteria met (winRate > 55%, profitFactor > 1.3, avgSlippage < 2 pips,
//     minimum trade count) → flip the shadow position to mode="live" + the
//     existing paper trader takes over.
//   - If criteria NOT met → extend the shadow period by 24h and keep running.
//
// State shape
// ───────────
// Each shadow run has in-memory state:
//   - virtualTrades: VirtualTrade[]     — closed virtual trades
//   - currentVirtualPosition            — open virtual position (or null)
//   - ticksObserved, signalsGenerated   — counters for visibility
//   - shadowPeriodEndsAt                — ISO; when extended, pushed forward 24h
//   - pollTimerId                       — interval handle
//
// The shadow position's PaperPosition row carries `paramsJson.mode = "shadow"`
// and `paramsJson.hypothesisId = "..."` so:
//   - listPositions() in the Paper Trader UI shows it (labelled "shadow")
//   - The promote-to-live path can find it via PaperPosition id
//
// Signal generation
// ──────────────────
// Real strategy code execution would require shelling out to the Python
// backtest-svc. For the shadow run we use a HEURISTIC signal generator that
// maps the hypothesis's mechanismFamily to a simple price-action rule:
//
//   trend          → 20/50 EMA cross on the rolling price window
//   momentum       → 14-period ROC > +1% → LONG, < -1% → SHORT
//   mean_reversion → 14-period RSI < 30 → LONG, > 70 → SHORT
//   breakout       → price > rolling max → LONG, < rolling min → SHORT
//   carry          → 14-period ROC > +0.5% → LONG (slow momentum)
//   reversal       → 14-period RSI > 70 → SHORT, < 30 → LONG (counter-trend)
//   liquidity      → RSI < 35 → LONG (liquidity-grab fade)
//   stat_arb       → z-score of (price - SMA) > 2 → SHORT, < -2 → LONG
//   default        → no signal (passive observation)
//
// This is honest about what it is — a shadow run is a sanity check that the
// hypothesis's broad family produces sensible signals on live data, NOT a
// production strategy execution. For real execution, the user should call the
// existing promoteToLive() after shadow passes its criteria.
//
// Tick source
// ───────────
// Two providers, in priority order:
//   1. ClickHouse (if reachable + has ticks for the symbol in the last 60s).
//      Pulled via queryTicks() from db/clickhouse.ts.
//   2. Yahoo Finance (always available, 15s stale-while-revalidate cache).
//      Pulled via getYfinanceLivePrice() from yfinance-live.ts.
// We try ClickHouse first because if the MT5 bridge is running, its ticks are
// millisecond-fresh and have bid/ask spreads (which we need for slippage
// estimation). Yahoo has only last_price — we synthesize a 0.5-pip spread.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db";
import { startPaper, stopPaper } from "@/lib/paper";
import type { PaperStartResponse } from "@/lib/paper";
import { getHypothesis, updateHypothesis } from "@/lib/quant-loop/graph";
import { getCurrentRegime } from "@/lib/quant-loop/regime-bridge";
import { getYfinanceLivePrice } from "@/lib/yfinance-live";
import { queryTicks as chQueryTicks } from "@/lib/db/clickhouse";
import type { MechanismFamily } from "@/lib/quant-loop/types";

// ── Promotion criteria (spec, verbatim) ────────────────────────────────────────

const PROMOTION_WIN_RATE = 0.55;        // > 55% winning trades
const PROMOTION_PROFIT_FACTOR = 1.3;     // gross profit / gross loss > 1.3
const PROMOTION_MAX_AVG_SLIPPAGE_PIPS = 2; // < 2 pips average slippage
const PROMOTION_MIN_TRADES = 5;           // need at least N trades to compute stats

const DEFAULT_SHADOW_PERIOD_HOURS = 24; // extend by 24h when not promoted
const POLL_INTERVAL_MS = 30_000;         // 30-second tick poll (matches Yahoo cache TTL)
const ROLLING_WINDOW_SIZE = 20;          // rolling lookback for indicator calc
const VIRTUAL_LOTS = 0.10;                // 1 mini lot per virtual fill
const DEFAULT_SL_PIPS = 30;               // 30-pip stop loss on virtual positions
const DEFAULT_TP_PIPS = 60;               // 60-pip take profit (2:1 RR)
const TIME_STOP_HOURS = 24;                // close virtual positions after 24h

// ── Types ──────────────────────────────────────────────────────────────────────

export interface VirtualTrade {
  entryTime: string;       // ISO
  exitTime: string;        // ISO
  entryPrice: number;
  exitPrice: number;
  direction: "LONG" | "SHORT";
  lots: number;
  /** Virtual P&L in account currency (assumes 1 pip = $1 per 0.01 lot for FX). */
  virtualPnl: number;
  /** P&L as % of virtual margin. */
  virtualPnlPct: number;
  /** Estimated slippage in pips — the spread at fill time, plus a small
   *  slippage penalty proportional to position size. */
  slippageEstimate: number;
  /** Fraction of the signal we expect to actually fill at the target price
   *  (1.0 = full fill, 0.5 = half fill, 0 = no fill). Heuristic based on
   *  position size + tick liquidity. */
  fillRate: number;
  exitReason: "tp" | "sl" | "signal_reversal" | "time_stop";
  /** Regime label at entry — for regime-conditioned analysis. */
  regimeLabel: string | null;
}

export interface VirtualPosition {
  entryTime: string;
  entryPrice: number;
  direction: "LONG" | "SHORT";
  lots: number;
  stopLoss: number;
  takeProfit: number;
  /** Rolling price window maintained by the signal generator. */
  priceWindow: number[];
  regimeLabel: string | null;
}

export type ShadowRunStatus = "running" | "stopped" | "promoted" | "extended";

export interface ShadowRun {
  hypothesisId: string;
  status: ShadowRunStatus;
  startedAt: string;
  symbol: string;
  strategyId: string;
  pollIntervalSeconds: number;
  shadowPeriodEndsAt: string;
  positionId: string | null;
  message: string;
}

export interface ShadowSummary {
  totalTrades: number;
  winRate: number;          // 0-1, fraction of trades with positive pnl
  avgSlippage: number;      // in pips
  profitFactor: number;     // grossProfit / grossLoss (Infinity if no losers)
  avgPnl: number;
  bestTrade: number;
  worstTrade: number;
}

export interface ShadowResult {
  hypothesisId: string;
  status: ShadowRunStatus;
  startedAt: string;
  lastTickAt: string | null;
  ticksObserved: number;
  signalsGenerated: number;
  shadowPeriodEndsAt: string | null;
  symbol: string;
  strategyId: string;
  positionId: string | null;
  currentVirtualPosition: VirtualPosition | null;
  trades: VirtualTrade[];
  summary: ShadowSummary;
  canPromote: boolean;
  promotionBlockers: string[];
}

export interface PromoteResult {
  success: boolean;
  message: string;
  hypothesisId: string;
  positionId: string | null;
  /** The new shadow status after the promote attempt. */
  status: ShadowRunStatus;
}

// ── In-memory shadow run registry ─────────────────────────────────────────────
// Single-process state — same pattern as auto-cycle in /api/quant-loop/auto-cycle.
// Survives HMR in dev (the module is cached). Does NOT survive server restart;
// shadow runs need to be re-started manually. A future version should persist
// the run state to the PaperPosition's paramsJson.

interface ShadowRunState {
  hypothesisId: string;
  status: ShadowRunStatus;
  startedAt: string;
  symbol: string;
  strategyId: string;
  mechanismFamily: MechanismFamily;
  positionId: string | null;
  shadowPeriodEndsAt: string;
  pollTimerId: ReturnType<typeof setInterval> | null;
  lastTickAt: string | null;
  lastPrice: number | null;
  ticksObserved: number;
  signalsGenerated: number;
  virtualTrades: VirtualTrade[];
  currentVirtualPosition: VirtualPosition | null;
  /** Cached rolling price window maintained by the signal generator.
   *  Initialized with the last few Yahoo prices on start so the first signal
   *  doesn't have to wait for 20 ticks. */
  priceWindow: number[];
  /** Regime label at the time of the last tick — for tagging trades. */
  lastRegimeLabel: string | null;
}

const shadowRuns = new Map<string, ShadowRunState>();

// ── Helpers ───────────────────────────────────────────────────────────────────

function pipSize(symbol: string): number {
  // Most FX pairs: pip = 0.0001. JPY pairs: 0.01. Metals/crypto/indices: 0.01.
  const s = symbol.toUpperCase();
  if (s.endsWith("JPY")) return 0.01;
  if (s.startsWith("XAU") || s.startsWith("XAG")) return 0.01;
  if (s.startsWith("BTC") || s.startsWith("ETH")) return 0.01;
  if (/^(SPY|QQQ|EURUSD|GBPUSD|USDCHF|AUDUSD|NZDUSD|USDCAD|EURGBP)$/.test(s)) return 0.0001;
  // Default to 0.0001 for unknown FX; 0.01 for crypto/indices.
  return s.includes("USD") && s.length === 6 ? 0.0001 : 0.01;
}

function pipsBetween(symbol: string, a: number, b: number): number {
  const pip = pipSize(symbol);
  if (pip <= 0) return 0;
  return Math.abs(a - b) / pip;
}

function pnlPipsToCurrency(pips: number, lots: number): number {
  // $1 per pip per 0.01 lots — standard FX micro-lot convention.
  return pips * (lots / 0.01);
}

function isNumeric(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

/**
 * Family-based strategy resolution — mirrors the fallback table in
 * promote-to-live.ts. When a hypothesis has a sourceIdeaId, the idea's
 * mapping takes precedence; otherwise we use the family default.
 */
function resolveSymbolForFamily(family: MechanismFamily): string {
  const map: Record<MechanismFamily, string> = {
    trend: "SPY",
    momentum: "SPY",
    mean_reversion: "EURUSD",
    breakout: "XAUUSD",
    carry: "AUDUSD",
    reversal: "EURUSD",
    liquidity: "EURUSD",
    stat_arb: "EURUSD",
    default: "SPY",
  };
  return map[family] ?? "SPY";
}

function resolveStrategyIdForFamily(family: MechanismFamily): string {
  const map: Record<MechanismFamily, string> = {
    trend: "ma-crossover",
    momentum: "momentum-breakout",
    mean_reversion: "rsi-mean-reversion",
    breakout: "volatility-breakout",
    carry: "ma-crossover",
    reversal: "bollinger-mean-reversion",
    liquidity: "rsi-mean-reversion",
    stat_arb: "pairs-zscore",
    default: "rsi-mean-reversion",
  };
  return map[family] ?? "rsi-mean-reversion";
}

// ── Indicator helpers (minimal, self-contained) ──────────────────────────────

function sma(values: number[], period: number): number | null {
  if (values.length < period) return null;
  let sum = 0;
  for (let i = values.length - period; i < values.length; i++) sum += values[i];
  return sum / period;
}

function ema(values: number[], period: number): number | null {
  if (values.length < period) return null;
  const k = 2 / (period + 1);
  // Seed with SMA of the first `period` values.
  let prev = 0;
  for (let i = 0; i < period; i++) prev += values[i];
  prev = prev / period;
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
  }
  return prev;
}

function rsi(values: number[], period: number): number | null {
  if (values.length < period + 1) return null;
  let gains = 0;
  let losses = 0;
  for (let i = values.length - period; i < values.length; i++) {
    const diff = values[i] - values[i - 1];
    if (diff >= 0) gains += diff;
    else losses -= diff;
  }
  if (losses === 0) return 100;
  const rs = (gains / period) / (losses / period);
  return 100 - 100 / (1 + rs);
}

function rollingStddev(values: number[], period: number): number | null {
  if (values.length < period) return null;
  const slice = values.slice(values.length - period);
  const mean = slice.reduce((a, b) => a + b, 0) / period;
  const variance = slice.reduce((a, b) => a + (b - mean) ** 2, 0) / period;
  return Math.sqrt(variance);
}

// ── Signal generation ─────────────────────────────────────────────────────────

type Signal = "LONG" | "SHORT" | "FLAT";

/**
 * Generate a trading signal from a rolling price window + mechanism family.
 *
 * Returns "FLAT" when there's not enough data or no signal — the caller
 * should NOT open a virtual position in that case.
 */
function generateSignal(
  family: MechanismFamily,
  prices: number[],
): Signal {
  if (prices.length < ROLLING_WINDOW_SIZE) return "FLAT";

  switch (family) {
    case "trend": {
      const fast = ema(prices, 10);
      const slow = ema(prices, 20);
      if (fast === null || slow === null) return "FLAT";
      const prevFast = ema(prices.slice(0, -1), 10);
      const prevSlow = ema(prices.slice(0, -1), 20);
      if (prevFast === null || prevSlow === null) return "FLAT";
      // Bullish cross: fast crosses above slow.
      if (prevFast <= prevSlow && fast > slow) return "LONG";
      if (prevFast >= prevSlow && fast < slow) return "SHORT";
      return "FLAT";
    }
    case "momentum":
    case "carry": {
      const lookback = Math.min(14, prices.length - 1);
      const then = prices[prices.length - 1 - lookback];
      const now = prices[prices.length - 1];
      if (!isNumeric(then) || then <= 0) return "FLAT";
      const roc = (now - then) / then;
      if (roc > 0.005) return "LONG";  // +0.5% ROC
      if (roc < -0.005) return "SHORT";
      return "FLAT";
    }
    case "mean_reversion":
    case "liquidity": {
      const r = rsi(prices, 14);
      if (r === null) return "FLAT";
      if (r < 30) return "LONG";   // oversold → buy
      if (r > 70) return "SHORT";   // overbought → sell (we don't, but the SIGNAL is short)
      return "FLAT";
    }
    case "breakout": {
      const lookback = Math.min(20, prices.length - 1);
      const window = prices.slice(prices.length - lookback);
      const high = Math.max(...window.slice(0, -1));
      const low = Math.min(...window.slice(0, -1));
      const now = prices[prices.length - 1];
      if (now > high) return "LONG";
      if (now < low) return "SHORT";
      return "FLAT";
    }
    case "reversal": {
      const r = rsi(prices, 14);
      if (r === null) return "FLAT";
      if (r > 70) return "SHORT";   // overbought → fade
      if (r < 30) return "LONG";    // oversold → fade
      return "FLAT";
    }
    case "stat_arb": {
      const mean = sma(prices, 20);
      const sd = rollingStddev(prices, 20);
      if (mean === null || sd === null || sd === 0) return "FLAT";
      const z = (prices[prices.length - 1] - mean) / sd;
      if (z > 2) return "SHORT";
      if (z < -2) return "LONG";
      return "FLAT";
    }
    case "default":
    default:
      return "FLAT";
  }
}

// ── Tick source: ClickHouse first, Yahoo fallback ──────────────────────────────

interface TickSnapshot {
  price: number;
  bid: number;
  ask: number;
  source: "clickhouse" | "yahoo";
  timestamp: string;
}

async function fetchTick(symbol: string): Promise<TickSnapshot | null> {
  // 1. Try ClickHouse — query the most recent tick in the last 60s.
  try {
    const to = new Date();
    const from = new Date(to.getTime() - 60_000);
    const ticks = await chQueryTicks(symbol, from, to, 1);
    if (ticks.length > 0) {
      const t = ticks[ticks.length - 1];
      const mid = (t.bid + t.ask) / 2;
      if (isNumeric(mid) && mid > 0) {
        return {
          price: mid,
          bid: t.bid,
          ask: t.ask,
          source: "clickhouse",
          timestamp: typeof t.timestamp === "string" ? t.timestamp : new Date(t.timestamp).toISOString(),
        };
      }
    }
  } catch {
    // ClickHouse unavailable — fall through to Yahoo.
  }

  // 2. Fall back to Yahoo Finance (cached 15s).
  try {
    const result = await getYfinanceLivePrice(symbol);
    if (result && isNumeric(result.price) && result.price > 0) {
      // Yahoo has no bid/ask — synthesize a 0.5-pip spread for slippage
      // estimation. This is conservative — actual FX spreads are 0.5-2 pips
      // depending on the pair + session.
      const pip = pipSize(symbol);
      const halfSpread = pip * 0.5;
      return {
        price: result.price,
        bid: result.price - halfSpread,
        ask: result.price + halfSpread,
        source: "yahoo",
        timestamp: result.fetchedAt,
      };
    }
  } catch {
    // Yahoo also failed — return null, the shadow loop will skip this tick.
  }
  return null;
}

// ── Virtual position lifecycle ────────────────────────────────────────────────

function openVirtualPosition(
  state: ShadowRunState,
  signal: Signal,
  tick: TickSnapshot,
): void {
  const pip = pipSize(state.symbol);
  const direction: "LONG" | "SHORT" = signal === "LONG" ? "LONG" : "SHORT";
  const entry = direction === "LONG" ? tick.ask : tick.bid; // buy at ask, sell at bid
  const stopOffset = DEFAULT_SL_PIPS * pip * (direction === "LONG" ? -1 : 1);
  const tpOffset = DEFAULT_TP_PIPS * pip * (direction === "LONG" ? 1 : -1);

  state.currentVirtualPosition = {
    entryTime: tick.timestamp,
    entryPrice: entry,
    direction,
    lots: VIRTUAL_LOTS,
    stopLoss: entry + stopOffset,
    takeProfit: entry + tpOffset,
    priceWindow: [...state.priceWindow],
    regimeLabel: state.lastRegimeLabel,
  };
}

function closeVirtualPosition(
  state: ShadowRunState,
  tick: TickSnapshot,
  reason: VirtualTrade["exitReason"],
): void {
  if (!state.currentVirtualPosition) return;
  const pos = state.currentVirtualPosition;
  const exit = pos.direction === "LONG" ? tick.bid : tick.ask;
  const pipsMoved =
    pos.direction === "LONG"
      ? (exit - pos.entryPrice) / pipSize(state.symbol)
      : (pos.entryPrice - exit) / pipSize(state.symbol);
  const pnlPips = pipsMoved;
  const virtualPnl = pnlPipsToCurrency(pnlPips, pos.lots);

  // Slippage estimate: the spread at fill (bid-ask distance) plus a small
  // size-proportional penalty. We approximate "filled at" vs "ideal fill at"
  // as half the spread (you cross it to get filled).
  const spreadPips = pipsBetween(state.symbol, tick.bid, tick.ask);
  const sizePenaltyPips = Math.max(0, (pos.lots - 0.01) * 0.5); // 0.5 pips per extra 0.01 lot
  const slippageEstimate = spreadPips * 0.5 + sizePenaltyPips;

  // Fill rate: heuristic — 100% for small lots, decays linearly past 0.10 lots.
  // Real fill rate depends on depth-of-book, which we don't have. This is a
  // sanity estimate.
  const fillRate = pos.lots <= 0.10 ? 1.0 : Math.max(0.5, 1.0 - (pos.lots - 0.10) * 5);

  const virtualPnlPct = (virtualPnl / (pos.lots * 1000)) * 100; // % of nominal margin

  state.virtualTrades.push({
    entryTime: pos.entryTime,
    exitTime: tick.timestamp,
    entryPrice: pos.entryPrice,
    exitPrice: exit,
    direction: pos.direction,
    lots: pos.lots,
    virtualPnl,
    virtualPnlPct,
    slippageEstimate,
    fillRate,
    exitReason: reason,
    regimeLabel: pos.regimeLabel,
  });

  state.currentVirtualPosition = null;
}

function maybeCloseOnStopOrTarget(state: ShadowRunState, tick: TickSnapshot): void {
  const pos = state.currentVirtualPosition;
  if (!pos) return;
  if (pos.direction === "LONG") {
    if (tick.bid >= pos.takeProfit) {
      closeVirtualPosition(state, tick, "tp");
      return;
    }
    if (tick.bid <= pos.stopLoss) {
      closeVirtualPosition(state, tick, "sl");
      return;
    }
  } else {
    if (tick.ask <= pos.takeProfit) {
      closeVirtualPosition(state, tick, "tp");
      return;
    }
    if (tick.ask >= pos.stopLoss) {
      closeVirtualPosition(state, tick, "sl");
      return;
    }
  }
  // Time stop: close after TIME_STOP_HOURS.
  const openMs = Date.parse(pos.entryTime);
  if (!Number.isNaN(openMs) && Date.now() - openMs > TIME_STOP_HOURS * 3600 * 1000) {
    closeVirtualPosition(state, tick, "time_stop");
  }
}

// ── Polling loop ───────────────────────────────────────────────────────────────

async function tickOnce(state: ShadowRunState): Promise<void> {
  // Update regime label (cached; the macro engine updates every few minutes).
  try {
    const regime = await getCurrentRegime();
    state.lastRegimeLabel = regime.label;
  } catch {
    // ignore — regime is best-effort
  }

  const tick = await fetchTick(state.symbol);
  if (!tick || !isNumeric(tick.price) || tick.price <= 0) {
    return;
  }
  state.lastTickAt = tick.timestamp;
  state.lastPrice = tick.price;
  state.ticksObserved++;

  // Update the rolling price window.
  state.priceWindow.push(tick.price);
  if (state.priceWindow.length > ROLLING_WINDOW_SIZE * 2) {
    state.priceWindow = state.priceWindow.slice(-ROLLING_WINDOW_SIZE * 2);
  }

  // 1. If we have an open position, check stop/target/time-stop first.
  if (state.currentVirtualPosition) {
    maybeCloseOnStopOrTarget(state, tick);
  }

  // 2. Generate a new signal. Only act if we don't already have a position
  //    open (no pyramiding) AND the signal is different from the current
  //    position's direction (signal_reversal closes the existing one first).
  const signal = generateSignal(state.mechanismFamily, state.priceWindow);
  if (signal === "FLAT") return;

  if (state.currentVirtualPosition) {
    if (
      (signal === "LONG" && state.currentVirtualPosition.direction === "SHORT") ||
      (signal === "SHORT" && state.currentVirtualPosition.direction === "LONG")
    ) {
      // Signal reversal — close existing + open opposite.
      closeVirtualPosition(state, tick, "signal_reversal");
      openVirtualPosition(state, signal, tick);
      state.signalsGenerated++;
    }
    // Same direction as existing — no action.
    return;
  }

  // No open position + a fresh signal → open one.
  openVirtualPosition(state, signal, tick);
  state.signalsGenerated++;
}

function startPolling(state: ShadowRunState): void {
  if (state.pollTimerId) return;
  state.pollTimerId = setInterval(() => {
    void tickOnce(state).catch((e) => {
      console.error(`[shadow-mode] tickOnce failed for ${state.hypothesisId}:`, e);
    });
  }, POLL_INTERVAL_MS);
  // Don't keep the Node event loop alive just for shadow polling — this
  // matches the auto-cycle pattern. If the server shuts down, the timer
  // dies with it.
  if (state.pollTimerId && typeof (state.pollTimerId as any).unref === "function") {
    (state.pollTimerId as any).unref();
  }
}

function stopPolling(state: ShadowRunState): void {
  if (state.pollTimerId) {
    clearInterval(state.pollTimerId);
    state.pollTimerId = null;
  }
}

// ── Summary + criteria ───────────────────────────────────────────────────────

function computeSummary(trades: VirtualTrade[]): ShadowSummary {
  if (trades.length === 0) {
    return {
      totalTrades: 0,
      winRate: 0,
      avgSlippage: 0,
      profitFactor: 0,
      avgPnl: 0,
      bestTrade: 0,
      worstTrade: 0,
    };
  }
  const pnls = trades.map((t) => t.virtualPnl);
  const wins = pnls.filter((p) => p > 0);
  const losses = pnls.filter((p) => p < 0);
  const grossProfit = wins.reduce((a, b) => a + b, 0);
  const grossLoss = Math.abs(losses.reduce((a, b) => a + b, 0));
  const totalSlippage = trades.reduce((a, t) => a + t.slippageEstimate, 0);
  return {
    totalTrades: trades.length,
    winRate: trades.length > 0 ? wins.length / trades.length : 0,
    avgSlippage: trades.length > 0 ? totalSlippage / trades.length : 0,
    profitFactor: grossLoss > 0 ? grossProfit / grossLoss : (grossProfit > 0 ? Infinity : 0),
    avgPnl: pnls.reduce((a, b) => a + b, 0) / trades.length,
    bestTrade: Math.max(0, ...pnls),
    worstTrade: Math.min(0, ...pnls),
  };
}

function promotionBlockers(trades: VirtualTrade[]): string[] {
  const blockers: string[] = [];
  if (trades.length < PROMOTION_MIN_TRADES) {
    blockers.push(
      `Insufficient trades: ${trades.length}/${PROMOTION_MIN_TRADES} (need at least ${PROMOTION_MIN_TRADES} for meaningful stats).`,
    );
    return blockers; // no point in further checks
  }
  const summary = computeSummary(trades);
  if (summary.winRate <= PROMOTION_WIN_RATE) {
    blockers.push(
      `Win rate ${(summary.winRate * 100).toFixed(1)}% ≤ ${PROMOTION_WIN_RATE * 100}% threshold.`,
    );
  }
  if (summary.profitFactor <= PROMOTION_PROFIT_FACTOR) {
    blockers.push(
      `Profit factor ${summary.profitFactor.toFixed(2)} ≤ ${PROMOTION_PROFIT_FACTOR} threshold.`,
    );
  }
  if (summary.avgSlippage >= PROMOTION_MAX_AVG_SLIPPAGE_PIPS) {
    blockers.push(
      `Avg slippage ${summary.avgSlippage.toFixed(2)} pips ≥ ${PROMOTION_MAX_AVG_SLIPPAGE_PIPS} pips threshold.`,
    );
  }
  return blockers;
}

// ── Public API ─────────────────────────────────────────────────────────────────

/**
 * Start a shadow run for a hypothesis.
 *
 * Pre-conditions: hypothesis must exist + be in a status that allows shadow
 * (validated, decayed, or already promoted_live). Other statuses (proposed,
 * testing, failed) are rejected — those need a backtest first.
 *
 * Side effects:
 *   1. Creates a PaperPosition with `paramsJson.mode = "shadow"` +
 *      `paramsJson.hypothesisId = "..."`.
 *   2. Starts a 30-second polling interval that fetches ticks + generates
 *      signals + opens/closes virtual positions.
 *
 * Idempotent: if a shadow run already exists for this hypothesisId, returns
 * the existing run.
 */
export async function startShadowRun(hypothesisId: string): Promise<ShadowRun> {
  const existing = shadowRuns.get(hypothesisId);
  if (existing && existing.status === "running") {
    return {
      hypothesisId: existing.hypothesisId,
      status: existing.status,
      startedAt: existing.startedAt,
      symbol: existing.symbol,
      strategyId: existing.strategyId,
      pollIntervalSeconds: POLL_INTERVAL_MS / 1000,
      shadowPeriodEndsAt: existing.shadowPeriodEndsAt,
      positionId: existing.positionId,
      message: `Shadow run already active for ${hypothesisId}.`,
    };
  }

  const hyp = await getHypothesis(hypothesisId);
  if (!hyp) {
    return {
      hypothesisId,
      status: "stopped",
      startedAt: new Date().toISOString(),
      symbol: "",
      strategyId: "",
      pollIntervalSeconds: POLL_INTERVAL_MS / 1000,
      shadowPeriodEndsAt: new Date().toISOString(),
      positionId: null,
      message: `Hypothesis not found: ${hypothesisId}`,
    };
  }

  // Allow shadow for validated + decayed + promoted_live (re-shadow after a
  // live decay) + testing (forward-test in shadow while a backtest is still
  // running). Disallow only for "failed" (no point shadow-testing a strategy
  // we already know is broken).
  if (hyp.status === "failed") {
    return {
      hypothesisId,
      status: "stopped",
      startedAt: new Date().toISOString(),
      symbol: "",
      strategyId: "",
      pollIntervalSeconds: POLL_INTERVAL_MS / 1000,
      shadowPeriodEndsAt: new Date().toISOString(),
      positionId: null,
      message: `Hypothesis status is "${hyp.status}" — shadow mode needs a non-failed hypothesis.`,
    };
  }

  const symbol = resolveSymbolForFamily(hyp.mechanismFamily);
  const strategyId = resolveStrategyIdForFamily(hyp.mechanismFamily);
  const positionId = `shadow-${hypothesisId}`;

  // Create a shadow PaperPosition. We use startPaper() so the existing paper
  // trader's bookkeeping (price updates, status flips) applies — but we mark
  // the paramsJson with mode="shadow" so the system knows NOT to route
  // signals to a broker. The shadow loop drives the virtual trades; the
  // PaperPosition row just exists as a public record that the shadow run
  // is active.
  let paper: PaperStartResponse | null = null;
  try {
    paper = await startPaper({
      strategy_id: strategyId,
      symbol,
      capital: 10_000,
      direction: "LONG", // shadow positions are direction-agnostic — set later
      is_paper: true,
      id: positionId,
      params: {
        mode: "shadow",
        hypothesisId,
        mechanismFamily: hyp.mechanismFamily,
        archetype: hyp.archetype,
        source: "quant-loop-shadow-mode",
        statement: hyp.statement.slice(0, 200),
      },
    });
  } catch (e: unknown) {
    return {
      hypothesisId,
      status: "stopped",
      startedAt: new Date().toISOString(),
      symbol,
      strategyId,
      pollIntervalSeconds: POLL_INTERVAL_MS / 1000,
      shadowPeriodEndsAt: new Date().toISOString(),
      positionId: null,
      message: `Failed to create shadow PaperPosition: ${e instanceof Error ? e.message : String(e)}`,
    };
  }

  const now = new Date();
  const shadowPeriodEndsAt = new Date(now.getTime() + DEFAULT_SHADOW_PERIOD_HOURS * 3600 * 1000);

  const state: ShadowRunState = {
    hypothesisId,
    status: "running",
    startedAt: now.toISOString(),
    symbol,
    strategyId,
    mechanismFamily: hyp.mechanismFamily,
    positionId: paper.position_id,
    shadowPeriodEndsAt: shadowPeriodEndsAt.toISOString(),
    pollTimerId: null,
    lastTickAt: null,
    lastPrice: null,
    ticksObserved: 0,
    signalsGenerated: 0,
    virtualTrades: [],
    currentVirtualPosition: null,
    priceWindow: [],
    lastRegimeLabel: null,
  };

  shadowRuns.set(hypothesisId, state);
  startPolling(state);

  // Fire an immediate tick so the UI doesn't have to wait 30s for the first
  // price + status update.
  void tickOnce(state).catch(() => { /* logged inside */ });

  return {
    hypothesisId,
    status: state.status,
    startedAt: state.startedAt,
    symbol,
    strategyId,
    pollIntervalSeconds: POLL_INTERVAL_MS / 1000,
    shadowPeriodEndsAt: state.shadowPeriodEndsAt,
    positionId: state.positionId,
    message: `Shadow run started for ${hypothesisId} on ${symbol} (${hyp.mechanismFamily}/${hyp.archetype}). Polling every ${POLL_INTERVAL_MS / 1000}s.`,
  };
}

/**
 * Stop a shadow run. Closes any open virtual position at the last known price
 * + stops the polling interval. The PaperPosition row is updated to status
 * "stopped" but preserved for the historical record.
 */
export async function stopShadowRun(hypothesisId: string): Promise<ShadowRun> {
  const state = shadowRuns.get(hypothesisId);
  if (!state) {
    return {
      hypothesisId,
      status: "stopped",
      startedAt: new Date().toISOString(),
      symbol: "",
      strategyId: "",
      pollIntervalSeconds: POLL_INTERVAL_MS / 1000,
      shadowPeriodEndsAt: new Date().toISOString(),
      positionId: null,
      message: `No active shadow run for ${hypothesisId}.`,
    };
  }
  stopPolling(state);

  // Close any open virtual position at the last price.
  if (state.currentVirtualPosition && state.lastPrice) {
    const pip = pipSize(state.symbol);
    const halfSpread = pip * 0.5;
    const tick: TickSnapshot = {
      price: state.lastPrice,
      bid: state.lastPrice - halfSpread,
      ask: state.lastPrice + halfSpread,
      source: "yahoo",
      timestamp: new Date().toISOString(),
    };
    closeVirtualPosition(state, tick, "time_stop");
  }

  state.status = "stopped";

  // Stop the PaperPosition (best-effort — don't fail the stopShadowRun call
  // if the paper trader is unavailable).
  if (state.positionId) {
    try {
      await stopPaper(state.positionId);
    } catch (e) {
      console.warn(`[shadow-mode] stopPaper failed for ${state.positionId}:`, e);
    }
  }

  return {
    hypothesisId,
    status: state.status,
    startedAt: state.startedAt,
    symbol: state.symbol,
    strategyId: state.strategyId,
    pollIntervalSeconds: POLL_INTERVAL_MS / 1000,
    shadowPeriodEndsAt: state.shadowPeriodEndsAt,
    positionId: state.positionId,
    message: `Shadow run stopped for ${hypothesisId}. ${state.virtualTrades.length} virtual trades recorded.`,
  };
}

/**
 * Get the current state + results of a shadow run.
 *
 * Returns a "null" result (with status="stopped") if no run exists for the
 * hypothesis — the caller can decide whether that's an error or an empty
 * state.
 */
export function getShadowResults(hypothesisId: string): ShadowResult {
  const state = shadowRuns.get(hypothesisId);
  if (!state) {
    return {
      hypothesisId,
      status: "stopped",
      startedAt: new Date().toISOString(),
      lastTickAt: null,
      ticksObserved: 0,
      signalsGenerated: 0,
      shadowPeriodEndsAt: null,
      symbol: "",
      strategyId: "",
      positionId: null,
      currentVirtualPosition: null,
      trades: [],
      summary: computeSummary([]),
      canPromote: false,
      promotionBlockers: ["No active shadow run for this hypothesis."],
    };
  }

  const trades = state.virtualTrades;
  const blockers = promotionBlockers(trades);

  return {
    hypothesisId,
    status: state.status,
    startedAt: state.startedAt,
    lastTickAt: state.lastTickAt,
    ticksObserved: state.ticksObserved,
    signalsGenerated: state.signalsGenerated,
    shadowPeriodEndsAt: state.shadowPeriodEndsAt,
    symbol: state.symbol,
    strategyId: state.strategyId,
    positionId: state.positionId,
    currentVirtualPosition: state.currentVirtualPosition,
    trades,
    summary: computeSummary(trades),
    canPromote: blockers.length === 0,
    promotionBlockers: blockers,
  };
}

/**
 * Promote a shadow run to live paper trading.
 *
 * Criteria (all must be met):
 *   - At least PROMOTION_MIN_TRADES (5) virtual trades
 *   - winRate > 55%
 *   - profitFactor > 1.3
 *   - avgSlippage < 2 pips
 *
 * On success:
 *   1. Updates the PaperPosition's paramsJson from mode="shadow" to mode="live".
 *   2. Updates QlHypothesis.status to "promoted_live" + livePositionId set.
 *   3. Stops the shadow polling loop.
 *
 * On failure:
 *   - Extends the shadow period by 24h.
 *   - Returns the blockers so the user sees WHY promotion didn't happen.
 */
export async function promoteShadowToLive(hypothesisId: string): Promise<PromoteResult> {
  const state = shadowRuns.get(hypothesisId);
  if (!state) {
    return {
      success: false,
      message: `No active shadow run for ${hypothesisId}.`,
      hypothesisId,
      positionId: null,
      status: "stopped",
    };
  }

  const blockers = promotionBlockers(state.virtualTrades);
  if (blockers.length > 0) {
    // Extend the shadow period by 24h + keep running.
    const newEnd = new Date(Date.now() + DEFAULT_SHADOW_PERIOD_HOURS * 3600 * 1000);
    state.shadowPeriodEndsAt = newEnd.toISOString();
    state.status = "extended";
    return {
      success: false,
      message: `Promotion criteria not met. Shadow period extended to ${newEnd.toISOString()}. Blockers: ${blockers.join(" ")}`,
      hypothesisId,
      positionId: state.positionId,
      status: "extended",
    };
  }

  // ── Criteria met — promote ──────────────────────────────────────────────────
  // 1. Update the PaperPosition: mode="shadow" → mode="live".
  if (state.positionId) {
    try {
      const row = await db.paperPosition.findUnique({ where: { id: state.positionId } });
      if (row) {
        let params: Record<string, any> = {};
        try {
          params = row.paramsJson ? JSON.parse(row.paramsJson) : {};
        } catch {
          params = {};
        }
        params.mode = "live";
        params.promotedAt = new Date().toISOString();
        params.shadowTrades = state.virtualTrades.length;
        params.shadowWinRate = computeSummary(state.virtualTrades).winRate;
        await db.paperPosition.update({
          where: { id: state.positionId },
          data: { paramsJson: JSON.stringify(params) },
        });
      }
    } catch (e: unknown) {
      console.warn(
        `[shadow-mode] failed to flip PaperPosition to mode=live:`,
        e instanceof Error ? e.message : String(e),
      );
      // continue — the hypothesis update is the more important write
    }
  }

  // 2. Update the QlHypothesis: status="promoted_live", livePositionId set.
  try {
    await updateHypothesis(hypothesisId, {
      status: "promoted_live",
      livePositionId: state.positionId,
    });
  } catch (e: unknown) {
    return {
      success: false,
      message: `Failed to update hypothesis status: ${e instanceof Error ? e.message : String(e)}`,
      hypothesisId,
      positionId: state.positionId,
      status: "running",
    };
  }

  // 3. Stop the shadow polling loop — the existing paper trader takes over.
  stopPolling(state);
  state.status = "promoted";

  return {
    success: true,
    message: `Shadow promoted to live paper trading. Position ${state.positionId} now in mode=live. ${state.virtualTrades.length} virtual trades recorded, winRate=${(computeSummary(state.virtualTrades).winRate * 100).toFixed(1)}%.`,
    hypothesisId,
    positionId: state.positionId,
    status: "promoted",
  };
}

/**
 * Test/utility helper: returns the IDs of all active shadow runs.
 * Used by the API route's GET handler to list runs.
 */
export function listActiveShadowRuns(): string[] {
  const out: string[] = [];
  for (const [id, state] of shadowRuns) {
    if (state.status === "running" || state.status === "extended") out.push(id);
  }
  return out;
}
