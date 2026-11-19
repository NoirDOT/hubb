import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { pushToChannels } from "@/lib/edgelog/channels";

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

    const message = [
      `📊 *Weekly Recap — EdgeLog*`,
      ``,
      `*Trades:* ${trades.length} (${wins.length}W / ${losses.length}L)`,
      `*Win rate:* ${winRate}%`,
      `*Total R:* ${totalR > 0 ? "+" : ""}${totalR.toFixed(2)}R`,
      `*Net P&L:* $${netPnl.toFixed(2)}`,
      `*Adherence:* ${adherence}% (${adhered}/${trades.length} executed as written)`,
      topDemon ? `*Top demon:* ${topDemon.name} (${topDemon.count}×)` : `*Demons:* none this week 🎉`,
      beliefs.length ? `*Beliefs flagged:* ${beliefs.length}` : "",
      weekendReview?.pauseDecision === "return-to-backtest"
        ? `⚠️ *You decided to return to backtesting*`
        : weekendReview?.pauseDecision === "pause-live"
        ? `⚠️ *You decided to pause live trading*`
        : ``,
      ``,
      `Process over outcomes. Review your Process Journal entries for patterns.`,
    ].filter(Boolean).join("\n");

    const sent = await pushToChannels({
      title: "Weekly Recap",
      message,
      severity: "low",
      emoji: "📊",
    });

    return NextResponse.json({ ok: true, sent, summary: { trades: trades.length, winRate, totalR, adherence } });
  } catch (e: unknown) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : "recap failed" },
      { status: 500 }
    );
  }
}
