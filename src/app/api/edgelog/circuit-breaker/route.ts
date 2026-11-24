import { NextResponse } from "next/server";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

// GET /api/edgelog/circuit-breaker
// Returns the current weekly + monthly loss count, and whether either
// breaker is tripped. The Merged Range-Break System rules:
//   - 2 losses in one ISO week → stop for the week
//   - 4 losses in one month → stop for the month
// A "loss" = a closed trade with netProfit < 0.
export async function GET() {
  const now = new Date();

  // ISO week start (Monday)
  const day = (now.getUTCDay() + 6) % 7;
  const weekStart = new Date(now);
  weekStart.setUTCDate(now.getUTCDate() - day);
  weekStart.setUTCHours(0, 0, 0, 0);

  // Month start
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

  const [weekLosses, monthLosses] = await Promise.all([
    db.trade.count({
      where: {
        status: "closed",
        netProfit: { lt: 0 },
        closeTime: { gte: weekStart },
      },
    }),
    db.trade.count({
      where: {
        status: "closed",
        netProfit: { lt: 0 },
        closeTime: { gte: monthStart },
      },
    }),
  ]);

  const WEEKLY_LIMIT = 2;
  const MONTHLY_LIMIT = 4;

  return NextResponse.json({
    weeklyLosses: weekLosses,
    weeklyLimit: WEEKLY_LIMIT,
    weeklyTripped: weekLosses >= WEEKLY_LIMIT,
    monthlyLosses: monthLosses,
    monthlyLimit: MONTHLY_LIMIT,
    monthlyTripped: monthLosses >= MONTHLY_LIMIT,
    weekStart: weekStart.toISOString(),
    monthStart: monthStart.toISOString(),
    clearedToTrade: weekLosses < WEEKLY_LIMIT && monthLosses < MONTHLY_LIMIT,
  });
}
