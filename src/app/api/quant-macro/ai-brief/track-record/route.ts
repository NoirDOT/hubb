import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { aggregateTrackRecord, scoreGuidedCall, type GuidedOutcome } from "@/lib/quant-macro/guided-outcome";
import { fetchYahooMulti } from "@/lib/quant-macro/yahoo-fetch";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

interface ScoredSetup {
  date: string;
  briefingId: string;
  pair: string;
  direction: "Long" | "Short";
  confidence: number | null;
  outcome: GuidedOutcome;
}

/**
 * GET /api/quant-macro/ai-brief/track-record
 * Scores saved AI setup cards against real daily closes (same machinery as
 * guided calls): how often did the AI's setups hit target/stop, and does
 * its stated confidence mean anything? Setups without numeric
 * entry/stop/target are counted as unscored, never invented.
 */
export async function GET() {
  try {
    const rows = await db.qmAiBriefing
      .findMany({ orderBy: { createdAt: "desc" }, take: 30, select: { id: true, createdAt: true, setupsJson: true } })
      .catch(() => [] as Array<{ id: string; createdAt: Date; setupsJson: string }>);

    type RawSetup = {
      briefingId: string;
      dateKey: string;
      pair: string;
      ticker: string;
      direction: "Long" | "Short";
      confidence: number | null;
      entry: number | null;
      stop: number | null;
      target: number | null;
    };
    const setups: RawSetup[] = [];
    let totalSetups = 0;
    for (const row of rows) {
      let arr: any[] = [];
      try {
        arr = JSON.parse(row.setupsJson || "[]");
      } catch {
        arr = [];
      }
      if (!Array.isArray(arr)) continue;
      totalSetups += arr.length;
      for (const s of arr) {
        const sym = String(s?.pair ?? "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 6);
        if (sym.length < 6) continue;
        const dirRaw = String(s?.direction ?? "").toUpperCase();
        const direction: "Long" | "Short" = dirRaw.includes("SHORT") ? "Short" : "Long";
        const numOrNull = (v: unknown) => {
          const n = Number(v);
          return v != null && Number.isFinite(n) ? n : null;
        };
        setups.push({
          briefingId: row.id,
          dateKey: new Date(row.createdAt).toISOString().slice(0, 10),
          pair: `${sym.slice(0, 3)}/${sym.slice(3, 6)}`,
          ticker: `${sym}=X`,
          direction,
          confidence: numOrNull(s?.confidence),
          entry: numOrNull(s?.entryPrice),
          stop: numOrNull(s?.stopPrice),
          target: numOrNull(s?.targetPrice),
        });
      }
    }

    const tickers = new Set(setups.map((s) => s.ticker));
    let prices: Record<string, Array<{ timestamp: number; close: number }>> = {};
    if (tickers.size > 0) {
      const earliest = setups.reduce((m, s) => (s.dateKey < m ? s.dateKey : m), setups[0]!.dateKey);
      try {
        prices = await fetchYahooMulti([...tickers], {
          period1: new Date(new Date(earliest + "T00:00:00Z").getTime() - 86400000),
          period2: new Date(),
          interval: "1d",
        });
      } catch {
        prices = {};
      }
    }

    const scored: ScoredSetup[] = [];
    let unscored = 0;
    for (const s of setups) {
      if (s.entry == null || s.stop == null || s.target == null) {
        unscored++;
        continue;
      }
      const outcome = scoreGuidedCall(
        { dateKey: s.dateKey, decision: "guided_trade", pair: s.pair, direction: s.direction, entry: s.entry, stop: s.stop, target: s.target, riskReward: null },
        prices[s.ticker] ?? [],
      );
      scored.push({ date: s.dateKey, briefingId: s.briefingId, pair: s.pair, direction: s.direction, confidence: s.confidence, outcome });
    }

    const stats = aggregateTrackRecord(scored.map((s) => ({ outcome: s.outcome })));
    const bucketOf = (c: number | null) => (c == null ? "Low" : c >= 70 ? "High" : c >= 40 ? "Medium" : "Low");
    const byBucket = (["High", "Medium", "Low"] as const).map((b) => {
      const inBucket = scored.filter((s) => bucketOf(s.confidence) === b);
      const agg = aggregateTrackRecord(inBucket.map((s) => ({ outcome: s.outcome })));
      return { bucket: b, setups: inBucket.length, resolved: agg.resolved, hitRatePct: agg.hitRatePct, avgR: agg.avgR };
    });

    return NextResponse.json({
      stats: {
        setups: totalSetups,
        scored: scored.length,
        unscored,
        resolved: stats.resolved,
        hitRatePct: stats.hitRatePct,
        avgR: stats.avgR,
      },
      byBucket,
      recent: scored.slice(0, 15).map((s) => ({
        date: s.date,
        pair: s.pair,
        direction: s.direction,
        confidence: s.confidence,
        outcome: s.outcome,
      })),
    });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}
