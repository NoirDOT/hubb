// ─────────────────────────────────────────────────────────────────────────────
// today-status.ts — what today looks like, in one object.
//
// The bot already shows this in /risk, /stats and the bias reply. This helper
// puts the same numbers behind one API route so the Daily Routine page can
// show them too: risk taken today, loss taken today, ready score and bias.
// All times are UTC, and "today" starts at UTC midnight.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db";
import { getRiskLimits } from "./risk-settings";
import { checkDayRisk, checkDailyLoss } from "./risk-guard";

export interface TodayStatus {
  /** Risk on every trade opened today, in money. */
  dayRisk: number;
  /** How many trades opened today. */
  openedToday: number;
  /** Net profit of trades closed today. Negative means a loss. */
  dayPnl: number;
  /** Loss taken today in money, as a positive number. */
  lossToday: number;
  limits: {
    equity: number;
    perTradePct: number;
    maxOpenPct: number;
    maxDailyLossPct: number;
    perTradeAmount: number;
    maxOpenAmount: number;
    maxDailyLossAmount: number;
  };
  readyScore: number | null;
  bias: Record<string, string>;
  /** Lines to show under the day-risk figure. Empty when risk is low. */
  dayWarn: string[];
  /** Lines to show under the loss figure. Empty when the day is green. */
  lossWarn: string[];
  /** What the bot will do to the next normal trade. */
  hold: "none" | "day-risk" | "daily-loss";
}

export async function getTodayStatus(now: Date = new Date()): Promise<TodayStatus> {
  const dayStart = new Date(now.getTime());
  dayStart.setUTCHours(0, 0, 0, 0);
  const dayEnd = new Date(dayStart.getTime() + 86400000);

  const [limits, opened, closed, routine] = await Promise.all([
    getRiskLimits(),
    db.trade.findMany({
      where: { openTime: { gte: dayStart, lt: dayEnd } },
      select: { riskAmount: true },
    }),
    db.trade.findMany({
      where: { status: "closed", closeTime: { gte: dayStart, lt: dayEnd } },
      select: { netProfit: true },
    }),
    db.preMarketRoutine.findFirst({
      where: { date: { gte: dayStart, lt: dayEnd } },
      orderBy: { date: "desc" },
    }),
  ]);

  const round2 = (n: number) => Math.round(n * 100) / 100;
  const dayRisk = round2(opened.reduce((s, t) => s + Math.abs(t.riskAmount ?? 0), 0));
  const dayPnl = round2(closed.reduce((s, t) => s + (t.netProfit ?? 0), 0));

  const day = checkDayRisk({ limits, dayRisk });
  const loss = checkDailyLoss({ limits, dayPnl });

  let bias: Record<string, string> = {};
  if (routine?.biasJson) {
    try {
      const parsed = JSON.parse(routine.biasJson) as Record<string, string>;
      if (parsed && typeof parsed === "object") bias = parsed;
    } catch {
      bias = {};
    }
  }

  return {
    dayRisk,
    openedToday: opened.length,
    dayPnl,
    lossToday: loss.dayLoss,
    limits: {
      equity: limits.equity,
      perTradePct: limits.perTradePct,
      maxOpenPct: limits.maxOpenPct,
      maxDailyLossPct: limits.maxDailyLossPct,
      perTradeAmount: limits.perTradeAmount,
      maxOpenAmount: limits.maxOpenAmount,
      maxDailyLossAmount: limits.maxDailyLossAmount,
    },
    readyScore: routine?.readinessScore ?? null,
    bias,
    dayWarn: day.warn ? day.lines : [],
    lossWarn: loss.warn ? loss.lines : [],
    hold: loss.capped ? "daily-loss" : day.warn ? "day-risk" : "none",
  };
}
