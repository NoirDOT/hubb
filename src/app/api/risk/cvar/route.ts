// ── /api/risk/cvar ─────────────────────────────────────────────────────────
//
// GET → loads trade history from the DB, builds a per-day return series, and
//       computes historical VaR + CVaR at the 95% / 99% confidence levels,
//       plus a dynamic Kelly position-sizing recommendation.
//
//       Returns: { var95, var99, cvar95, cvar99, dynamicKelly, riskLevel,
//                  recommendation, days, n, _source }
//
// Query params (optional):
//   • confidence=0.95 — primary confidence level for the recommendation
//                       engine (also computes 99% automatically). Default 0.95.
//   • days=90         — lookback window. Default 90, max 365, min 7.
//
// POST → computes the report on custom data supplied by the caller. Used by
//        panels that already have returns in memory (e.g. backtest results,
//        live paper-trade equity curve).
//
//   Body: { positions?: RiskPosition[], returns: number[], baseKelly?, tolerance? }
//
// Unauthenticated GET — pure DB read + math. POST also unauthenticated to match
// the pattern of other internal risk APIs (no admin gate, no rate-limit) —
// the heaviest computation is a sort over the returns array which is O(n log n)
// and n is bounded by the number of closed trades in the lookback window.

import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  riskReport,
  computeVaR,
  computeCVaR,
  computeDynamicKelly,
  type RiskPosition,
  type RiskReport,
  type RiskLevel,
} from "@/lib/risk/cvar";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

// ── Helpers ───────────────────────────────────────────────────────────────

/**
 * Convert a set of closed trades into a daily R-multiple return series.
 *
 * Each trade's `rMultiple` is a normalised risk-adjusted return (profit ÷
 * initial risk). Summing R-multiples per day gives us a "daily R" series
 * which is the most natural input for VaR on a discretionary trading book.
 *
 * For trades missing `rMultiple`, we fall back to `netProfit / notionalRiskPerLot`
 * where `notionalRiskPerLot` is estimated as 1% of the lot size × open price —
 * this is rough but only kicks in for trades imported from MT5 export without
 * a stop-loss. If neither rMultiple nor netProfit is available, the trade is
 * skipped.
 *
 * Days with no closed trades are dropped from the series (we don't impute a
 * zero-return day — that would artificially thin the tail).
 */
interface TradeRow {
  openTime: Date;
  closeTime: Date | null;
  netProfit: number | null;
  rMultiple: number | null;
  lots: number;
  openPrice: number;
  symbol: string;
  direction: string;
}

function tradesToDailyReturns(trades: TradeRow[]): number[] {
  const byDay = new Map<string, { rSum: number; n: number }>();

  for (const t of trades) {
    // Use closeTime (when the P&L was realised). Fall back to openTime.
    const ts = t.closeTime ?? t.openTime;
    if (!ts) continue;

    let r: number | null = null;
    if (t.rMultiple != null && Number.isFinite(t.rMultiple)) {
      r = t.rMultiple;
    } else if (
      t.netProfit != null &&
      Number.isFinite(t.netProfit) &&
      Number.isFinite(t.lots) &&
      t.lots > 0 &&
      Number.isFinite(t.openPrice) &&
      t.openPrice > 0
    ) {
      // Rough R estimate: netProfit / (lots × openPrice × 0.01).
      // 1% stop assumption — only used when rMultiple is missing.
      const notionalRisk = t.lots * t.openPrice * 0.01;
      r = notionalRisk > 0 ? t.netProfit / notionalRisk : null;
    }
    if (r == null) continue;

    const day = ts instanceof Date ? ts.toISOString().slice(0, 10) : String(ts).slice(0, 10);
    const slot = byDay.get(day);
    if (slot) {
      slot.rSum += r;
      slot.n += 1;
    } else {
      byDay.set(day, { rSum: r, n: 1 });
    }
  }

  // Daily R = average of the day's trades (smoother than sum — a day with 10
  // trades shouldn't dominate the tail just because there were more entries).
  const returns: number[] = [];
  for (const slot of byDay.values()) {
    if (slot.n > 0) returns.push(slot.rSum / slot.n);
  }
  // Sort oldest-first to give the caller a chronological series (though the
  // CVaR engine sorts internally anyway).
  return returns;
}

/**
 * Map live DB Position rows to the RiskPosition subset used by the report.
 *
 * Currently the schema doesn't have a persistent open-position table that's
 * always populated (PaperPosition is per-strategy and may be empty). We
 * surface PaperPositions whose status === 'running' as the live book.
 */
async function loadLivePositions(): Promise<RiskPosition[]> {
  try {
    const rows = await db.paperPosition.findMany({
      where: { status: "running" },
      select: {
        symbol: true,
        direction: true,
        entryPrice: true,
        capital: true,
      },
    });
    return rows
      .filter((r) => r.entryPrice != null && r.capital > 0)
      .map((r) => ({
        symbol: r.symbol,
        // DB stores direction as "LONG" | "SHORT" | null; default to "long".
        direction: (r.direction?.toLowerCase() === "short" ? "short" : "long") as
          | "long"
          | "short",
        entryPrice: r.entryPrice as number,
        // Lot count is approximated from capital / entryPrice — paper trades
        // don't track lots separately, but for the concentration check we just
        // need a relative magnitude per position.
        quantity: r.entryPrice && r.entryPrice > 0 ? r.capital / r.entryPrice : 0,
      }));
  } catch {
    // If the DB / paperPosition table isn't available, return an empty list.
    return [];
  }
}

// ── GET handler ────────────────────────────────────────────────────────────

export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams;
    const days = Math.min(Math.max(parseInt(sp.get("days") || "90", 10) || 90, 7), 365);
    const confidence = Math.min(
      Math.max(parseFloat(sp.get("confidence") || "0.95") || 0.95, 0.5),
      0.999
    );

    const since = new Date(Date.now() - days * 86_400_000);

    // Load all closed trades within the lookback window. We only need the
    // P&L / R-multiple + closeTime fields, so select just those to keep the
    // row size small.
    const rows = await db.trade.findMany({
      where: {
        status: "closed",
        closeTime: { gte: since },
      },
      select: {
        openTime: true,
        closeTime: true,
        netProfit: true,
        rMultiple: true,
        lots: true,
        openPrice: true,
        symbol: true,
        direction: true,
      },
      orderBy: { closeTime: "asc" },
    });

    const returns = tradesToDailyReturns(rows as TradeRow[]);

    if (returns.length === 0) {
      return NextResponse.json({
        var95: 0,
        var99: 0,
        cvar95: 0,
        cvar99: 0,
        dynamicKelly: 0,
        riskLevel: "low" as RiskLevel,
        recommendation:
          "No closed trades in the lookback window — VaR/CVaR undefined. Open positions and accumulate trade history to enable tail-risk analysis.",
        days,
        n: 0,
        confidence,
        _source: "live",
      });
    }

    const positions = await loadLivePositions();
    const report: RiskReport = riskReport(positions, returns, 0.25, 0.05);

    // Also surface the report at the caller-specified confidence (the report
    // is always computed at 95% / 99% per the spec; we expose the extra
    // confidence-level VaR/CVaR for callers that want e.g. 90%).
    const extraVar = computeVaR(returns, confidence);
    const extraCvar = computeCVaR(returns, confidence);

    return NextResponse.json({
      ...report,
      days,
      n: returns.length,
      confidence,
      [`var${Math.round(confidence * 100)}`]: extraVar,
      [`cvar${Math.round(confidence * 100)}`]: extraCvar,
      _source: "live",
    });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[/api/risk/cvar] GET failed:", msg);
    return NextResponse.json(
      {
        var95: 0,
        var99: 0,
        cvar95: 0,
        cvar99: 0,
        dynamicKelly: 0,
        riskLevel: "low" as RiskLevel,
        recommendation: "Failed to compute VaR/CVaR report.",
        days: 0,
        n: 0,
        confidence: 0.95,
        _source: "live",
        error: msg,
      },
      { status: 200 } // 200 so the panel can show the error inline
    );
  }
}

// ── POST handler ──────────────────────────────────────────────────────────

interface PostBody {
  positions?: RiskPosition[];
  returns: number[];
  baseKelly?: number;
  tolerance?: number;
  confidence?: number;
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as PostBody;

    if (!Array.isArray(body.returns)) {
      return NextResponse.json(
        { error: "Missing required field: returns (number[])." },
        { status: 400 }
      );
    }

    const positions = Array.isArray(body.positions) ? body.positions : [];
    const returns = body.returns.filter(
      (r) => typeof r === "number" && Number.isFinite(r)
    );

    if (returns.length === 0) {
      return NextResponse.json(
        { error: "returns[] must contain at least one finite number." },
        { status: 400 }
      );
    }

    const baseKelly =
      typeof body.baseKelly === "number" && body.baseKelly > 0
        ? body.baseKelly
        : 0.25;
    const tolerance =
      typeof body.tolerance === "number" && body.tolerance > 0
        ? body.tolerance
        : 0.05;
    const confidence =
      typeof body.confidence === "number" && body.confidence > 0.5
        ? body.confidence
        : 0.95;

    const report = riskReport(positions, returns, baseKelly, tolerance);
    const extraVar = computeVaR(returns, confidence);
    const extraCvar = computeCVaR(returns, confidence);

    return NextResponse.json({
      ...report,
      n: returns.length,
      confidence,
      [`var${Math.round(confidence * 100)}`]: extraVar,
      [`cvar${Math.round(confidence * 100)}`]: extraCvar,
      // Also expose the dynamic-Kelly computation standalone so callers can
      // use it without re-running the full report.
      _dynamicKellyBreakdown: {
        baseKelly,
        tolerance,
        cvar95: report.cvar95,
        scaled: computeDynamicKelly(baseKelly, report.cvar95, tolerance),
      },
      _source: "custom",
    });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[/api/risk/cvar] POST failed:", msg);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
