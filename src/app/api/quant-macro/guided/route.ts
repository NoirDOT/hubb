import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getMacroSnapshot } from "@/lib/quant-macro/persist";
import { buildGuidedThesis, type GuidedThesis } from "@/lib/quant-macro/guided-thesis";
import { aggregateTrackRecord, scoreGuidedCall, type GuidedOutcome } from "@/lib/quant-macro/guided-outcome";
import { getRiskLimits } from "@/lib/edgelog/risk-settings";
import { fetchYahooMulti } from "@/lib/quant-macro/yahoo-fetch";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import bundledSnapshot from "@/data/macro_last_live.json";

export const dynamic = "force-dynamic";

async function loadSnapshot(): Promise<Record<string, any>> {
  const dbSnapshot = await getMacroSnapshot().catch(() => null);
  if (dbSnapshot) return dbSnapshot as Record<string, any>;
  const bundled = bundledSnapshot as { timestamp?: string } | null;
  if (bundled && typeof bundled.timestamp === "string") {
    return { ...bundled, _source: "snapshot" };
  }
  return { _source: "sample", timestamp: new Date().toISOString() };
}

async function buildLive(): Promise<{ thesis: GuidedThesis; risk: { equity: number; riskPct: number; riskUsd: number; source: string } }> {
  const snapshot = await loadSnapshot();
  const limits = await getRiskLimits();
  const risk = { equity: limits.equity, riskPct: limits.perTradePct, riskUsd: limits.perTradeAmount };
  return { thesis: buildGuidedThesis(snapshot, risk, new Date()), risk: { ...risk, source: limits.source } };
}

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

type CallRow = {
  id: string;
  dateKey: string;
  decision: string;
  pair: string | null;
  direction: string | null;
  confidence: string;
  entry: number | null;
  stop: number | null;
  target: number | null;
  riskReward: number | null;
  createdAt: Date;
};

async function withOutcomes(calls: CallRow[]): Promise<Array<CallRow & { outcome: GuidedOutcome }>> {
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
      const p1 = new Date(earliest.getTime() - 24 * 60 * 60 * 1000);
      prices = await fetchYahooMulti([...tickers], { period1: p1, period2: new Date(), interval: "1d" });
    } catch {
      prices = {};
    }
  }
  return calls.map((c) => {
    const ticker = c.pair ? `${c.pair.replace("/", "")}=X` : "";
    const candles = prices[ticker] ?? [];
    const outcome = scoreGuidedCall(
      {
        dateKey: c.dateKey,
        decision: c.decision,
        pair: c.pair,
        direction: c.direction,
        entry: c.entry,
        stop: c.stop,
        target: c.target,
        riskReward: c.riskReward,
      },
      candles,
    );
    return { ...c, outcome };
  });
}

export async function GET() {
  try {
    const { thesis, risk } = await buildLive();
    const key = todayKey();
    const savedTodayRow = await db.guidedMacroCall.findUnique({ where: { dateKey: key } }).catch(() => null);
    const rows = await db.guidedMacroCall
      .findMany({ orderBy: { createdAt: "desc" }, take: 30 })
      .catch(() => [] as CallRow[]);
    const history = await withOutcomes(rows as CallRow[]);
    const stats = aggregateTrackRecord(history.map((h) => ({ outcome: h.outcome })));
    return NextResponse.json({
      live: thesis,
      savedToday: savedTodayRow
        ? { id: savedTodayRow.id, dateKey: savedTodayRow.dateKey, decision: savedTodayRow.decision, pair: savedTodayRow.pair, direction: savedTodayRow.direction, confidence: savedTodayRow.confidence }
        : null,
      history: history.map((h) => ({
        id: h.id,
        dateKey: h.dateKey,
        decision: h.decision,
        pair: h.pair,
        direction: h.direction,
        confidence: h.confidence,
        entry: h.entry,
        stop: h.stop,
        target: h.target,
        outcome: h.outcome,
      })),
      stats,
      riskSettings: risk,
    });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}

export async function POST(req: Request) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anonymous";
  const rl = rateLimit(`post:guided:${ip}`, 5);
  if (!rl.ok) {
    return NextResponse.json({ error: "Rate limit exceeded. Retry shortly." }, { status: 429 });
  }
  try {
    const { thesis } = await buildLive();
    const key = todayKey();
    const existing = await db.guidedMacroCall.findUnique({ where: { dateKey: key } });
    if (existing) {
      return NextResponse.json({ saved: existing, alreadySaved: true, live: thesis });
    }
    const saved = await db.guidedMacroCall.create({
      data: {
        dateKey: key,
        decision: thesis.decision,
        pair: thesis.card?.pair ?? thesis.candidatePair?.replace(/^(Long|Short)\s+/, "") ?? null,
        direction: thesis.card?.direction ?? thesis.candidateDirection ?? null,
        confidence: thesis.confidence,
        entry: thesis.card?.trigger ?? null,
        stop: thesis.card?.stop ?? null,
        target: thesis.card?.target ?? null,
        riskReward: thesis.card?.riskReward ?? null,
        thesisJson: JSON.stringify(thesis),
      },
    });
    return NextResponse.json({ saved, alreadySaved: false, live: thesis });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}
