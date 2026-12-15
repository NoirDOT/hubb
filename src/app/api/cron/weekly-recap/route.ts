import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { pushToChannels } from "@/lib/edgelog/channels";
import { recordCronRun } from "@/lib/cron-runs";
import { aggregateTrackRecord, scoreGuidedCall, shadowEquityCurve } from "@/lib/quant-macro/guided-outcome";
import { fetchYahooMulti } from "@/lib/quant-macro/yahoo-fetch";
import { getRiskLimits } from "@/lib/edgelog/risk-settings";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// ─────────────────────────────────────────────────────────────────────────────
// /api/cron/weekly-recap — Vercel Cron, fires Sunday 18:00 UTC.
// Generates a weekly summary (trades, R, adherence, top demon, beliefs) and
// pushes it to Discord + Telegram. So you wake up Monday with your scorecard.
//
// Schedule in vercel.json: "0 18 * * 0" (Sunday 18:00 UTC)
// Secured by CRON_SECRET (same as refresh-macro).
// ─────────────────────────────────────────────────────────────────────────────

export async function GET(req: Request) {
  return runRecap(req);
}
export async function POST(req: Request) {
  return runRecap(req);
}

async function runRecap(req: Request) {
  // Auth
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret) {
    const auth = req.headers.get("authorization") || "";
    const token = auth.replace(/^Bearer\s+/i, "");
    if (token !== cronSecret) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  }

  const startedAt = new Date();
  try {
    const weekAgo = new Date(Date.now() - 7 * 86400000);
    const [trades, demons, weekendReview] = await Promise.all([
      db.trade.findMany({
        where: { openTime: { gte: weekAgo }, status: "closed" },
      }),
      db.demon.findMany({ where: { count: { gt: 0 } }, orderBy: { count: "desc" } }),
      db.weekendReview.findFirst({
        where: { weekOf: { gte: weekAgo } },
        orderBy: { weekOf: "desc" },
      }),
    ]);

    const wins = trades.filter(t => (t.netProfit ?? 0) > 0);
    const losses = trades.filter(t => (t.netProfit ?? 0) < 0);
    const totalR = trades.reduce((s, t) => s + (t.rMultiple ?? 0), 0);
    const netPnl = trades.reduce((s, t) => s + (t.netProfit ?? 0), 0);
    const winRate = trades.length ? Math.round((wins.length / trades.length) * 100) : 0;
    const adhered = trades.filter(t => t.executedAsWritten === true).length;
    const adherence = trades.length ? Math.round((adhered / trades.length) * 100) : 0;
    const topDemon = demons[0];
    const beliefs = weekendReview?.beliefsJson
      ? JSON.parse(weekendReview.beliefsJson)
      : [];

    // Structured fields -> Discord embed fields / Telegram blocks.
    const fields: Array<{ name: string; value: string; inline?: boolean }> = [
      { name: "📈 Trades", value: `${trades.length} (${wins.length}W / ${losses.length}L)`, inline: true },
      { name: "🎯 Win rate", value: `${winRate}%`, inline: true },
      { name: "🔁 Total R", value: `${totalR > 0 ? "+" : ""}${totalR.toFixed(2)}R`, inline: true },
      { name: "💰 Net P&L", value: `$${netPnl.toFixed(2)}`, inline: true },
      { name: "✅ Adherence", value: `${adherence}% (${adhered}/${trades.length} executed as written)`, inline: true },
      topDemon
        ? { name: "👹 Top demon", value: `${topDemon.name} (${topDemon.count}×)` }
        : { name: "👹 Demons", value: "none this week 🎉" },
    ];
    if (beliefs.length) fields.push({ name: "🧠 Beliefs flagged", value: String(beliefs.length), inline: true });
    if (weekendReview?.pauseDecision === "return-to-backtest") {
      fields.push({ name: "⏸️ Decision", value: "You decided to return to backtesting" });
    } else if (weekendReview?.pauseDecision === "pause-live") {
      fields.push({ name: "⏸️ Decision", value: "You decided to pause live trading" });
    }

    // Guided track-record scorecard (best-effort — never block the recap).
    try {
      const calls = await db.guidedMacroCall.findMany({ orderBy: { createdAt: "desc" }, take: 30 });
      if (calls.length > 0) {
        const tickers = new Set<string>();
        let earliest: Date | null = null;
        for (const c of calls) {
          if (c.pair) tickers.add(`${c.pair.replace("/", "")}=X`);
          const d = new Date(c.dateKey + "T00:00:00Z");
          if (!earliest || d < earliest) earliest = d;
        }
        let prices: Record<string, Array<{ timestamp: number; close: number }>> = {};
        if (tickers.size > 0 && earliest) {
          try {
            prices = await fetchYahooMulti([...tickers], {
              period1: new Date(earliest.getTime() - 86400000),
              period2: new Date(),
              interval: "1d",
            });
          } catch { prices = {}; }
        }
        const limits = await getRiskLimits();
        const scored = calls.map((c) => {
          let riskUsd = 0;
          try { riskUsd = Number(JSON.parse(c.thesisJson ?? "{}")?.card?.size?.riskUsd) || 0; } catch { /* use fallback below */ }
          const ticker = c.pair ? `${c.pair.replace("/", "")}=X` : "";
          return {
            dateKey: c.dateKey,
            decision: c.decision,
            riskUsd: riskUsd > 0 ? riskUsd : limits.perTradeAmount,
            outcome: scoreGuidedCall(
              { dateKey: c.dateKey, decision: c.decision, pair: c.pair, direction: c.direction, entry: c.entry, stop: c.stop, target: c.target, riskReward: c.riskReward },
              prices[ticker] ?? [],
            ),
          };
        });
        const stats = aggregateTrackRecord(scored);
        const shadow = shadowEquityCurve(scored, limits.equity);
        fields.push({ name: "🧭 Guided calls", value: `${stats.calls} (${stats.tradeCalls} trades · ${stats.standAside} stand-aside)`, inline: true });
        if (stats.resolved > 0) {
          fields.push({ name: "🎯 Guided hit rate", value: `${stats.hitRatePct}% · avg ${stats.avgR}R`, inline: true });
        }
        fields.push({ name: "🌗 Shadow equity", value: `$${shadow.equity.toLocaleString(undefined, { maximumFractionDigits: 0 })}`, inline: true });
      }
    } catch { /* scorecard is best-effort */ }

    const sent = await pushToChannels({
      title: "Weekly Recap",
      message: "Process over outcomes. Review your Process Journal entries for patterns.",
      severity: "low",
      emoji: "📊",
      fields,
    });

    await recordCronRun("weekly-recap", startedAt, "success");
    return NextResponse.json({ ok: true, sent, summary: { trades: trades.length, winRate, totalR, adherence } });
  } catch (e: unknown) {
    await recordCronRun("weekly-recap", startedAt, "failed", e instanceof Error ? e.message : String(e));
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : "recap failed" },
      { status: 500 }
    );
  }
}
