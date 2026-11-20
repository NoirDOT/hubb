import { NextResponse } from "next/server";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

// GET /api/edgelog/confluence-analytics
// Returns win rate + avg R grouped by confluence score (0-5).
// Proves which parts of the JeaFx methodology actually matter for the user's edge.
export async function GET() {
  const trades = await db.trade.findMany({
    where: { status: "closed", confluenceScore: { not: null } },
    select: {
      confluenceScore: true, rMultiple: true, netProfit: true, direction: true,
    },
  });

  // Group by score
  const byScore: Record<number, { count: number; wins: number; totalR: number; netPnl: number }> = {};
  for (const t of trades) {
    const s = t.confluenceScore!;
    if (!byScore[s]) byScore[s] = { count: 0, wins: 0, totalR: 0, netPnl: 0 };
    byScore[s].count++;
    if ((t.netProfit ?? 0) > 0) byScore[s].wins++;
    byScore[s].totalR += t.rMultiple ?? 0;
    byScore[s].netPnl += t.netProfit ?? 0;
  }

  const result = Object.keys(byScore).map(Number).sort().map(score => ({
    score,
    count: byScore[score].count,
    winRate: byScore[score].count ? Math.round((byScore[score].wins / byScore[score].count) * 100) : 0,
    avgR: byScore[score].count ? Math.round((byScore[score].totalR / byScore[score].count) * 100) / 100 : 0,
    totalR: Math.round(byScore[score].totalR * 100) / 100,
    netPnl: Math.round(byScore[score].netPnl * 100) / 100,
  }));

  return NextResponse.json({ data: result, totalTrades: trades.length });
}
