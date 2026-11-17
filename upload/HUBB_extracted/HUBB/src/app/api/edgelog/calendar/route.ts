import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { computeCalendar, computeWeeklySummaries, type TradeWithTags } from "@/lib/analytics";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const year = parseInt(sp.get("year") || new Date().getFullYear().toString());
  const month = parseInt(sp.get("month") || new Date().getMonth().toString());

  const startOfMonth = new Date(Date.UTC(year, month, 1));
  const endOfMonth = new Date(Date.UTC(year, month + 1, 1));

  const trades = (await db.trade.findMany({
    where: {
      status: "closed",
      netProfit: { not: null },
      OR: [
        { closeTime: { gte: startOfMonth, lt: endOfMonth } },
        { openTime: { gte: startOfMonth, lt: endOfMonth } },
      ],
    },
    include: { tags: true },
  })) as TradeWithTags[];

  const calendar = computeCalendar(trades, year, month);

  // Also compute previous months for streak context (last 6 months)
  const sixMonthsAgo = new Date(year, month - 5, 1);
  const recentTrades = (await db.trade.findMany({
    where: {
      status: "closed",
      netProfit: { not: null },
      OR: [
        { closeTime: { gte: sixMonthsAgo } },
        { openTime: { gte: sixMonthsAgo } },
      ],
    },
    include: { tags: true },
  })) as TradeWithTags[];

  const weeklySummaries = computeWeeklySummaries(recentTrades);

  // Month summary
  const monthPnl = calendar.reduce((s, d) => s + d.pnl, 0);
  const monthTrades = calendar.reduce((s, d) => s + d.trades, 0);
  const greenDays = calendar.filter(d => d.pnl > 0).length;
  const redDays = calendar.filter(d => d.pnl < 0).length;

  return NextResponse.json({
    year,
    month,
    days: calendar,
    weeklySummaries,
    monthSummary: {
      pnl: monthPnl,
      trades: monthTrades,
      greenDays,
      redDays,
      totalDays: calendar.length,
    },
  });
}
