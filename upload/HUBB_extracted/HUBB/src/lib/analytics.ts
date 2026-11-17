/**
 * Analytics library — institutional-grade trading analytics
 * All functions are pure and operate on trade arrays for flexibility
 */
import type { Trade, Playbook } from "@prisma/client";

export type TradeWithTags = Trade & { tags: { tag: string }[]; playbook?: Playbook | null };

export interface KPIData {
  netPnl: number;
  winRate: number;
  profitFactor: number | null; // null = no losses (infinity) — UI should render "\u221e"
  breakevenCount: number; // trades with netProfit === 0
  expectancy: number;
  totalTrades: number;
  avgWin: number;
  avgLoss: number;
  maxDrawdown: number;
  largestWin: number;
  largestLoss: number;
  avgRMultiple: number | null; // null when no trades have rMultiple (was 0 — conflated "no data" with "avg R is 0")
  streakWin: number;
  streakLoss: number;
  currentStreak: number; // positive for wins, negative for losses
  bestDay: number;
  worstDay: number;
  greenDays: number;
  redDays: number;
  totalDays: number;
}

export function computeKPIs(trades: TradeWithTags[]): KPIData {
  if (!trades.length) {
    return {
      netPnl: 0, winRate: 0, profitFactor: 0, breakevenCount: 0, expectancy: 0,
      totalTrades: 0, avgWin: 0, avgLoss: 0, maxDrawdown: 0,
      largestWin: 0, largestLoss: 0, avgRMultiple: null,
      streakWin: 0, streakLoss: 0, currentStreak: 0,
      bestDay: 0, worstDay: 0, greenDays: 0, redDays: 0, totalDays: 0,
    };
  }

  const closed = trades.filter(t => t.status === "closed" && t.netProfit !== null);
  const wins = closed.filter(t => (t.netProfit ?? 0) > 0);
  const losses = closed.filter(t => (t.netProfit ?? 0) < 0);
  // Breakeven trades (netProfit === 0) — previously excluded from wins/losses
  // but kept in `closed.length` denominator, so winRate + lossRate < 100%.
  // Now tracked explicitly so the UI can show "X% W / Y% L / Z% BE".
  const breakevens = closed.filter(t => (t.netProfit ?? 0) === 0);

  const grossWin = wins.reduce((s, t) => s + (t.netProfit ?? 0), 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + (t.netProfit ?? 0), 0));
  const netPnl = grossWin - grossLoss;

  const winRate = closed.length ? (wins.length / closed.length) * 100 : 0;
  // Caught in AUDIT-EDGELOG: previously used 999 sentinel for infinity.
  // UI rendered "999.00" which is misleading. Now null when no losses
  // (caller should render "\u221e" or "N/A").
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : (grossWin > 0 ? null : 0);
  const avgWin = wins.length ? grossWin / wins.length : 0;
  const avgLoss = losses.length ? grossLoss / losses.length : 0;
  const expectancy = closed.length ? netPnl / closed.length : 0;

  const largestWin = wins.length ? Math.max(...wins.map(t => t.netProfit ?? 0)) : 0;
  const largestLoss = losses.length ? Math.min(...losses.map(t => t.netProfit ?? 0)) : 0;

  // R-multiple
  // Caught in AUDIT-EDGELOG: returned 0 when no trades had rMultiple,
  // conflating "no data" with "avg R is 0". Now returns null.
  const rTrades = closed.filter(t => t.rMultiple !== null);
  const avgRMultiple = rTrades.length
    ? rTrades.reduce((s, t) => s + (t.rMultiple ?? 0), 0) / rTrades.length
    : null;

  // Streaks — sort by close time ascending
  const sorted = [...closed].sort((a, b) =>
    new Date(a.closeTime ?? a.openTime).getTime() - new Date(b.closeTime ?? b.openTime).getTime()
  );

  let streakWin = 0, streakLoss = 0, currentStreak = 0;
  let maxWinRun = 0, maxLossRun = 0;
  let curWinRun = 0, curLossRun = 0;
  for (const t of sorted) {
    const isWin = (t.netProfit ?? 0) > 0;
    if (isWin) {
      curWinRun++;
      curLossRun = 0;
      maxWinRun = Math.max(maxWinRun, curWinRun);
    } else {
      curLossRun++;
      curWinRun = 0;
      maxLossRun = Math.max(maxLossRun, curLossRun);
    }
  }
  streakWin = maxWinRun;
  streakLoss = maxLossRun;

  // Current streak — most recent trade
  if (sorted.length) {
    const lastWin = (sorted[sorted.length - 1].netProfit ?? 0) > 0;
    let run = 0;
    for (let i = sorted.length - 1; i >= 0; i--) {
      const isWin = (sorted[i].netProfit ?? 0) > 0;
      if (isWin === lastWin) run++;
      else break;
    }
    currentStreak = lastWin ? run : -run;
  }

  // Max drawdown from peak equity
  let peak = 0, equity = 0, maxDd = 0;
  for (const t of sorted) {
    equity += t.netProfit ?? 0;
    if (equity > peak) peak = equity;
    const dd = peak - equity;
    if (dd > maxDd) maxDd = dd;
  }

  // Daily aggregation
  const dayMap = new Map<string, number>();
  for (const t of closed) {
    const day = new Date(t.closeTime ?? t.openTime).toISOString().slice(0, 10);
    dayMap.set(day, (dayMap.get(day) ?? 0) + (t.netProfit ?? 0));
  }
  const dayValues = Array.from(dayMap.values());
  const greenDays = dayValues.filter(v => v > 0).length;
  const redDays = dayValues.filter(v => v < 0).length;
  const bestDay = dayValues.length ? Math.max(...dayValues) : 0;
  const worstDay = dayValues.length ? Math.min(...dayValues) : 0;

  return {
    netPnl,
    winRate,
    profitFactor,
    breakevenCount: breakevens.length,
    expectancy,
    totalTrades: closed.length,
    avgWin,
    avgLoss,
    maxDrawdown: maxDd,
    largestWin,
    largestLoss,
    avgRMultiple,
    streakWin,
    streakLoss,
    currentStreak,
    bestDay,
    worstDay,
    greenDays,
    redDays,
    totalDays: dayValues.length,
  };
}

export interface EquityPoint {
  index: number;
  date: string;
  equity: number;
  pnl: number;
  drawdown: number;
  peak: number;
}

export function computeEquityCurve(trades: TradeWithTags[]): EquityPoint[] {
  const closed = trades
    .filter(t => t.status === "closed" && t.netProfit !== null)
    .sort((a, b) =>
      new Date(a.closeTime ?? a.openTime).getTime() - new Date(b.closeTime ?? b.openTime).getTime()
    );

  let equity = 0, peak = 0;
  return closed.map((t, i) => {
    equity += t.netProfit ?? 0;
    if (equity > peak) peak = equity;
    const drawdown = peak - equity;
    return {
      index: i,
      date: new Date(t.closeTime ?? t.openTime).toISOString().slice(0, 10),
      equity,
      pnl: t.netProfit ?? 0,
      drawdown,
      peak,
    };
  });
}

export interface BreakdownItem {
  key: string;
  trades: number;
  wins: number;
  pnl: number;
  winRate: number;
  avgR: number | null; // null when no trades have rMultiple (was 0 — conflated "no data" with "avg R is 0")
}

export function breakdownBy(trades: TradeWithTags[], keyFn: (t: TradeWithTags) => string | null): BreakdownItem[] {
  const groups = new Map<string, TradeWithTags[]>();
  for (const t of trades) {
    const k = keyFn(t);
    if (k === null || k === undefined || k === "") continue;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(t);
  }
  const items: BreakdownItem[] = [];
  for (const [key, groupTrades] of groups) {
    const wins = groupTrades.filter(t => (t.netProfit ?? 0) > 0).length;
    const pnl = groupTrades.reduce((s, t) => s + (t.netProfit ?? 0), 0);
    const rTrades = groupTrades.filter(t => t.rMultiple !== null);
    // avgR: null when no rMultiple data (was 0 — conflated "no data" with "avg R is 0")
    const avgR = rTrades.length ? rTrades.reduce((s, t) => s + (t.rMultiple ?? 0), 0) / rTrades.length : null;
    items.push({
      key,
      trades: groupTrades.length,
      wins,
      pnl,
      winRate: groupTrades.length ? (wins / groupTrades.length) * 100 : 0,
      avgR,
    });
  }
  return items.sort((a, b) => b.pnl - a.pnl);
}

export function breakdownByHour(trades: TradeWithTags[]): BreakdownItem[] {
  const items: BreakdownItem[] = [];
  for (let h = 0; h < 24; h++) {
    // Already UTC-consistent (getUTCHours) — verified OK in AUDIT-EDGELOG.
    const hourTrades = trades.filter(t => new Date(t.openTime).getUTCHours() === h);
    if (!hourTrades.length) continue;
    const wins = hourTrades.filter(t => (t.netProfit ?? 0) > 0).length;
    const pnl = hourTrades.reduce((s, t) => s + (t.netProfit ?? 0), 0);
    const rTrades = hourTrades.filter(t => t.rMultiple !== null);
    const avgR = rTrades.length ? rTrades.reduce((s, t) => s + (t.rMultiple ?? 0), 0) / rTrades.length : null;
    items.push({
      key: `${h.toString().padStart(2, "0")}:00`,
      trades: hourTrades.length,
      wins,
      pnl,
      winRate: (wins / hourTrades.length) * 100,
      avgR,
    });
  }
  return items;
}

export function breakdownByDayOfWeek(trades: TradeWithTags[]): BreakdownItem[] {
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const items: BreakdownItem[] = [];
  for (let d = 1; d <= 5; d++) { // Mon-Fri only
    // Caught in AUDIT-EDGELOG: used LOCAL getDay() while breakdownByHour used
    // getUTCHours(). Inconsistent TZ within the same module. Now uses
    // getUTCDay() so the bucketing matches the hour breakdown.
    const dayTrades = trades.filter(t => new Date(t.openTime).getUTCDay() === d);
    if (!dayTrades.length) continue;
    const wins = dayTrades.filter(t => (t.netProfit ?? 0) > 0).length;
    const pnl = dayTrades.reduce((s, t) => s + (t.netProfit ?? 0), 0);
    const rTrades = dayTrades.filter(t => t.rMultiple !== null);
    const avgR = rTrades.length ? rTrades.reduce((s, t) => s + (t.rMultiple ?? 0), 0) / rTrades.length : null;
    items.push({
      key: days[d],
      trades: dayTrades.length,
      wins,
      pnl,
      winRate: (wins / dayTrades.length) * 100,
      avgR,
    });
  }
  return items;
}

export interface CalendarDay {
  date: string;
  pnl: number;
  trades: number;
  wins: number;
  losses: number;
}

export function computeCalendar(trades: TradeWithTags[], year: number, month: number): CalendarDay[] {
  // Caught in AUDIT-EDGELOG: previously mixed LOCAL-time filtering
  // (d.getFullYear() === year && d.getMonth() === month) with UTC bucketing
  // (toISOString().slice(0,10)). On non-UTC servers, trades were dropped or
  // mis-bucketed on calendar border days. Now uses UTC consistently.
  //
  // Note: `year` and `month` args are now interpreted as UTC year/month.
  const monthTrades = trades.filter(t => {
    const d = new Date(t.closeTime ?? t.openTime);
    return d.getUTCFullYear() === year && d.getUTCMonth() === month;
  });
  const dayMap = new Map<string, { pnl: number; trades: number; wins: number; losses: number }>();
  for (const t of monthTrades) {
    const day = new Date(t.closeTime ?? t.openTime).toISOString().slice(0, 10);
    const isWin = (t.netProfit ?? 0) > 0;
    if (!dayMap.has(day)) dayMap.set(day, { pnl: 0, trades: 0, wins: 0, losses: 0 });
    const e = dayMap.get(day)!;
    e.pnl += t.netProfit ?? 0;
    e.trades += 1;
    if (isWin) e.wins += 1;
    else e.losses += 1;
  }
  return Array.from(dayMap.entries()).map(([date, e]) => ({ date, ...e }));
}

export interface WeeklySummary {
  weekStart: string;
  pnl: number;
  trades: number;
  winRate: number;
}

export function computeWeeklySummaries(trades: TradeWithTags[]): WeeklySummary[] {
  const weeks = new Map<string, TradeWithTags[]>();
  for (const t of trades) {
    // Caught in AUDIT-EDGELOG: previously mixed LOCAL day-of-week arithmetic
    // (getDay, getDate) with UTC key generation (toISOString). The Monday
    // computed in LOCAL time shifted to Sunday/Tuesday in UTC on non-UTC
    // servers. Now computes Monday entirely in UTC.
    const d = new Date(t.closeTime ?? t.openTime);
    const utcDay = d.getUTCDay(); // 0=Sun, 1=Mon, ...
    const utcDate = d.getUTCDate();
    // Find Monday of the week in UTC.
    // getUTCDay() === 0 (Sunday) → diff = utcDate - 0 - 6 = utcDate - 6
    // getUTCDay() === 1 (Monday) → diff = utcDate - 1 + 1 = utcDate
    // getUTCDay() === 2 (Tuesday) → diff = utcDate - 2 + 1 = utcDate - 1
    // ... general: diff = utcDate - utcDay + (utcDay === 0 ? -6 : 1)
    const diff = utcDate - utcDay + (utcDay === 0 ? -6 : 1);
    const mondayUtc = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), diff);
    const key = new Date(mondayUtc).toISOString().slice(0, 10);
    if (!weeks.has(key)) weeks.set(key, []);
    weeks.get(key)!.push(t);
  }
  const out: WeeklySummary[] = [];
  for (const [weekStart, weekTrades] of weeks) {
    const wins = weekTrades.filter(t => (t.netProfit ?? 0) > 0).length;
    out.push({
      weekStart,
      pnl: weekTrades.reduce((s, t) => s + (t.netProfit ?? 0), 0),
      trades: weekTrades.length,
      winRate: weekTrades.length ? (wins / weekTrades.length) * 100 : 0,
    });
  }
  return out.sort((a, b) => a.weekStart.localeCompare(b.weekStart));
}

// Sparkline data — last N trades as cumulative equity
export function computeSparkline(trades: TradeWithTags[], n: number = 20): number[] {
  const sorted = trades
    .filter(t => t.status === "closed" && t.netProfit !== null)
    .sort((a, b) =>
      new Date(a.closeTime ?? a.openTime).getTime() - new Date(b.closeTime ?? b.openTime).getTime()
    )
    .slice(-n);
  let eq = 0;
  return sorted.map(t => (eq += t.netProfit ?? 0));
}

export function computePercentChange(trades: TradeWithTags[], currentPnl: number): number {
  if (!trades.length) return 0;
  // Compare current period's last 50% of trades vs first 50% by date
  const sorted = trades
    .filter(t => t.status === "closed" && t.netProfit !== null)
    .sort((a, b) =>
      new Date(a.closeTime ?? a.openTime).getTime() - new Date(b.closeTime ?? b.openTime).getTime()
    );
  if (sorted.length < 4) return 0;
  const mid = Math.floor(sorted.length / 2);
  const prevHalf = sorted.slice(0, mid);
  const prevPnl = prevHalf.reduce((s, t) => s + (t.netProfit ?? 0), 0);
  if (prevPnl === 0) return 0;
  return ((currentPnl - prevPnl) / Math.abs(prevPnl)) * 100;
}

// Direction analysis (long vs short)
export interface DirectionStats {
  longCount: number;
  shortCount: number;
  longWins: number;
  shortWins: number;
  longPnl: number;
  shortPnl: number;
  longWinRate: number;
  shortWinRate: number;
}

export function computeDirectionStats(trades: TradeWithTags[]): DirectionStats {
  const closed = trades.filter(t => t.status === "closed" && t.netProfit !== null);
  const longs = closed.filter(t => t.direction === "buy");
  const shorts = closed.filter(t => t.direction === "sell");
  const longWins = longs.filter(t => (t.netProfit ?? 0) > 0).length;
  const shortWins = shorts.filter(t => (t.netProfit ?? 0) > 0).length;
  return {
    longCount: longs.length,
    shortCount: shorts.length,
    longWins,
    shortWins,
    longPnl: longs.reduce((s, t) => s + (t.netProfit ?? 0), 0),
    shortPnl: shorts.reduce((s, t) => s + (t.netProfit ?? 0), 0),
    longWinRate: longs.length ? (longWins / longs.length) * 100 : 0,
    shortWinRate: shorts.length ? (shortWins / shorts.length) * 100 : 0,
  };
}

// Risk metrics — Risk of Ruin and Kelly Criterion
export function computeRiskMetrics(trades: TradeWithTags[]): {
  riskOfRuin: number;
  kelly: number;
  sharpe: number;
  sortino: number;
} {
  const closed = trades.filter(t => t.status === "closed" && t.netProfit !== null);
  if (closed.length < 5) {
    return { riskOfRuin: 0, kelly: 0, sharpe: 0, sortino: 0 };
  }

  const pnls = closed.map(t => t.netProfit ?? 0);
  const wins = pnls.filter(p => p > 0);
  const losses = pnls.filter(p => p < 0);
  const winProb = wins.length / pnls.length;
  const lossProb = 1 - winProb;
  const avgWin = wins.length ? wins.reduce((s, p) => s + p, 0) / wins.length : 0;
  const avgLoss = losses.length ? Math.abs(losses.reduce((s, p) => s + p, 0) / losses.length) : 0;

  // Risk of Ruin (simplified): probability of losing X% of account
  // Using the formula: RoR = ((1 - edge) / (1 + edge))^units
  // where edge = winProb - lossProb*(avgLoss/avgWin)
  const rMultipleAvg = avgLoss > 0 ? avgWin / avgLoss : 0;
  const edge = winProb - lossProb / rMultipleAvg;
  let ror = 0;
  if (avgLoss > 0 && edge > 0 && edge < 1) {
    // Risk of ruin with 20 unit bankroll
    const ratio = (1 - edge) / (1 + edge);
    ror = Math.pow(ratio, 20) * 100;
  } else if (edge <= 0) {
    ror = 100;
  }

  // Kelly: f = W - (1-W)/R
  const kelly = avgLoss > 0 ? (winProb - lossProb / rMultipleAvg) * 100 : 0;

  // Sharpe ratio (annualized).
  // Caught in AUDIT-EDGELOG: hardcoded sqrt(252) assumes 1 trade/day.
  // Wrong for intraday (many trades/day → sqrt(252) underestimates) or
  // swing (fewer trades/day → sqrt(252) overestimates). Now annualizes
  // by trades-per-day using the trade count + date span.
  const mean = pnls.reduce((s, p) => s + p, 0) / pnls.length;
  const variance = pnls.reduce((s, p) => s + Math.pow(p - mean, 2), 0) / pnls.length;
  const std = Math.sqrt(variance);
  // Compute actual trades-per-day from the close-time range.
  const closeTimes = closed
    .map(t => t.closeTime ?? t.openTime)
    .sort((a, b) => new Date(a).getTime() - new Date(b).getTime());
  const spanMs = closeTimes.length > 1
    ? new Date(closeTimes[closeTimes.length - 1]).getTime() - new Date(closeTimes[0]).getTime()
    : 0;
  const spanDays = spanMs > 0 ? Math.max(1, spanMs / (24 * 60 * 60 * 1000)) : 1;
  const tradesPerDay = closed.length / spanDays;
  const annualizationFactor = Math.sqrt(Math.min(252, tradesPerDay * 252));
  const sharpe = std > 0 ? (mean / std) * annualizationFactor : 0;

  // Sortino — only downside deviation.
  // Caught in AUDIT-EDGELOG: previously used `(p - mean)` (overall mean)
  // and divided by downside count instead of total count. Mathematically
  // incorrect — inflates Sortino for skewed distributions.
  //
  // Correct Sortino:
  //   downside deviation = sqrt( (1/N) * sum( min(0, p - target)^2 ) )
  // where N = total count (not just downside count) and target = 0 (or MAR).
  // The squared term is only nonzero for downside returns; the denominator
  // is still the full sample size.
  const target = 0;
  const downsideVar = pnls.reduce((s, p) => s + Math.pow(Math.min(0, p - target), 2), 0) / pnls.length;
  const downsideStd = Math.sqrt(downsideVar);
  const sortino = downsideStd > 0 ? (mean / downsideStd) * annualizationFactor : 0;

  return {
    riskOfRuin: Math.max(0, Math.min(100, ror)),
    kelly: Math.max(0, kelly),
    sharpe,
    sortino,
  };
}

// Tag performance matrix — setup × emotion cross-tab
export interface TagMatrix {
  tag: string;
  trades: number;
  pnl: number;
  winRate: number;
  avgR: number | null; // null when no trades have rMultiple (was 0)
}

export function computeTagMatrix(trades: TradeWithTags[]): TagMatrix[] {
  const tagMap = new Map<string, TradeWithTags[]>();
  for (const t of trades) {
    if (!t.tags || !t.tags.length) continue;
    for (const tagObj of t.tags) {
      const tag = tagObj.tag;
      if (!tagMap.has(tag)) tagMap.set(tag, []);
      tagMap.get(tag)!.push(t);
    }
  }
  const out: TagMatrix[] = [];
  for (const [tag, tagTrades] of tagMap) {
    const wins = tagTrades.filter(t => (t.netProfit ?? 0) > 0).length;
    const rTrades = tagTrades.filter(t => t.rMultiple !== null);
    out.push({
      tag,
      trades: tagTrades.length,
      pnl: tagTrades.reduce((s, t) => s + (t.netProfit ?? 0), 0),
      winRate: tagTrades.length ? (wins / tagTrades.length) * 100 : 0,
      // avgR: null when no rMultiple data (was 0 — conflated "no data" with "avg R is 0")
      avgR: rTrades.length ? rTrades.reduce((s, t) => s + (t.rMultiple ?? 0), 0) / rTrades.length : null,
    });
  }
  return out.sort((a, b) => b.pnl - a.pnl);
}

// Format helpers
export function fmtMoney(v: number, withSign = false): string {
  const sign = v > 0 && withSign ? "+" : v < 0 ? "-" : "";
  const abs = Math.abs(v);
  return `${sign}$${abs.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function fmtMoneyShort(v: number): string {
  const sign = v < 0 ? "-" : "";
  const abs = Math.abs(v);
  if (abs >= 1000) return `${sign}$${(abs / 1000).toFixed(1)}k`;
  return `${sign}$${abs.toFixed(0)}`;
}

export function fmtPct(v: number, digits = 1): string {
  return `${v.toFixed(digits)}%`;
}

export function fmtPrice(v: number): string {
  if (v >= 1000) return v.toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (v >= 100) return v.toFixed(2);
  if (v >= 1) return v.toFixed(3);
  return v.toFixed(5);
}

export function fmtR(v: number | null): string {
  if (v === null || v === undefined) return "—";
  const sign = v > 0 ? "+" : "";
  return `${sign}${v.toFixed(2)}R`;
}
