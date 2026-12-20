// ─── Gate vs your own trades ──────────────────────────────────────────────────
//
// The scored event calls answer "were the gate's calls right?". This answers
// the more personal question: "did MY trades do worse when the gate said
// stand aside?" Closed EdgeLog trades are bucketed by the gate decision in
// force for their currency at entry time (windows rebuilt from the logged
// QmEventCall rows: release ± prop blackout). Pure core + thin DB wrapper.

import { db } from "@/lib/db";
import { getPropConfig } from "./prop-config";

export type TradeGateBucket = "STAND_ASIDE" | "REDUCE_SIZE" | "TRADE" | "outside";

export interface GateWindowLike {
  currency: string;
  /** Epoch ms. */
  startMs: number;
  endMs: number;
  gate: string; // TRADE | REDUCE_SIZE | STAND_ASIDE
}

export interface TradeLike {
  symbol: string;
  /** Epoch ms. */
  openTimeMs: number;
  rMultiple: number;
}

export interface GateBucketStats {
  bucket: TradeGateBucket;
  trades: number;
  totalR: number;
  avgR: number | null;
  winRate: number | null;
}

export interface GateTradeScoreReport {
  buckets: GateBucketStats[];
  totalTrades: number;
}

const MAJORS = ["USD", "EUR", "GBP", "JPY", "AUD", "CHF", "CAD", "NZD"];

/** Currencies touched by a symbol, e.g. EURUSD -> [EUR, USD], XAUUSD -> [USD]. */
export function currenciesForSymbol(symbol: string): string[] {
  const norm = symbol.toUpperCase().replace(/[^A-Z]/g, "");
  const out: string[] = [];
  for (const ccy of MAJORS) {
    if (norm.startsWith(ccy) || norm.endsWith(ccy)) out.push(ccy);
  }
  return out;
}

const BUCKET_PRIORITY: TradeGateBucket[] = ["STAND_ASIDE", "REDUCE_SIZE", "TRADE"];

/** The gate bucket a trade entered under (worst matching window wins). */
export function bucketForTrade(
  trade: TradeLike,
  windows: GateWindowLike[]
): TradeGateBucket {
  const ccys = currenciesForSymbol(trade.symbol);
  if (ccys.length === 0) return "outside";
  let best: TradeGateBucket = "outside";
  for (const w of windows) {
    if (!ccys.includes(w.currency.toUpperCase())) continue;
    if (trade.openTimeMs < w.startMs || trade.openTimeMs > w.endMs) continue;
    const gate = w.gate.toUpperCase() as TradeGateBucket;
    if (!BUCKET_PRIORITY.includes(gate)) continue;
    if (best === "outside" || BUCKET_PRIORITY.indexOf(gate) < BUCKET_PRIORITY.indexOf(best)) {
      best = gate;
    }
  }
  return best;
}

/** Pure scoring: bucket closed trades by entry-time gate state. */
export function scoreTradesAgainstGate(
  trades: TradeLike[],
  windows: GateWindowLike[]
): GateTradeScoreReport {
  const order: TradeGateBucket[] = ["STAND_ASIDE", "REDUCE_SIZE", "TRADE", "outside"];
  const acc = new Map<TradeGateBucket, { trades: number; totalR: number; wins: number }>();
  for (const b of order) acc.set(b, { trades: 0, totalR: 0, wins: 0 });

  let usable = 0;
  for (const t of trades) {
    if (!Number.isFinite(t.rMultiple) || !Number.isFinite(t.openTimeMs)) continue;
    usable++;
    const bucket = bucketForTrade(t, windows);
    const row = acc.get(bucket)!;
    row.trades++;
    row.totalR += t.rMultiple;
    if (t.rMultiple > 0) row.wins++;
  }

  const buckets: GateBucketStats[] = order.map((bucket) => {
    const row = acc.get(bucket)!;
    return {
      bucket,
      trades: row.trades,
      totalR: Math.round(row.totalR * 100) / 100,
      avgR: row.trades > 0 ? Math.round((row.totalR / row.trades) * 100) / 100 : null,
      winRate:
        row.trades > 0 ? Math.round((row.wins / row.trades) * 1000) / 1000 : null,
    };
  });

  return { buckets, totalTrades: usable };
}

/** One-line-per-bucket summary for the Friday scorecard / reports. */
export function formatGateTradeLines(report: GateTradeScoreReport): string[] {
  if (report.totalTrades === 0) {
    return ["Gate vs your trades: no closed trades with R recorded yet."];
  }
  const lines: string[] = [`Gate vs your trades (n=${report.totalTrades} closed, with R):`];
  for (const b of report.buckets) {
    if (b.trades === 0) continue;
    lines.push(
      `- entered under ${b.bucket}: n=${b.trades}, avg ${b.avgR ?? "-"}R, total ${b.totalR}R, win rate ${
        b.winRate != null ? `${Math.round(b.winRate * 100)}%` : "-"
      }`
    );
  }
  return lines;
}

/** DB-backed report: closed trades joined to logged event-call windows. */
export async function getGateTradeScoreReport(
  opts: { tradeLimit?: number; callLimit?: number } = {}
): Promise<GateTradeScoreReport> {
  const blackoutMs = getPropConfig().blackoutMinutes * 60000;
  let trades: TradeLike[] = [];
  let windows: GateWindowLike[] = [];
  try {
    const tradeRows = await db.trade.findMany({
      where: { rMultiple: { not: null } },
      orderBy: { openTime: "desc" },
      take: opts.tradeLimit ?? 1000,
      select: { symbol: true, openTime: true, rMultiple: true },
    });
    trades = tradeRows
      .filter((t) => t.rMultiple != null)
      .map((t) => ({
        symbol: t.symbol,
        openTimeMs: t.openTime.getTime(),
        rMultiple: t.rMultiple!,
      }));
  } catch {
    trades = [];
  }
  try {
    const callRows = await db.qmEventCall.findMany({
      orderBy: { releaseTsUtc: "desc" },
      take: opts.callLimit ?? 3000,
      select: { currency: true, releaseTsUtc: true, gate: true },
    });
    windows = callRows.map((c) => {
      const rel = c.releaseTsUtc.getTime();
      return {
        currency: c.currency,
        startMs: rel - blackoutMs,
        endMs: rel + blackoutMs,
        gate: c.gate,
      };
    });
  } catch {
    windows = [];
  }
  return scoreTradesAgainstGate(trades, windows);
}
