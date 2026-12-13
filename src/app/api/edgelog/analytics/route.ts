import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  computeKPIs,
  computeEquityCurve,
  computeSparkline,
  computePercentChange,
  computeDirectionStats,
  computeRiskMetrics,
  breakdownBy,
  breakdownByHour,
  breakdownByDayOfWeek,
  computeTagMatrix,
  type TradeWithTags,
} from "@/lib/analytics";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const days = parseInt(sp.get("days") || "30");
  const playbookId = sp.get("playbookId");

  const where: any = { status: "closed" };
  if (days > 0) {
    // Caught in AUDIT-EDGELOG: previously used LOCAL getDate/setDate which
    // computes "N days ago in LOCAL time" — on non-UTC servers the stored
    // UTC instant was off by the server's TZ offset. Now uses pure ms
    // arithmetic so the cutoff is exactly N*24h ago in UTC.
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    where.OR = [{ closeTime: { gte: since } }, { openTime: { gte: since } }];
  }
  if (playbookId) where.playbookId = playbookId;

  const trades = (await db.trade.findMany({
    where,
    include: { tags: true, playbook: true },
    orderBy: { openTime: "asc" },
  })) as TradeWithTags[];

  const kpis = computeKPIs(trades);
  const rawEquityCurve = computeEquityCurve(trades);
  const sparkline = computeSparkline(trades, 20);
  const pctChange = computePercentChange(trades, kpis.netPnl);
  const directionStats = computeDirectionStats(trades);
  const riskMetrics = computeRiskMetrics(trades);

  const bySymbol = breakdownBy(trades, t => t.symbol);
  const byBook = breakdownBy(trades, t => t.book ?? "Main");
  const bySession = breakdownBy(trades, t => t.session);
  const byEmotion = breakdownBy(trades, t => t.emotion);
  const bySetup = breakdownBy(trades, t => t.playbook?.name ?? t.setup);
  const byHour = breakdownByHour(trades);
  const byDayOfWeek = breakdownByDayOfWeek(trades);
  const tagMatrix = computeTagMatrix(trades);

  // P&L distribution histogram
  const pnls = trades.map(t => t.netProfit ?? 0);
  const pMin = Math.min(...pnls, 0);
  const pMax = Math.max(...pnls, 0);
  const buckets = 12;
  const bucketSize = (pMax - pMin) / buckets || 1;
  const distribution = Array.from({ length: buckets }, (_, i) => {
    const lo = pMin + i * bucketSize;
    const hi = lo + bucketSize;
    const count = pnls.filter(p => p >= lo && (i === buckets - 1 ? p <= hi : p < hi)).length;
    return { range: `${Math.round(lo)}-${Math.round(hi)}`, count, lo, hi };
  });

  // R-multiple distribution histogram (BATCH-EDGELOG-UX).
  // Fixed buckets: <-2, -2..-1, -1..0, 0..1, 1..2, 2..3, >3.
  // Only trades with non-null rMultiple are included.
  const rBuckets = [
    { range: "<-2R", lo: -Infinity, hi: -2 },
    { range: "-2 to -1R", lo: -2, hi: -1 },
    { range: "-1 to 0R", lo: -1, hi: 0 },
    { range: "0 to 1R", lo: 0, hi: 1 },
    { range: "1 to 2R", lo: 1, hi: 2 },
    { range: "2 to 3R", lo: 2, hi: 3 },
    { range: ">3R", lo: 3, hi: Infinity },
  ];
  const rMultiples = trades.map(t => t.rMultiple).filter((r): r is number => r !== null && r !== undefined);
  const rMultipleDistribution = rBuckets.map(b => {
    // Last bucket (hi === Infinity) is inclusive on the upper end; all others
    // use the same [lo, hi) convention as the P&L distribution.
    const count = rMultiples.filter(r =>
      b.hi === Infinity ? r >= b.lo : r >= b.lo && r < b.hi
    ).length;
    return { range: b.range, count, lo: b.lo, hi: b.hi };
  });

  // ── SAFE EQUITY CURVE ──────────────────────────────────────
  // Guarantee the equity curve has { date, equity, peak, drawdown, pnl } format.
  // If computeEquityCurve returns empty or wrong format, compute directly.
  let equityCurve: any[];

  if (rawEquityCurve && rawEquityCurve.length > 0) {
    // Normalize: ensure each item has the fields the dashboard expects
    equityCurve = rawEquityCurve.map((e: any, i: number) => ({
      date: e.date || e.time || e.timestamp || "",
      index: e.index || i + 1,
      equity: e.equity ?? e.value ?? e.cumPnl ?? e.cumulative ?? 0,
      peak: e.peak ?? e.high ?? e.maxEquity ?? 0,
      drawdown: e.drawdown ?? e.dd ?? (e.peak && e.equity ? e.peak - e.equity : 0),
      pnl: e.pnl ?? e.netProfit ?? e.profit ?? 0,
    }));

    // If all equity values are 0, the format is wrong — recompute
    if (equityCurve.every((e: any) => e.equity === 0)) {
      equityCurve = buildEquityCurve(trades);
    }
  } else {
    equityCurve = buildEquityCurve(trades);
  }

  return NextResponse.json({
    kpis,
    equityCurve,
    sparkline,
    pctChange,
    directionStats,
    riskMetrics,
    bySymbol,
    byBook,
    bySession,
    byEmotion,
    bySetup,
    byHour,
    byDayOfWeek,
    tagMatrix,
    distribution,
    rMultipleDistribution,
    totalTrades: trades.length,
  });
}

// ── Direct equity curve computation ───────────────────────────
function buildEquityCurve(trades: any[]): any[] {
  const closed = trades
    .filter(t => t.closeTime && t.netProfit !== null && t.netProfit !== undefined)
    .sort((a, b) => new Date(a.closeTime).getTime() - new Date(b.closeTime).getTime());

  if (!closed.length) return [];

  let cumulative = 0;
  let peak = 0;

  return closed.map((t, i) => {
    cumulative += t.netProfit;
    if (cumulative > peak) peak = cumulative;
    const drawdown = peak - cumulative;
    return {
      date: new Date(t.closeTime).toISOString().split("T")[0],
      index: i + 1,
      equity: +cumulative.toFixed(2),
      peak: +peak.toFixed(2),
      drawdown: +drawdown.toFixed(2),
      pnl: +(t.netProfit ?? 0).toFixed(2),
    };
  });
}