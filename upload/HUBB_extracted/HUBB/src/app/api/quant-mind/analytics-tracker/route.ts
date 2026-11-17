// ─── /api/quant-mind/analytics-tracker ────────────────────────────────────
//
// GET  → returns the current paper-trading state:
//        { equity, startingBalance, totalPnl, dailyReturns, openTrades,
//          closedTrades, strategyStats, dailySummary, weeklySummary,
//          chartData, bestTradeOfDay, bestTradeOfWeek }
//
// POST { action: "reset"|"close_all"|"record_trade", trade? }
//   - reset        → clears all trades + daily snapshots
//   - close_all    → marks open trades as closed
//   - record_trade  → creates a new trade row from `trade` payload

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import {
  ICTAnalyticsTracker,
  buildChartData,
  buildEquityChartData,
  buildSvgChart,
  PAPER_ACCOUNT_BALANCE,
  type AnalyticsTradeRow,
} from "@/lib/quant-mind/analytics-tracker";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const [
      equity,
      dailyReturns,
      trades,
      strategyStats,
      dailySummary,
      weeklySummary,
      bestOfDay,
      bestOfWeek,
    ] = await Promise.all([
      ICTAnalyticsTracker.getAccountEquity(),
      ICTAnalyticsTracker.getDailyReturns(),
      ICTAnalyticsTracker.loadTrades(),
      ICTAnalyticsTracker.getStrategyStats(),
      ICTAnalyticsTracker.getDailySummary(),
      ICTAnalyticsTracker.getWeeklySummary(),
      ICTAnalyticsTracker.getBestTradeOfDay(),
      ICTAnalyticsTracker.getBestTradeOfWeek(),
    ]);

    const totalPnl = equity - PAPER_ACCOUNT_BALANCE;
    const openTrades = trades.filter((t) => t.status === "open");
    const closedTrades = trades.filter((t) => t.status === "closed");

    // Equity curve chart data
    const chartData =
      dailyReturns.length > 0
        ? buildEquityChartData(dailyReturns)
        : buildChartData(null);

    return NextResponse.json({
      ok: true,
      startingBalance: PAPER_ACCOUNT_BALANCE,
      equity,
      totalPnl,
      totalReturnPct: (totalPnl / PAPER_ACCOUNT_BALANCE) * 100,
      dailyReturns,
      openTrades,
      closedTrades,
      strategyStats,
      dailySummary,
      weeklySummary,
      bestTradeOfDay: bestOfDay,
      bestTradeOfWeek: bestOfWeek,
      chartData,
      // Per-trade zoom view chart (for the "Best Trade" panel)
      bestTradeChartData: bestOfDay ? buildChartData(bestOfDay) : null,
      bestTradeSvg: bestOfDay ? buildSvgChartSafe(bestOfDay) : null,
    });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json(
      { ok: false, error: msg },
      { status: 500 }
    );
  }
}

interface RecordTradeInput {
  strategyName?: string;
  instrument?: string;
  direction?: string;
  entryPrice?: number;
  exitPrice?: number;
  stopLoss?: number;
  takeProfit?: number;
  rMultiple?: number;
  status?: string;
  notes?: string;
  strategyId?: string;
  compositeScore?: number;
}

export async function POST(req: NextRequest) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  let body: {
    action?: "reset" | "close_all" | "record_trade";
    trade?: RecordTradeInput;
  } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    body = {};
  }

  const action = body.action;
  if (!action) {
    return NextResponse.json(
      {
        ok: false,
        error: "Missing 'action' field (reset | close_all | record_trade)",
      },
      { status: 400 }
    );
  }

  try {
    if (action === "reset") {
      const r = await ICTAnalyticsTracker.reset();
      return NextResponse.json({ ok: true, deleted: r.deleted });
    }

    if (action === "close_all") {
      const r = await ICTAnalyticsTracker.closeAll();
      return NextResponse.json({ ok: true, closed: r.closed });
    }

    if (action === "record_trade") {
      const t = body.trade;
      if (!t || !t.strategyName || !t.instrument || !t.direction) {
        return NextResponse.json(
          {
            ok: false,
            error:
              "record_trade requires trade.{strategyName, instrument, direction}",
          },
          { status: 400 }
        );
      }
      if (t.direction !== "LONG" && t.direction !== "SHORT") {
        return NextResponse.json(
          { ok: false, error: "direction must be LONG or SHORT" },
          { status: 400 }
        );
      }
      if (typeof t.entryPrice !== "number") {
        return NextResponse.json(
          { ok: false, error: "entryPrice is required (number)" },
          { status: 400 }
        );
      }
      const id = await ICTAnalyticsTracker.recordTrade({
        strategyName: t.strategyName,
        instrument: t.instrument,
        direction: t.direction,
        entryPrice: t.entryPrice,
        exitPrice: t.exitPrice,
        stopLoss: t.stopLoss,
        takeProfit: t.takeProfit,
        rMultiple: t.rMultiple,
        status: t.status === "open" ? "open" : "closed",
        notes: t.notes,
        strategyId: t.strategyId,
        compositeScore: t.compositeScore,
      });
      return NextResponse.json({ ok: true, id });
    }

    return NextResponse.json(
      { ok: false, error: `Unknown action: ${action}` },
      { status: 400 }
    );
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}

// SVG builder wrapper that catches errors so GET never 500s on chart render.
function buildSvgChartSafe(trade: AnalyticsTradeRow): string | null {
  try {
    return buildSvgChart(trade);
  } catch {
    return null;
  }
}
