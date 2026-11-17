// ─── ICT Analytics Tracker v3.5 — TypeScript port (Paper Trading Edition) ─
//
// Faithful port of `analytics_tracker.py` (1060 lines). The Python original
// simulates a $10,000 paper-trading account, computes per-strategy returns,
// picks a "Best Trade" via composite scoring, and renders TradingView-style
// charts via matplotlib.
//
// In our TS port:
//   • matplotlib is replaced with two pure-TS helpers:
//       - buildChartData() → returns JSON `{ labels, equity, trades }` that
//         the frontend renders with Recharts.
//       - buildSvgChart()  → returns an SVG string fallback (line + rects,
//         TradingView-ish colors).
//   • Trade + daily-equity state is persisted in Prisma (QmAnalyticsTrade,
//     QmAnalyticsDaily).
//   • numpy.random is replaced with a seeded Mulberry32 PRNG.
//   • The TradingView color scheme constants (TV_COLORS) are preserved.
//   • `recordDailyEquity()` is the helper the Quant Mind engine calls at the
//     end of `runFullPipeline()` so the paper account snapshots update.
//
// This module lives under `quant-mind` because it tracks ideas/strategies
// extracted from the Quant Mind feed — NOT the macro engine's pairs.

import { db } from "@/lib/db";

// ─── Configuration (Python lines 30-66) ────────────────────────────────────

export const PAPER_ACCOUNT_BALANCE = 10_000.0;
export const PAPER_RISK_PER_TRADE = 0.02; // 2% risk per trade
export const PAPER_DEFAULT_WIN_RATE = 0.6; // 60% default WR

export const BACKTEST_BENCHMARKS: Record<
  string,
  { wr: number; trades: number; pf: number }
> = {
  "OTE Fibonacci Entry": { wr: 65.1, trades: 152, pf: 1.27 },
  "Premium/Discount Fade": { wr: 59.3, trades: 344, pf: 4.63 },
  "London KZ Reversal": { wr: 55.2, trades: 831, pf: 1.85 },
  "NY KZ Continuation": { wr: 53.8, trades: 412, pf: 1.42 },
  "Silver Bullet": { wr: 52.1, trades: 198, pf: 1.35 },
};

// TradingView color scheme (Python TV_COLORS dict, lines 42-51).
export const TV_COLORS = {
  background: "#ffffff",
  grid: "#e0e0e0",
  text: "#333333",
  bull: "#0ecb81",
  bear: "#f6465d",
  entry: "#ffd700",
  sl: "#ff4444",
  tp: "#00b300",
} as const;

// TradingView DARK palette — used by `generate_trade_chart` in Python.
export const TV_DARK = {
  bg: "#131722",
  bg_panel: "#1e222d",
  grid: "#363c4d",
  grid_light: "#2d3139",
  text: "#d1d5db",
  text_muted: "#9ca3af",
  text_dim: "#6b7280",
  bullish: "#26a69a",
  bearish: "#ef5350",
  entry: "#ff9800",
  accent: "#2962ff",
  tp1: "#26a69a",
  tp2: "#00bcd4",
  tp3: "#7c4dff",
} as const;

// ─── Timezone helpers ──────────────────────────────────────────────────────
//
// Python uses `ZoneInfo("America/New_York")`. JS Date doesn't have native TZ
// support, but we can format with Intl.DateTimeFormat with the timeZone option.

const NY_TZ = "America/New_York";

function nowNy(): Date {
  return new Date();
}

function fmtNyDate(d: Date = new Date()): string {
  // YYYY-MM-DD in NY tz
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: NY_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return fmt.format(d);
}

function fmtNyDateTime(d: Date = new Date()): string {
  // "MMM dd, YYYY · HH:MM"
  const datePart = new Intl.DateTimeFormat("en-US", {
    timeZone: NY_TZ,
    month: "short",
    day: "2-digit",
    year: "numeric",
  }).format(d);
  const timePart = new Intl.DateTimeFormat("en-US", {
    timeZone: NY_TZ,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
  return `${datePart} · ${timePart}`;
}

function fmtNyTimeHm(d: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: NY_TZ,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
}

function nyWeekStart(d: Date = new Date()): string {
  // Python: now - timedelta(days=now.weekday()) → Monday of this week.
  // weekday(): Monday=0..Sunday=6
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: NY_TZ,
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  void fmt.format(d); // sanity (also forces Intl warm-up)
  // Get the day-of-week in NY tz via a fresh format
  const wdStr = new Intl.DateTimeFormat("en-US", {
    timeZone: NY_TZ,
    weekday: "short",
  }).format(d);
  const wdMap: Record<string, number> = {
    Sun: 6,
    Mon: 0,
    Tue: 1,
    Wed: 2,
    Thu: 3,
    Fri: 4,
    Sat: 5,
  };
  const offset = wdMap[wdStr] ?? 0;
  const monday = new Date(d.getTime() - offset * 24 * 60 * 60 * 1000);
  return fmtNyDate(monday);
}

// ─── Seeded PRNG (replaces numpy.random) ──────────────────────────────────
//
// Mulberry32 — fast, deterministic, no deps. Python uses
// `np.random.seed(int(timestamp.timestamp()) % 10000)` so we mirror that
// seeding scheme for parity.

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seedFromTimestamp(d: Date): number {
  return Math.floor(d.getTime() / 1000) % 10000;
}

// Box-Muller transform — produces a normal(0,1) sample from two uniforms.
// Replaces `np.random.normal(mu, sigma)`.
function randn(rng: () => number): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

// ─── Types ─────────────────────────────────────────────────────────────────

export interface PaperTradeSignal {
  strategy?: string;
  symbol?: string;
  direction?: "LONG" | "SHORT";
  entry?: number;
  sl?: number;
  confidence?: number;
  trade_score?: number;
  timestamp?: string;
}

export interface PaperTrade {
  strategy: string;
  symbol: string;
  direction: "LONG" | "SHORT";
  entry: number;
  sl: number;
  tp1: number;
  tp2: number;
  tp3: number;
  confidence: number;
  trade_score: number;
  timestamp: string; // ISO
  risk_pips: number;
  risk_amount: number;
  position_size: number;
  win_rate: number;
  is_winner: boolean;
  pnl_r: number;
  exit_price: number;
  pnl_dollar: number;
}

export interface StrategyStats {
  total_trades: number;
  wins: number;
  losses: number;
  total_pnl_r: number;
  total_pnl_dollar: number;
  win_rate: number;
  profit_factor: number;
  best_trade_r: number;
  worst_trade_r: number;
}

export interface DailyEquityPoint {
  date: string;
  equity: number;
}

export interface ChartTradePoint {
  time: string;
  entry: number;
  sl: number;
  tp: number;
  direction: "LONG" | "SHORT";
  instrument: string;
}

export interface ChartData {
  labels: string[];
  equity: number[];
  trades: ChartTradePoint[];
}

export interface AnalyticsTradeRow {
  id: string;
  strategyId: string | null;
  strategyName: string;
  instrument: string;
  direction: "LONG" | "SHORT";
  entryTime: string;
  entryPrice: number;
  exitTime: string | null;
  exitPrice: number | null;
  stopLoss: number | null;
  takeProfit: number | null;
  rMultiple: number | null;
  status: "open" | "closed";
  returnPct: number | null;
  compositeScore: number | null;
  notes: string | null;
  createdAt: string;
}

// ─── PaperTrade factory (port of Python PaperTrade.__init__) ─────────────

export function makePaperTrade(signal: PaperTradeSignal): PaperTrade {
  const strategy = signal.strategy || "Unknown";
  const symbol = signal.symbol || "UNKNOWN";
  const direction = (signal.direction || "LONG").toUpperCase() as "LONG" | "SHORT";
  const entry = signal.entry ?? 0;
  const sl = signal.sl ?? 0;
  const confidence = signal.confidence ?? 0;
  const tradeScore = signal.trade_score ?? 0;
  const timestamp = signal.timestamp || nowNy().toISOString();

  const riskPips = sl ? Math.abs(entry - sl) : 0;

  let tp1: number;
  let tp2: number;
  let tp3: number;
  if (direction === "LONG") {
    tp1 = entry + riskPips * 2;
    tp2 = entry + riskPips * 3;
    tp3 = entry + riskPips * 5;
  } else {
    tp1 = entry - riskPips * 2;
    tp2 = entry - riskPips * 3;
    tp3 = entry - riskPips * 5;
  }

  // Position sizing (2% risk)
  const riskAmount = PAPER_ACCOUNT_BALANCE * PAPER_RISK_PER_TRADE;
  const positionSize = riskPips > 0 ? riskAmount / riskPips : 0;

  // Simulate outcome (based on backtest WR for this strategy)
  const benchmark = BACKTEST_BENCHMARKS[strategy] || {
    wr: PAPER_DEFAULT_WIN_RATE * 100,
    trades: 0,
    pf: 0,
  };
  const winRate = benchmark.wr;

  const tsDate = new Date(timestamp);
  const rng = mulberry32(seedFromTimestamp(tsDate));
  const isWinner = rng() < winRate / 100;

  let pnlR: number;
  let exitPrice: number;
  if (isWinner) {
    pnlR = 2.0;
    exitPrice = tp1;
  } else {
    pnlR = -1.0;
    exitPrice = sl;
  }
  const pnlDollar = pnlR * riskAmount;

  return {
    strategy,
    symbol,
    direction,
    entry,
    sl,
    tp1,
    tp2,
    tp3,
    confidence,
    trade_score: tradeScore,
    timestamp,
    risk_pips: riskPips,
    risk_amount: riskAmount,
    position_size: positionSize,
    win_rate: winRate,
    is_winner: isWinner,
    pnl_r: pnlR,
    exit_price: exitPrice,
    pnl_dollar: pnlDollar,
  };
}

// ─── ICTAnalyticsTracker (main class) ──────────────────────────────────────

export class ICTAnalyticsTracker {
  /**
   * Composite trade score: 40% conf + 30% timing + 20% confluence + 10% R:R.
   * Mirrors Python `_calculate_trade_score` (lines 323-334).
   */
  static calculateTradeScore(signal: {
    confidence?: number;
    is_optimal?: boolean;
    confluence_items?: unknown[];
  }): number {
    const confidence = (signal.confidence ?? 0) * 40;
    const timing = signal.is_optimal ? 30 : 10;
    const confluence = Math.min((signal.confluence_items?.length ?? 0) * 5, 20);
    const rr = 10; // base 10 points
    return confidence + timing + confluence + rr;
  }

  /**
   * Persist a paper trade to the DB. Mirrors `StrategyReturnsTracker.add_trade`.
   */
  static async addTrade(
    trade: PaperTrade,
    opts: { strategyId?: string; notes?: string } = {}
  ): Promise<string> {
    try {
      const row = await db.qmAnalyticsTrade.create({
        data: {
          strategyId: opts.strategyId ?? null,
          strategyName: trade.strategy,
          instrument: trade.symbol,
          direction: trade.direction,
          entryTime: new Date(trade.timestamp),
          entryPrice: trade.entry,
          exitTime: new Date(trade.timestamp),
          exitPrice: trade.exit_price,
          stopLoss: trade.sl || null,
          takeProfit: trade.tp2 || null,
          rMultiple: trade.pnl_r,
          status: "closed",
          returnPct:
            trade.entry > 0
              ? ((trade.exit_price - trade.entry) / trade.entry) *
                (trade.direction === "LONG" ? 100 : -100)
              : null,
          compositeScore: trade.trade_score,
          notes: opts.notes ?? null,
        },
      });
      return row.id;
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error(`[ANALYTICS] addTrade failed: ${msg}`);
      return "";
    }
  }

  /**
   * Log a new signal + create paper trade. Mirrors `ICTAnalyticsTracker.log_signal`
   * (Python lines 260-321). Returns the persisted signal dict.
   */
  static async logSignal(args: {
    strategy: string;
    symbol: string;
    direction: "LONG" | "SHORT";
    entry: number;
    sl: number;
    confidence: number;
    timingInfo:
      | { timing_info?: string; is_optimal?: boolean }
      | string;
    confluence?: string[];
    strategyId?: string;
  }): Promise<{
    timestamp: string;
    strategy: string;
    symbol: string;
    direction: "LONG" | "SHORT";
    entry: number;
    sl: number;
    confidence: number;
    timing_info: string;
    is_optimal: boolean;
    confluence_items: string[];
    trade_score: number;
    paper_trade: Pick<
      PaperTrade,
      "pnl_r" | "pnl_dollar" | "is_winner" | "exit_price"
    >;
    tradeId?: string;
  }> {
    const timestamp = nowNy().toISOString();

    let timingStr: string;
    let isOptimal: boolean;
    if (typeof args.timingInfo === "string") {
      timingStr = args.timingInfo;
      isOptimal = args.timingInfo.toUpperCase().includes("OPTIMAL");
    } else {
      timingStr = args.timingInfo.timing_info || "N/A";
      isOptimal = Boolean(args.timingInfo.is_optimal);
    }

    const score = ICTAnalyticsTracker.calculateTradeScore({
      confidence: args.confidence,
      is_optimal: isOptimal,
      confluence_items: args.confluence || [],
    });

    const signal = {
      timestamp,
      strategy: args.strategy,
      symbol: args.symbol,
      direction: args.direction,
      entry: args.entry,
      sl: args.sl,
      confidence: args.confidence,
      timing_info: timingStr,
      is_optimal: isOptimal,
      confluence_items: args.confluence || [],
      trade_score: score,
    };

    const paperTrade = makePaperTrade(signal);
    const tradeId = await ICTAnalyticsTracker.addTrade(paperTrade, {
      strategyId: args.strategyId,
      notes: timingStr,
    });

    return {
      ...signal,
      paper_trade: {
        pnl_r: paperTrade.pnl_r,
        pnl_dollar: paperTrade.pnl_dollar,
        is_winner: paperTrade.is_winner,
        exit_price: paperTrade.exit_price,
      },
      tradeId,
    };
  }

  /**
   * Load all trades (open + closed). Mirrors `StrategyReturnsTracker.trades`.
   */
  static async loadTrades(): Promise<AnalyticsTradeRow[]> {
    try {
      const rows = await db.qmAnalyticsTrade.findMany({
        orderBy: { entryTime: "asc" },
      });
      return rows.map((r) => ({
        id: r.id,
        strategyId: r.strategyId,
        strategyName: r.strategyName,
        instrument: r.instrument,
        direction: (r.direction.toUpperCase() === "SHORT" ? "SHORT" : "LONG"),
        entryTime: r.entryTime.toISOString(),
        entryPrice: r.entryPrice,
        exitTime: r.exitTime ? r.exitTime.toISOString() : null,
        exitPrice: r.exitPrice,
        stopLoss: r.stopLoss,
        takeProfit: r.takeProfit,
        rMultiple: r.rMultiple,
        status: (r.status === "open" ? "open" : "closed"),
        returnPct: r.returnPct,
        compositeScore: r.compositeScore,
        notes: r.notes,
        createdAt: r.createdAt.toISOString(),
      }));
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error(`[ANALYTICS] loadTrades failed: ${msg}`);
      return [];
    }
  }

  /**
   * Per-strategy returns stats. Mirrors `StrategyReturnsTracker.get_strategy_stats`
   * (Python lines 163-200).
   */
  static async getStrategyStats(): Promise<Record<string, StrategyStats>> {
    const trades = await ICTAnalyticsTracker.loadTrades();
    const stats: Record<string, StrategyStats> = {};

    function ensure(strat: string): StrategyStats {
      if (!stats[strat]) {
        stats[strat] = {
          total_trades: 0,
          wins: 0,
          losses: 0,
          total_pnl_r: 0,
          total_pnl_dollar: 0,
          win_rate: 0,
          profit_factor: 0,
          best_trade_r: 0,
          worst_trade_r: 0,
        };
      }
      return stats[strat];
    }

    for (const t of trades) {
      const s = ensure(t.strategyName);
      s.total_trades += 1;
      const pnlR = t.rMultiple ?? 0;
      // Reconstruct pnl_dollar from rMultiple * risk_amount (paper account * 2%).
      const pnlDollar = pnlR * (PAPER_ACCOUNT_BALANCE * PAPER_RISK_PER_TRADE);
      s.total_pnl_r += pnlR;
      s.total_pnl_dollar += pnlDollar;
      const isWinner = pnlR > 0;
      if (isWinner) {
        s.wins += 1;
        s.best_trade_r = Math.max(s.best_trade_r, pnlR);
      } else {
        s.losses += 1;
        s.worst_trade_r = Math.min(s.worst_trade_r, pnlR);
      }
    }

    for (const strat of Object.keys(stats)) {
      const s = stats[strat];
      if (s.total_trades > 0) {
        s.win_rate = (s.wins / s.total_trades) * 100;
        const grossProfit = trades
          .filter(
            (t) => t.strategyName === strat && (t.rMultiple ?? 0) > 0
          )
          .reduce((acc, t) => acc + (t.rMultiple ?? 0), 0);
        const grossLoss = Math.abs(
          trades
            .filter(
              (t) =>
                t.strategyName === strat && (t.rMultiple ?? 0) < 0
            )
            .reduce((acc, t) => acc + (t.rMultiple ?? 0), 0)
        );
        s.profit_factor = grossLoss > 0 ? grossProfit / grossLoss : Infinity;
      }
    }

    return stats;
  }

  /**
   * Current paper account equity. Mirrors `get_account_equity`.
   */
  static async getAccountEquity(): Promise<number> {
    const trades = await ICTAnalyticsTracker.loadTrades();
    const totalPnl = trades.reduce((acc, t) => {
      const pnlDollar = (t.rMultiple ?? 0) * (PAPER_ACCOUNT_BALANCE * PAPER_RISK_PER_TRADE);
      return acc + pnlDollar;
    }, 0);
    return PAPER_ACCOUNT_BALANCE + totalPnl;
  }

  /**
   * Daily equity curve. Mirrors `get_daily_returns` (Python lines 207-217).
   */
  static async getDailyReturns(): Promise<DailyEquityPoint[]> {
    const trades = await ICTAnalyticsTracker.loadTrades();
    const daily: Record<string, number> = {};
    let running = PAPER_ACCOUNT_BALANCE;
    const sorted = [...trades].sort(
      (a, b) => new Date(a.entryTime).getTime() - new Date(b.entryTime).getTime()
    );
    for (const t of sorted) {
      const day = fmtNyDate(new Date(t.entryTime));
      const pnlDollar =
        (t.rMultiple ?? 0) * (PAPER_ACCOUNT_BALANCE * PAPER_RISK_PER_TRADE);
      running += pnlDollar;
      daily[day] = running;
    }
    return Object.entries(daily)
      .sort((a, b) => (a[0] < b[0] ? -1 : 1))
      .map(([date, equity]) => ({ date, equity }));
  }

  /**
   * Highest scored trade of the day (NY tz). Mirrors `get_best_trade_of_day`.
   */
  static async getBestTradeOfDay(): Promise<AnalyticsTradeRow | null> {
    const today = fmtNyDate();
    const rows = await db.qmAnalyticsTrade.findMany({
      where: {
        entryTime: {
          gte: new Date(`${today}T00:00:00Z`),
          lte: new Date(`${today}T23:59:59Z`),
        },
      },
      orderBy: { compositeScore: "desc" },
      take: 1,
    });
    const r = rows[0];
    return r
      ? {
          id: r.id,
          strategyId: r.strategyId,
          strategyName: r.strategyName,
          instrument: r.instrument,
          direction: (r.direction.toUpperCase() === "SHORT" ? "SHORT" : "LONG"),
          entryTime: r.entryTime.toISOString(),
          entryPrice: r.entryPrice,
          exitTime: r.exitTime ? r.exitTime.toISOString() : null,
          exitPrice: r.exitPrice,
          stopLoss: r.stopLoss,
          takeProfit: r.takeProfit,
          rMultiple: r.rMultiple,
          status: (r.status === "open" ? "open" : "closed"),
          returnPct: r.returnPct,
          compositeScore: r.compositeScore,
          notes: r.notes,
          createdAt: r.createdAt.toISOString(),
        }
      : null;
  }

  /**
   * Highest scored trade of the week (NY tz). Mirrors `get_best_trade_of_week`.
   */
  static async getBestTradeOfWeek(): Promise<AnalyticsTradeRow | null> {
    const monday = nyWeekStart();
    const rows = await db.qmAnalyticsTrade.findMany({
      where: {
        entryTime: { gte: new Date(`${monday}T00:00:00Z`) },
      },
      orderBy: { compositeScore: "desc" },
      take: 1,
    });
    const r = rows[0];
    return r
      ? {
          id: r.id,
          strategyId: r.strategyId,
          strategyName: r.strategyName,
          instrument: r.instrument,
          direction: (r.direction.toUpperCase() === "SHORT" ? "SHORT" : "LONG"),
          entryTime: r.entryTime.toISOString(),
          entryPrice: r.entryPrice,
          exitTime: r.exitTime ? r.exitTime.toISOString() : null,
          exitPrice: r.exitPrice,
          stopLoss: r.stopLoss,
          takeProfit: r.takeProfit,
          rMultiple: r.rMultiple,
          status: (r.status === "open" ? "open" : "closed"),
          returnPct: r.returnPct,
          compositeScore: r.compositeScore,
          notes: r.notes,
          createdAt: r.createdAt.toISOString(),
        }
      : null;
  }

  /**
   * Daily summary. Mirrors `get_daily_summary` (Python lines 354-380).
   */
  static async getDailySummary(): Promise<{
    date: string;
    total_signals: number;
    optimal_timing_pct: number;
    by_direction: { LONG: number; SHORT: number };
    by_strategy: Record<string, { total: number; avg_confidence: number }>;
  }> {
    const today = fmtNyDate();
    const rows = await db.qmAnalyticsTrade.findMany({
      where: {
        entryTime: {
          gte: new Date(`${today}T00:00:00Z`),
          lte: new Date(`${today}T23:59:59Z`),
        },
      },
    });
    const total = rows.length;
    let optimal = 0;
    const byDirection = { LONG: 0, SHORT: 0 };
    const byStrategy: Record<string, { total: number; avg_confidence: number }> =
      {};
    for (const r of rows) {
      const dir = r.direction.toUpperCase() === "SHORT" ? "SHORT" : "LONG";
      byDirection[dir] += 1;
      const strat = r.strategyName || "Unknown";
      if (!byStrategy[strat]) byStrategy[strat] = { total: 0, avg_confidence: 0 };
      byStrategy[strat].total += 1;
      // compositeScore range is roughly 0..100; confidence is /100 of that
      byStrategy[strat].avg_confidence += (r.compositeScore ?? 0) / 100;
      // notes contain timing_info; "OPTIMAL" implies optimal timing
      if ((r.notes || "").toUpperCase().includes("OPTIMAL")) optimal += 1;
    }
    for (const s of Object.values(byStrategy)) {
      if (s.total > 0) s.avg_confidence = s.avg_confidence / s.total;
    }
    return {
      date: today,
      total_signals: total,
      optimal_timing_pct:
        total > 0 ? Math.round((optimal / total) * 1000) / 10 : 0,
      by_direction: byDirection,
      by_strategy: byStrategy,
    };
  }

  /**
   * Weekly summary. Mirrors `get_weekly_summary` (Python lines 382-402).
   */
  static async getWeeklySummary(): Promise<{
    week_of: string;
    total_signals: number;
    days_active: number;
    overall_wr: number;
    total_wins: number;
    total_losses: number;
    total_pnl_r: number;
    total_pnl_dollar: number;
  }> {
    const monday = nyWeekStart();
    const rows = await db.qmAnalyticsTrade.findMany({
      where: { entryTime: { gte: new Date(`${monday}T00:00:00Z`) } },
    });
    const total = rows.length;
    let wins = 0;
    let totalPnlR = 0;
    let totalPnlDollar = 0;
    const daysActive = new Set<string>();
    for (const r of rows) {
      const pnlR = r.rMultiple ?? 0;
      if (pnlR > 0) wins += 1;
      totalPnlR += pnlR;
      totalPnlDollar += pnlR * (PAPER_ACCOUNT_BALANCE * PAPER_RISK_PER_TRADE);
      daysActive.add(fmtNyDate(r.entryTime));
    }
    return {
      week_of: monday,
      total_signals: total,
      days_active: daysActive.size,
      overall_wr: total > 0 ? Math.round((wins / total) * 1000) / 10 : 0,
      total_wins: wins,
      total_losses: total - wins,
      total_pnl_r: Math.round(totalPnlR * 100) / 100,
      total_pnl_dollar: Math.round(totalPnlDollar * 100) / 100,
    };
  }

  /**
   * Reset all paper trades. Mirrors `StrategyReturnsTracker.reset`.
   */
  static async reset(): Promise<{ deleted: number }> {
    try {
      const r = await db.qmAnalyticsTrade.deleteMany({});
      await db.qmAnalyticsDaily.deleteMany({});
      return { deleted: r.count };
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error(`[ANALYTICS] reset failed: ${msg}`);
      return { deleted: 0 };
    }
  }

  /**
   * Close all open trades. Mirrors the spec's `close_all` action.
   */
  static async closeAll(): Promise<{ closed: number }> {
    try {
      const r = await db.qmAnalyticsTrade.updateMany({
        where: { status: "open" },
        data: { status: "closed", exitTime: new Date() },
      });
      return { closed: r.count };
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error(`[ANALYTICS] closeAll failed: ${msg}`);
      return { closed: 0 };
    }
  }

  /**
   * Close a single trade by id. Used by the DELETE endpoint.
   */
  static async closeTrade(id: string): Promise<{ ok: boolean }> {
    try {
      await db.qmAnalyticsTrade.update({
        where: { id },
        data: { status: "closed", exitTime: new Date() },
      });
      return { ok: true };
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error(`[ANALYTICS] closeTrade failed: ${msg}`);
      return { ok: false };
    }
  }

  /**
   * Manually record a trade (used by POST record_trade). Allows the UI to
   * inject a trade without going through `logSignal` (e.g. for backtesting
   * display purposes).
   */
  static async recordTrade(args: {
    strategyName: string;
    instrument: string;
    direction: "LONG" | "SHORT";
    entryPrice: number;
    exitPrice?: number;
    stopLoss?: number;
    takeProfit?: number;
    rMultiple?: number;
    status?: "open" | "closed";
    notes?: string;
    strategyId?: string;
    compositeScore?: number;
  }): Promise<string> {
    try {
      const row = await db.qmAnalyticsTrade.create({
        data: {
          strategyId: args.strategyId ?? null,
          strategyName: args.strategyName,
          instrument: args.instrument,
          direction: args.direction,
          entryTime: new Date(),
          entryPrice: args.entryPrice,
          exitTime: args.exitPrice ? new Date() : null,
          exitPrice: args.exitPrice ?? null,
          stopLoss: args.stopLoss ?? null,
          takeProfit: args.takeProfit ?? null,
          rMultiple: args.rMultiple ?? null,
          status: args.status ?? (args.exitPrice ? "closed" : "open"),
          returnPct:
            args.exitPrice && args.entryPrice > 0
              ? ((args.exitPrice - args.entryPrice) / args.entryPrice) *
                (args.direction === "LONG" ? 100 : -100)
              : null,
          compositeScore: args.compositeScore ?? null,
          notes: args.notes ?? null,
        },
      });
      return row.id;
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error(`[ANALYTICS] recordTrade failed: ${msg}`);
      return "";
    }
  }
}

// ─── recordDailyEquity — engine-wiring helper ─────────────────────────────
//
// Called at the end of `runFullPipeline()` so the equity curve snapshot
// stays fresh. Writes one row per NY-tz day (upserted by date).

export async function recordDailyEquity(): Promise<{ ok: boolean; date: string; equity: number }> {
  try {
    const equity = await ICTAnalyticsTracker.getAccountEquity();
    const today = fmtNyDate();

    // realized PnL = sum of closed-trade PnL today
    const todayRows = await db.qmAnalyticsTrade.findMany({
      where: {
        status: "closed",
        exitTime: {
          gte: new Date(`${today}T00:00:00Z`),
          lte: new Date(`${today}T23:59:59Z`),
        },
      },
      select: { rMultiple: true },
    });
    const realizedPnl = todayRows.reduce(
      (acc, r) => acc + (r.rMultiple ?? 0) * (PAPER_ACCOUNT_BALANCE * PAPER_RISK_PER_TRADE),
      0
    );

    const openCount = await db.qmAnalyticsTrade.count({
      where: { status: "open" },
    });

    await db.qmAnalyticsDaily.upsert({
      where: { date: today },
      create: {
        date: today,
        equity,
        realizedPnl,
        openTrades: openCount,
      },
      update: {
        equity,
        realizedPnl,
        openTrades: openCount,
      },
    });

    return { ok: true, date: today, equity };
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error(`[ANALYTICS] recordDailyEquity failed: ${msg}`);
    return { ok: false, date: fmtNyDate(), equity: PAPER_ACCOUNT_BALANCE };
  }
}

// ─── Chart data builder (replaces matplotlib chart) ────────────────────────
//
// Mirrors `_generate_price_data` (Python lines 408-435) — produces a series
// of synthetic price points around `base_price` so the chart can render a
// realistic line. Returns pure JSON, no canvas/matplotlib required.

function generatePriceData(
  basePrice: number,
  direction: "LONG" | "SHORT",
  nPoints = 48,
  riskPips = 0.002
): { prices: number[]; times: string[]; nPoints: number; setupIdx: number } {
  const rng = mulberry32(42);
  const times: string[] = [];
  const baseTime = 8 * 60; // 08:00
  for (let i = 0; i < nPoints; i++) {
    const t = baseTime + i * 30;
    const h = Math.floor(t / 60);
    const m = t % 60;
    times.push(`${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`);
  }
  const trend = direction === "LONG" ? 1 : -1;
  const baseMove = riskPips * 0.15;
  const prices: number[] = [basePrice];
  let current = basePrice;
  for (let i = 0; i < nPoints - 1; i++) {
    const move = baseMove * trend + randn(rng) * baseMove * 0.6;
    current += move;
    prices.push(current);
  }
  const setupIdx = Math.floor(nPoints / 3);
  const offset = basePrice - prices[setupIdx];
  return {
    prices: prices.map((p) => p + offset),
    times,
    nPoints,
    setupIdx,
  };
}

/**
 * Build chart-ready JSON data for the analytics dashboard.
 *
 * Returns:
 *   - `labels`: time-axis labels (HH:MM strings, 48 points)
 *   - `equity`: equity-curve values for the line chart
 *   - `trades`: trade points with entry/SL/TP/direction/instrument
 *
 * The frontend renders this with Recharts.
 */
export function buildChartData(
  trade?: AnalyticsTradeRow | PaperTrade | null
): ChartData {
  // If a trade is provided, build a single-trade zoom view; otherwise build
  // the equity curve over the last N days.
  if (trade) {
    const symbol = "symbol" in trade ? trade.symbol : trade.instrument;
    const direction = trade.direction;
    const entry =
      "entry" in trade ? trade.entry : trade.entryPrice;
    const sl =
      "sl" in trade
        ? trade.sl
        : trade.stopLoss ?? entry * 0.99;
    const riskPips = Math.abs(entry - sl) || entry * 0.01;
    const { prices, times } = generatePriceData(
      entry,
      direction,
      48,
      riskPips
    );
    const tp =
      direction === "LONG"
        ? entry + riskPips * 2
        : entry - riskPips * 2;
    return {
      labels: times,
      equity: prices,
      trades: [
        {
          time: times[Math.floor(times.length / 3)] ?? times[0] ?? "08:00",
          entry,
          sl,
          tp,
          direction,
          instrument: symbol,
        },
      ],
    };
  }

  // Empty/default state — return a flat baseline so the chart renders.
  const today = new Date();
  const labels: string[] = [];
  const equity: number[] = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(today.getTime() - i * 24 * 60 * 60 * 1000);
    labels.push(fmtNyDate(d));
    equity.push(PAPER_ACCOUNT_BALANCE);
  }
  return { labels, equity, trades: [] };
}

/**
 * Build equity-curve chart data from a list of daily equity points.
 *
 * Convenience wrapper so the API can hand the DB rows straight in.
 */
export function buildEquityChartData(
  daily: DailyEquityPoint[]
): ChartData {
  if (!daily.length) return buildChartData(null);
  return {
    labels: daily.map((d) => d.date),
    equity: daily.map((d) => d.equity),
    trades: [],
  };
}

// ─── SVG chart builder (TradingView-ish fallback) ──────────────────────────
//
// Produces an SVG string with the same TradingView dark palette as the Python
// `generate_trade_chart` (lines 437-770). This is a faithful-but-simplified
// port: the line + horizontal levels + entry/SL/TP labels + R:R side bar are
// all preserved. matplotlib-specific effects (gradient fills, glow) are
// replaced with solid-color rectangles + lines.

export interface SvgChartOptions {
  width?: number;
  height?: number;
  padding?: number;
}

export function buildSvgChart(
  trade: PaperTrade | AnalyticsTradeRow | null,
  opts: SvgChartOptions = {}
): string {
  const W = opts.width ?? 880;
  const H = opts.height ?? 480;
  const P = opts.padding ?? 48;

  if (!trade) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="background:${TV_DARK.bg}"><text x="${W / 2}" y="${H / 2}" fill="${TV_DARK.text_dim}" font-family="monospace" font-size="14" text-anchor="middle">No trade selected</text></svg>`;
  }

  const symbol = "symbol" in trade ? trade.symbol : trade.instrument;
  const strategy = "strategy" in trade ? trade.strategy : trade.strategyName;
  const direction = trade.direction;
  const entry = "entry" in trade ? trade.entry : trade.entryPrice;
  const sl = "sl" in trade ? trade.sl : (trade.stopLoss ?? entry * 0.99);
  const riskPips = Math.abs(entry - sl) || entry * 0.01;
  const tp1 =
    direction === "LONG" ? entry + riskPips * 2 : entry - riskPips * 2;
  const tp2 =
    direction === "LONG" ? entry + riskPips * 3 : entry - riskPips * 3;
  const tp3 =
    direction === "LONG" ? entry + riskPips * 5 : entry - riskPips * 5;

  const { prices, times } = generatePriceData(entry, direction, 48, riskPips);
  const nPoints = prices.length;
  const xMin = P;
  const xMax = W - P - 80; // leave space for right-side labels
  const plotW = xMax - xMin;

  const visHigh = Math.max(...prices);
  const visLow = Math.min(...prices);
  const priceExtremeMax =
    direction === "LONG" ? Math.max(tp3, visHigh) : Math.max(sl, visHigh);
  const priceExtremeMin =
    direction === "LONG" ? Math.min(sl, visLow) : Math.min(tp3, visLow);
  const tradeRange = priceExtremeMax - priceExtremeMin || 1;
  const priceMin = priceExtremeMin - tradeRange * 0.1;
  const priceMax = priceExtremeMax + tradeRange * 0.1;

  const yMin = P;
  const yMax = H - P;
  const plotH = yMax - yMin;

  function xFor(i: number): number {
    return xMin + (i / (nPoints - 1)) * plotW;
  }
  function yFor(price: number): number {
    if (priceMax === priceMin) return (yMin + yMax) / 2;
    return yMax - ((price - priceMin) / (priceMax - priceMin)) * plotH;
  }

  // Build line path
  const linePath = prices
    .map((p, i) => `${i === 0 ? "M" : "L"} ${xFor(i).toFixed(1)} ${yFor(p).toFixed(1)}`)
    .join(" ");

  // Grid lines
  const gridLines: string[] = [];
  const nGrid = 8;
  for (let i = 0; i <= nGrid; i++) {
    const price = priceMin + (i / nGrid) * (priceMax - priceMin);
    const y = yFor(price);
    gridLines.push(
      `<line x1="${xMin}" y1="${y.toFixed(1)}" x2="${xMax}" y2="${y.toFixed(1)}" stroke="${TV_DARK.grid_light}" stroke-width="0.6" opacity="0.5"/>`
    );
    gridLines.push(
      `<text x="${xMax + 6}" y="${y.toFixed(1)}" fill="${TV_DARK.text_muted}" font-family="monospace" font-size="9" dominant-baseline="middle">${price.toFixed(4)}</text>`
    );
  }

  // Horizontal level lines
  const entryY = yFor(entry);
  const slY = yFor(sl);
  const tp1Y = yFor(tp1);
  const tp2Y = yFor(tp2);
  const tp3Y = yFor(tp3);

  const levels = [
    { y: entryY, color: TV_DARK.entry, label: "ENTRY", dash: "" },
    { y: slY, color: TV_DARK.bearish, label: "SL", dash: "4 3" },
    { y: tp1Y, color: TV_DARK.tp1, label: "TP1", dash: "4 3" },
    { y: tp2Y, color: TV_DARK.tp2, label: "TP2", dash: "4 3" },
    { y: tp3Y, color: TV_DARK.tp3, label: "TP3", dash: "" },
  ];
  const levelLines = levels
    .map(
      (lv) =>
        `<line x1="${xMin}" y1="${lv.y.toFixed(1)}" x2="${xMax}" y2="${lv.y.toFixed(1)}" stroke="${lv.color}" stroke-width="1.5" stroke-dasharray="${lv.dash}" opacity="0.85"/>` +
        `<rect x="${xMax + 4}" y="${(lv.y - 9).toFixed(1)}" width="48" height="18" rx="3" fill="${lv.color}" opacity="0.93"/>` +
        `<text x="${xMax + 28}" y="${(lv.y + 1).toFixed(1)}" fill="black" font-family="monospace" font-size="9" font-weight="bold" text-anchor="middle">${lv.label}</text>`
    )
    .join("");

  // Entry marker (diamond)
  const entryIdx = Math.min(Math.floor(nPoints / 3) + 3, nPoints - 1);
  const entryX = xFor(entryIdx);
  const diamond =
    `<polygon points="${entryX},${(entryY - 6).toFixed(1)} ${(entryX + 6).toFixed(1)},${entryY.toFixed(1)} ${entryX},${(entryY + 6).toFixed(1)} ${(entryX - 6).toFixed(1)},${entryY.toFixed(1)}" fill="${TV_DARK.entry}" stroke="white" stroke-width="1"/>`;

  // Time labels (every ~8th)
  const timeLabels = times
    .filter((_, i) => i % 8 === 0)
    .map((t, i) => {
      const x = xMin + (i * 8 / (nPoints - 1)) * plotW;
      return `<text x="${x.toFixed(1)}" y="${(H - P + 18).toFixed(1)}" fill="${TV_DARK.text_dim}" font-family="monospace" font-size="8" text-anchor="middle">${t}</text>`;
    })
    .join("");

  // Header
  const nowStr = fmtNyDateTime();
  const header =
    `<text x="${P}" y="${P - 18}" fill="${TV_DARK.text_muted}" font-family="monospace" font-size="9">Black_Dot created with QuantForge — ${nowStr}</text>` +
    `<text x="${P}" y="${P - 6}" fill="${TV_DARK.text_muted}" font-family="monospace" font-size="9">${symbol} | ${strategy} | ${direction} | O ${prices[0].toFixed(4)} H ${visHigh.toFixed(4)} L ${visLow.toFixed(4)} C ${prices[prices.length - 1].toFixed(4)}</text>`;

  // Symbol badge
  const badge =
    `<rect x="${W - P - 80}" y="${P - 18}" width="${symbol.length * 8 + 12}" height="18" rx="4" fill="${TV_DARK.bg_panel}" stroke="${TV_DARK.grid}" stroke-width="1"/>` +
    `<text x="${W - P - 74}" y="${P - 6}" fill="white" font-family="monospace" font-size="10" font-weight="bold">${symbol}</text>`;

  // Info card (bottom-left)
  const pnlR = "rMultiple" in trade ? (trade.rMultiple ?? 0) : trade.pnl_r;
  const isWin = pnlR > 0;
  const pnlDollar = pnlR * (PAPER_ACCOUNT_BALANCE * PAPER_RISK_PER_TRADE);
  const pnlText = `${isWin ? "+" : "-"}$${Math.abs(pnlDollar).toFixed(2)}`;
  const infoCard =
    `<rect x="${P}" y="${H - P - 78}" width="190" height="74" rx="6" fill="${TV_DARK.bg_panel}" stroke="${TV_DARK.grid}" stroke-width="1" opacity="0.94"/>` +
    `<text x="${P + 8}" y="${H - P - 64}" fill="${TV_DARK.text}" font-family="monospace" font-size="9">--- TRADE SETUP ---</text>` +
    `<text x="${P + 8}" y="${H - P - 52}" fill="${TV_DARK.text}" font-family="monospace" font-size="9">Direction:    ${direction}</text>` +
    `<text x="${P + 8}" y="${H - P - 40}" fill="${TV_DARK.text}" font-family="monospace" font-size="9">Strategy:     ${strategy.slice(0, 18)}</text>` +
    `<text x="${P + 8}" y="${H - P - 28}" fill="${TV_DARK.text}" font-family="monospace" font-size="9">Risk/Reward:  1:3 (to TP2)</text>` +
    `<text x="${P + 8}" y="${H - P - 16}" fill="${isWin ? TV_DARK.bullish : TV_DARK.bearish}" font-family="monospace" font-size="9" font-weight="bold">[${isWin ? "WIN" : "LOSS"}] ${pnlText}</text>`;

  // Fill under the price line
  const fillPath =
    `${linePath} L ${xFor(nPoints - 1).toFixed(1)} ${yMax} L ${xMin.toFixed(1)} ${yMax} Z`;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="background:${TV_DARK.bg}">
  ${gridLines.join("\n  ")}
  <path d="${fillPath}" fill="${TV_DARK.accent}" opacity="0.05"/>
  <path d="${linePath}" fill="none" stroke="${TV_DARK.accent}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
  ${levelLines}
  ${diamond}
  ${timeLabels}
  ${header}
  ${badge}
  ${infoCard}
</svg>`;
}

// ─── Discord embed builders (EOD / EOW reports) ──────────────────────────
//
// Faithful port of `build_eod_embed` (lines 776-871) and `build_eow_embed`
// (lines 873-956). Returns Discord-shaped embed objects (compatible with
// notifier-discord.ts's DiscordEmbed interface).

export interface DiscordEmbed {
  title?: string;
  description?: string;
  color?: number;
  fields?: { name: string; value: string; inline?: boolean }[];
  footer?: { text?: string };
  timestamp?: string;
}

export interface EodResult {
  embed: DiscordEmbed;
  bestTrade: AnalyticsTradeRow | null;
}

export async function buildEodEmbed(): Promise<EodResult> {
  const summary = await ICTAnalyticsTracker.getDailySummary();
  const bestTrade = await ICTAnalyticsTracker.getBestTradeOfDay();
  const now = nowNy();

  const stratStats = await ICTAnalyticsTracker.getStrategyStats();

  const optimalPct = summary.optimal_timing_pct;
  const totalSignals = summary.total_signals;

  let color: number;
  if (optimalPct >= 80 && totalSignals >= 3) color = 0x00ff00;
  else if (optimalPct >= 50 && totalSignals >= 1) color = 0xffaa00;
  else color = 0xff4444;

  const summaryText =
    "```\n" +
    `Total Signals:    ${summary.total_signals}\n` +
    `Optimal Timing:   ${optimalPct}%\n` +
    `LONG/SHORT:       ${summary.by_direction.LONG}/${summary.by_direction.SHORT}\n` +
    "```";

  const fields: NonNullable<DiscordEmbed["fields"]> = [
    { name: "📊 Today's Summary", value: summaryText, inline: false },
  ];

  if (Object.keys(stratStats).length) {
    const stratLines = Object.entries(stratStats)
      .sort((a, b) => b[1].total_pnl_r - a[1].total_pnl_r)
      .slice(0, 5)
      .map(([strat, d]) => {
        const emoji = d.win_rate >= 50 ? "🟢" : "🔴";
        return (
          `${emoji} \`${strat.slice(0, 18)}\` ${d.total_trades}sig ` +
          `W:${d.wins}/L:${d.losses} ${Math.round(d.win_rate)}%WR | ` +
          `${d.total_pnl_r >= 0 ? "+" : ""}${d.total_pnl_r.toFixed(1)}R ` +
          `($${d.total_pnl_dollar >= 0 ? "+" : ""}${d.total_pnl_dollar.toFixed(2)})`
        );
      });
    fields.push({
      name: "📈 Strategy Returns (Paper Trading)",
      value: stratLines.join("\n") || "No trades yet",
      inline: false,
    });
  }

  const equity = await ICTAnalyticsTracker.getAccountEquity();
  const totalPnl = equity - PAPER_ACCOUNT_BALANCE;
  fields.push({
    name: "💰 Paper Account ($10K Start)",
    value:
      `**Equity: $${equity.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}** | ` +
      `P&L: ${totalPnl >= 0 ? "🟢" : "🔴"}**${totalPnl >= 0 ? "+" : ""}${totalPnl.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}** ` +
      `(${(totalPnl / PAPER_ACCOUNT_BALANCE * 100).toFixed(1)}%)`,
    inline: false,
  });

  if (bestTrade) {
    const dirEmoji = bestTrade.direction === "LONG" ? "🟢" : "🔴";
    const pnlEmoji = (bestTrade.rMultiple ?? 0) > 0 ? "✅" : "❌";
    const pnlR = bestTrade.rMultiple ?? 0;
    const pnlDollar = pnlR * (PAPER_ACCOUNT_BALANCE * PAPER_RISK_PER_TRADE);
    const bestField =
      `${dirEmoji} **${bestTrade.direction} ${bestTrade.instrument}**\n` +
      `🎯 \`${bestTrade.strategyName}\`\n` +
      `💰 Entry: \`${bestTrade.entryPrice.toFixed(5)}\` | SL: \`${(bestTrade.stopLoss ?? 0).toFixed(5)}\`\n` +
      `📈 Score: **${(bestTrade.compositeScore ?? 0).toFixed(1)}/100**\n` +
      `${pnlEmoji} Paper Result: **${pnlR >= 0 ? "+" : ""}${pnlR.toFixed(1)}R** ($${pnlDollar >= 0 ? "+" : ""}${pnlDollar.toFixed(2)})`;
    fields.push({ name: "🏆 BEST TRADE OF THE DAY", value: bestField, inline: false });
  }

  let timingGrade: string;
  let note: string;
  if (optimalPct >= 80) {
    timingGrade = "🟢 A+ EXCELLENT";
    note = "Peak timing discipline!";
  } else if (optimalPct >= 60) {
    timingGrade = "🟡 B GOOD";
    note = "Room for improvement.";
  } else {
    timingGrade = "🔴 F NEEDS WORK";
    note = "Focus on optimal windows!";
  }
  fields.push({
    name: "⏰ Timing Grade",
    value: `**${timingGrade}** (${optimalPct}%)\n${note}`,
    inline: true,
  });

  const embed: DiscordEmbed = {
    title: `📊 EOD Report — ${summary.date}`,
    description:
      "Daily performance with **Best Trade** & **Paper Trading Returns**.",
    color,
    fields,
    footer: {
      text: `ICT Analytics v3.5 | Paper Trading Active | ${fmtNyTimeHm(now)} EST`,
    },
    timestamp: now.toISOString(),
  };

  return { embed, bestTrade };
}

export interface EowResult {
  embed: DiscordEmbed;
  bestTrade: AnalyticsTradeRow | null;
}

export async function buildEowEmbed(): Promise<EowResult> {
  const summary = await ICTAnalyticsTracker.getWeeklySummary();
  const bestTrade = await ICTAnalyticsTracker.getBestTradeOfWeek();
  const now = nowNy();
  const stratStats = await ICTAnalyticsTracker.getStrategyStats();

  const overallWr = summary.overall_wr;
  const totalSignals = summary.total_signals;

  let color: number;
  if (overallWr >= 60 && totalSignals >= 10) color = 0x00ff00;
  else if (overallWr >= 45 && totalSignals >= 5) color = 0xffaa00;
  else color = 0xff4444;

  const weeklyText =
    "```\n" +
    `Signals:   ${summary.total_signals}\n` +
    `Days:      ${summary.days_active}/5\n` +
    `Win Rate:  ${overallWr}%\n` +
    `P&L (R):   ${summary.total_pnl_r >= 0 ? "+" : ""}${summary.total_pnl_r.toFixed(2)}R\n` +
    `P&L ($):   $${summary.total_pnl_dollar >= 0 ? "+" : ""}${summary.total_pnl_dollar.toFixed(2)}\n` +
    "```";

  const fields: NonNullable<DiscordEmbed["fields"]> = [
    { name: "📈 Weekly Summary", value: weeklyText, inline: false },
  ];

  if (Object.keys(stratStats).length) {
    const stratLines = Object.entries(stratStats)
      .sort((a, b) => b[1].total_pnl_dollar - a[1].total_pnl_dollar)
      .slice(0, 6)
      .map(([strat, d]) => {
        const pfStr =
          d.profit_factor === Infinity
            ? "PF:∞"
            : `PF:${d.profit_factor.toFixed(1)}`;
        return (
          `\`${strat.slice(0, 16)}\` W:${d.wins} L:${d.losses} | ` +
          `${Math.round(d.win_rate)}% | ${pfStr} | ` +
          `$${d.total_pnl_dollar >= 0 ? "+" : ""}${d.total_pnl_dollar.toFixed(2)}`
        );
      });
    fields.push({
      name: "📊 Strategy Performance",
      value: stratLines.join("\n"),
      inline: true,
    });
  }

  const equity = await ICTAnalyticsTracker.getAccountEquity();
  const totalReturn = ((equity - PAPER_ACCOUNT_BALANCE) / PAPER_ACCOUNT_BALANCE) * 100;
  fields.push({
    name: "💰 Paper Trading Account",
    value: `**$${equity.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}** (${totalReturn >= 0 ? "+" : ""}${totalReturn.toFixed(1)}%)\nStarted: $10,000.00`,
    inline: true,
  });

  if (bestTrade) {
    const dirEmoji = bestTrade.direction === "LONG" ? "🟢" : "🔴";
    const pnlR = bestTrade.rMultiple ?? 0;
    const pnlDollar = pnlR * (PAPER_ACCOUNT_BALANCE * PAPER_RISK_PER_TRADE);
    const bestField =
      `${dirEmoji} **${bestTrade.direction} ${bestTrade.instrument}**\n` +
      `🎯 \`${bestTrade.strategyName}\`\n` +
      `Score: **${(bestTrade.compositeScore ?? 0).toFixed(1)}/100**\n` +
      `Result: ${pnlR >= 0 ? "+" : ""}${pnlR.toFixed(1)}R ($${pnlDollar >= 0 ? "+" : ""}${pnlDollar.toFixed(2)})`;
    fields.push({ name: "🏆 BEST TRADE OF THE WEEK", value: bestField, inline: false });
  }

  const recs: string[] = [];
  if (totalReturn > 0) recs.push(`🟢 Profitable week! +${totalReturn.toFixed(1)}% return.`);
  else if (totalReturn > -5) recs.push("🟡 Slight loss. Review entries.");
  else recs.push("🔴 Significant loss. Review strategy selection.");
  fields.push({ name: "📋 Recommendations", value: recs.join("\n"), inline: false });

  const embed: DiscordEmbed = {
    title: `📊 EOW Report — Week of ${summary.week_of}`,
    description:
      "Weekly performance with **Paper Trading Returns** & **Strategy Breakdown**.",
    color,
    fields,
    footer: {
      text: `ICT Analytics v3.5 | Paper Trading | ${fmtNyTimeHm(now)} EST`,
    },
    timestamp: now.toISOString(),
  };

  return { embed, bestTrade };
}

// ─── Convenience module-level functions (mirror Python globals) ──────────

export async function getAnalyticsSnapshot() {
  return ICTAnalyticsTracker.getDailySummary();
}

export async function getStrategyReturns() {
  return ICTAnalyticsTracker.getStrategyStats();
}

export async function getPaperEquity() {
  return ICTAnalyticsTracker.getAccountEquity();
}

export async function resetPaperTrades() {
  return ICTAnalyticsTracker.reset();
}
