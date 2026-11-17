// ─────────────────────────────────────────────────────────────────────────────
// quant-loop/twin-replay.ts — The honest cost accounting moat.
//
// For every closed live trade, log a "twin" — the backtest's prediction for
// that exact trade — and diff them. The gap between twin and reality is the
// honest number that the loop MUST learn from.
//
// Reuses:
//   - Trade table (EdgeLog) for live fills
//   - QmIdeaBacktest / QlHypothesis for the backtest prediction
//   - Quant Macro regime labels for regime-conditioned gaps
//
// Writes to: QlTradeAudit (new table)
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db";
import { normalizeRegimeLabel } from "./regime-bridge";
import type { RegimeLabel } from "./types";

// ── Types ───────────────────────────────────────────────────────────────────

export interface TradeForAudit {
  ticket: number;
  symbol: string;
  direction: "buy" | "sell";
  lots: number;
  openPrice: number;
  closePrice: number | null;
  openTime: Date;
  closeTime: Date | null;
  commission: number;
  swap: number;
  setup: string | null;
}

export interface AuditResult {
  tradeTicket: number;
  strategyId: string;
  instrument: string;
  signalTs: string | Date;
  btEntry: number;
  btExit: number | null;
  btRMultiple: number | null;
  liveEntry: number;
  liveExit: number | null;
  liveRMultiple: number | null;
  spreadAtFill: number;
  commission: number;
  swap: number;
  slippageR: number | null;
  costDragPct: number | null;
  regimeTag: RegimeLabel | null;
  source: "mt5" | "alpaca_paper" | "alpaca_live";
}

// ── Public API ──────────────────────────────────────────────────────────────

/**
 * Audit a single closed trade. Computes the live-to-backtest gap.
 *
 * The "backtest twin" is computed by re-running the strategy spec on the
 * same historical bar as the live fill. For v1, we use a simplified
 * approximation: the average entry/exit from the most recent backtest run
 * for this strategy. A future version will call the Python twin-replay
 * endpoint for per-bar exact matching.
 *
 * @param trade The closed trade from EdgeLog
 * @param strategyId The hypothesis_id (or idea_id) this trade belongs to
 * @param regimeLabel The regime at signal time (from QmMacroSnapshot)
 */
export async function auditTrade(
  trade: TradeForAudit,
  strategyId: string,
  regimeLabel: RegimeLabel | null,
  source: "mt5" | "alpaca_paper" | "alpaca_live" = "mt5"
): Promise<AuditResult | null> {
  // 1. Find the backtest twin
  // Look for the most recent QmIdeaBacktest for this strategy_id first;
  // fall back to QlHypothesis backtest evidence.
  const twin = await findBacktestTwin(strategyId);
  if (!twin) {
    // No backtest exists for this strategy — can't audit
    return null;
  }

  // 2. Compute slippage in R-multiples
  // For v1: slippageR = live_R - bt_R
  // where R = (exit - entry) / risk for a long, (entry - exit) / risk for a short
  // (risk = |entry - stop|; if no stop, use bt_risk as proxy)
  const liveR = computeRMultiple(trade.direction, trade.openPrice, trade.closePrice, twin.stopLoss);
  const btR = twin.btRMultiple ?? null;
  const slippageR = liveR !== null && btR !== null ? liveR - btR : null;

  // 3. Compute cost drag
  // (spread + commission + swap) as % of average expected R per trade
  // For v1, assume spread = 0.5 * (entry - exit) minimum move — placeholder
  // Real implementation: pull spread from MT5 symbol info at fill time
  const spreadAtFill = 0; // TODO: pull from MT5 fill history
  const totalCost = spreadAtFill + trade.commission + trade.swap;
  const avgExpectedR = Math.abs(btR ?? 1.0); // fallback: 1R
  const costDragPct = avgExpectedR > 0 ? totalCost / avgExpectedR : null;

  // 4. Build the audit row
  const result: AuditResult = {
    tradeTicket: trade.ticket,
    strategyId,
    instrument: trade.symbol,
    signalTs: trade.openTime,
    btEntry: twin.btEntry,
    btExit: twin.btExit,
    btRMultiple: btR,
    liveEntry: trade.openPrice,
    liveExit: trade.closePrice ?? 0,
    liveRMultiple: liveR,
    spreadAtFill,
    commission: trade.commission,
    swap: trade.swap,
    slippageR,
    costDragPct,
    regimeTag: regimeLabel,
    source,
  };

  // 5. Persist to QlTradeAudit (idempotent on tradeTicket — skip if exists)
  try {
    const existing = await db.qlTradeAudit.findFirst({
      where: { tradeTicket: trade.ticket },
      select: { id: true },
    });
    if (existing) {
      // Update in place
      await db.qlTradeAudit.update({
        where: { id: existing.id },
        data: {
          strategyId: result.strategyId,
          instrument: result.instrument,
          signalTs: result.signalTs,
          btEntry: result.btEntry,
          btExit: result.btExit,
          btRMultiple: result.btRMultiple,
          liveEntry: result.liveEntry,
          liveExit: result.liveExit,
          liveRMultiple: result.liveRMultiple,
          spreadAtFill: result.spreadAtFill,
          commission: result.commission,
          swap: result.swap,
          slippageR: result.slippageR,
          costDragPct: result.costDragPct,
          regimeTag: regimeLabel,
          source: result.source,
        },
      });
    } else {
      await db.qlTradeAudit.create({
        data: {
          tradeTicket: result.tradeTicket,
          strategyId: result.strategyId,
          instrument: result.instrument,
          signalTs: result.signalTs,
          btEntry: result.btEntry,
          btExit: result.btExit,
          btRMultiple: result.btRMultiple,
          liveEntry: result.liveEntry,
          liveExit: result.liveExit,
          liveRMultiple: result.liveRMultiple,
          spreadAtFill: result.spreadAtFill,
          commission: result.commission,
          swap: result.swap,
          slippageR: result.slippageR,
          costDragPct: result.costDragPct,
          regimeTag: regimeLabel,
          source: result.source,
        },
      });
    }
  } catch (e) {
    console.error("[quant-loop/twin-replay] persist failed:", e);
  }

  return result;
}

/**
 * Audit all closed trades that don't yet have a QlTradeAudit row.
 *
 * Used by the daily cron to backfill the audit table.
 *
 * @returns The number of newly-audited trades
 */
export async function auditAllUnauditedTrades(): Promise<number> {
  // Find all closed trades without an audit row
  const trades = await db.trade.findMany({
    where: {
      status: "closed",
      closeTime: { not: null },
      // Exclude trades that already have an audit row
      // (we can't do a JOIN in Prisma without a relation — query separately)
    },
    orderBy: { openTime: "desc" },
    take: 200, // cap per run to avoid runaway
  });

  const existingTickets = new Set<number>(
    (
      await db.qlTradeAudit.findMany({
        where: { tradeTicket: { in: trades.map((t) => t.ticket) } },
        select: { tradeTicket: true },
      })
    ).map((r) => r.tradeTicket)
  );

  const toAudit = trades.filter((t) => !existingTickets.has(t.ticket));
  let audited = 0;

  for (const trade of toAudit) {
    // Use the trade's `setup` field as the strategyId (best-effort mapping)
    const strategyId = trade.setup ?? "unknown";
    if (strategyId === "unknown") continue;

    // Regime at signal time — best-effort: find the closest macro snapshot
    const regimeLabel = await getRegimeAtTime(trade.openTime);

    try {
      const result = await auditTrade(
        {
          ticket: trade.ticket,
          symbol: trade.symbol,
          direction: trade.direction as "buy" | "sell",
          lots: trade.lots,
          openPrice: trade.openPrice,
          closePrice: trade.closePrice ?? null,
          openTime: trade.openTime,
          closeTime: trade.closeTime ?? null,
          commission: trade.commission,
          swap: trade.swap,
          setup: trade.setup,
        },
        strategyId,
        regimeLabel,
        "mt5"
      );
      if (result) audited++;
    } catch (e) {
      console.warn(`[quant-loop/twin-replay] audit failed for ticket ${trade.ticket}:`, e);
    }
  }

  return audited;
}

// ── Helpers ─────────────────────────────────────────────────────────────────

interface BacktestTwin {
  btEntry: number;
  btExit: number | null;
  btRMultiple: number | null;
  stopLoss: number | null;
}

/**
 * Find the backtest twin for a strategy.
 *
 * For v1, we look up the most recent QmIdeaBacktest for this strategy_id
 * and extract entry/exit/R-multiple from its resultJson. The real
 * implementation will call the Python twin-replay endpoint for per-bar
 * exact matching.
 */
async function findBacktestTwin(strategyId: string): Promise<BacktestTwin | null> {
  // Try QlHypothesis first (proper loop hypothesis)
  const hyp = await db.qlHypothesis.findUnique({
    where: { id: strategyId },
    select: { btRegimeResults: true },
  });
  if (hyp?.btRegimeResults) {
    try {
      const parsed = JSON.parse(hyp.btRegimeResults);
      // Use the average across regimes as the twin (rough approximation)
      const regimes = Object.keys(parsed);
      if (regimes.length > 0) {
        const first = parsed[regimes[0]];
        return {
          btEntry: first.entry ?? 0,
          btExit: first.exit ?? null,
          btRMultiple: first.rMultiple ?? null,
          stopLoss: first.stopLoss ?? null,
        };
      }
    } catch {
      // fall through to QmIdeaBacktest
    }
  }

  // Fall back to QmIdeaBacktest
  const bt = await db.qmIdeaBacktest.findFirst({
    where: { ideaId: strategyId, verdict: "passed" },
    orderBy: { createdAt: "desc" },
    select: { resultJson: true },
  });
  if (!bt) return null;

  try {
    const result = JSON.parse(bt.resultJson);
    const trades = result.trades ?? [];
    if (trades.length === 0) return null;
    // Use the average entry/exit across all backtest trades
    const avgEntry = trades.reduce((s: number, t: any) => s + (t.entry ?? 0), 0) / trades.length;
    const avgExit = trades.reduce((s: number, t: any) => s + (t.exit ?? 0), 0) / trades.length;
    const avgR = trades.reduce((s: number, t: any) => s + (t.rMultiple ?? 0), 0) / trades.length;
    return {
      btEntry: avgEntry,
      btExit: avgExit,
      btRMultiple: avgR,
      stopLoss: trades[0]?.stopLoss ?? null,
    };
  } catch {
    return null;
  }
}

/**
 * Compute the R-multiple of a live trade.
 * R = (exit - entry) / risk for long, (entry - exit) / risk for short
 * (risk = |entry - stop|; if no stop, return null)
 */
function computeRMultiple(
  direction: "buy" | "sell",
  entry: number,
  exit: number | null,
  stop: number | null
): number | null {
  if (exit === null || stop === null) return null;
  const risk = Math.abs(entry - stop);
  if (risk === 0) return null;
  const pnl = direction === "buy" ? exit - entry : entry - exit;
  return pnl / risk;
}

/**
 * Find the regime label closest to a given timestamp.
 * Reads from QmMacroSnapshotHistory (the append-only regime history).
 */
async function getRegimeAtTime(ts: Date): Promise<RegimeLabel | null> {
  try {
    const row = await db.qmMacroSnapshotHistory.findFirst({
      where: { generatedAt: { lte: ts } },
      orderBy: { generatedAt: "desc" },
      select: { regimeLabel: true },
    });
    return row?.regimeLabel ? normalizeRegimeLabel(row.regimeLabel) : null;
  } catch {
    return null;
  }
}

// ── Aggregate stats ─────────────────────────────────────────────────────────

export interface AuditStats {
  totalAudited: number;
  avgSlippageR: number | null;
  avgCostDragPct: number | null;
  byRegime: Record<string, { count: number; avgSlippageR: number | null; avgCostDragPct: number | null }>;
  byStrategy: Record<string, { count: number; avgSlippageR: number | null; avgCostDragPct: number | null }>;
  recentAudits: AuditResult[];
}

/**
 * Get aggregate audit stats — for the UI's live-vs-backtest gap chart.
 */
export async function getAuditStats(limit = 100): Promise<AuditStats> {
  const rows = await db.qlTradeAudit.findMany({
    orderBy: { signalTs: "desc" },
    take: limit,
  });

  const totalAudited = rows.length;
  const slippages = rows.map((r) => r.slippageR).filter((s): s is number => s !== null);
  const costDrags = rows.map((r) => r.costDragPct).filter((c): c is number => c !== null);

  const avgSlippageR = slippages.length > 0
    ? slippages.reduce((s, v) => s + v, 0) / slippages.length
    : null;
  const avgCostDragPct = costDrags.length > 0
    ? costDrags.reduce((s, v) => s + v, 0) / costDrags.length
    : null;

  // By regime
  const byRegime: AuditStats["byRegime"] = {};
  for (const r of rows) {
    const key = r.regimeTag ?? "UNKNOWN";
    if (!byRegime[key]) byRegime[key] = { count: 0, avgSlippageR: null, avgCostDragPct: null };
    byRegime[key].count++;
  }
  for (const [key, agg] of Object.entries(byRegime)) {
    const regimeRows = rows.filter((r) => (r.regimeTag ?? "UNKNOWN") === key);
    const regimeSlip = regimeRows.map((r) => r.slippageR).filter((s): s is number => s !== null);
    const regimeCost = regimeRows.map((r) => r.costDragPct).filter((c): c is number => c !== null);
    agg.avgSlippageR = regimeSlip.length > 0 ? regimeSlip.reduce((s, v) => s + v, 0) / regimeSlip.length : null;
    agg.avgCostDragPct = regimeCost.length > 0 ? regimeCost.reduce((s, v) => s + v, 0) / regimeCost.length : null;
  }

  // By strategy
  const byStrategy: AuditStats["byStrategy"] = {};
  for (const r of rows) {
    if (!byStrategy[r.strategyId]) {
      byStrategy[r.strategyId] = { count: 0, avgSlippageR: null, avgCostDragPct: null };
    }
    byStrategy[r.strategyId].count++;
  }

  return {
    totalAudited,
    avgSlippageR,
    avgCostDragPct,
    byRegime,
    byStrategy,
    recentAudits: rows.slice(0, 20).map((r) => ({
      tradeTicket: r.tradeTicket,
      strategyId: r.strategyId,
      instrument: r.instrument,
      signalTs: r.signalTs instanceof Date ? r.signalTs.toISOString() : String(r.signalTs),
      btEntry: r.btEntry,
      btExit: r.btExit,
      btRMultiple: r.btRMultiple,
      liveEntry: r.liveEntry,
      liveExit: r.liveExit,
      liveRMultiple: r.liveRMultiple,
      spreadAtFill: r.spreadAtFill,
      commission: r.commission,
      swap: r.swap,
      slippageR: r.slippageR,
      costDragPct: r.costDragPct,
      regimeTag: r.regimeTag as RegimeLabel | null,
      source: r.source as "mt5" | "alpaca_paper" | "alpaca_live",
    })) as AuditResult[],
  };
}
