import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getMacroSnapshot, getMacroSnapshotHistory } from "@/lib/quant-macro/persist";
import { buildGuidedThesis, type GuidedThesis } from "@/lib/quant-macro/guided-thesis";
import { aggregateTrackRecord, scoreGuidedCall, shadowEquityCurve, type GuidedOutcome } from "@/lib/quant-macro/guided-outcome";
import { getRiskLimits } from "@/lib/edgelog/risk-settings";
import { fetchYahooMulti } from "@/lib/quant-macro/yahoo-fetch";
import { fetchCalendar } from "@/lib/quant-macro/calendar";
import { calendarEventMs, watDateKey, watParts } from "@/lib/quant-macro/wat-time";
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

function parseSnapTs(v: unknown): number {
  if (typeof v !== "string") return NaN;
  return new Date(v.replace(" ", "T").replace(" UTC", "Z")).getTime();
}

export interface TodayEvent {
  /** Release time in UTC (HH:MM). */
  time: string;
  /** Release time in West Africa Time (HH:MM, UTC+1). */
  timeWat: string;
  /** UTC calendar date of the release (used to merge live actuals). */
  utcDate: string;
  currency: string;
  event: string;
  importance: string;
  forecast: string;
  previous: string;
  actual: string;
}

function todaysEventsOf(snapshot: Record<string, any>): TodayEvent[] {
  // "Today" is the WAT calendar day (UTC+1), not the UTC day.
  const todayWat = watDateKey(new Date());
  const cal: any[] = Array.isArray(snapshot?.calendar) ? snapshot.calendar : [];
  return cal
    .filter((e) => {
      if (!(e?.importance === "high" || e?.importance === "medium")) return false;
      const ms = calendarEventMs(e);
      return ms != null && watDateKey(ms) === todayWat;
    })
    .map((e) => {
      const ms = calendarEventMs(e) as number;
      const w = watParts(ms);
      return {
        time: String(e.time ?? ""),
        timeWat: w?.time ?? String(e.time ?? ""),
        utcDate: new Date(ms).toISOString().slice(0, 10),
        currency: String(e.currency ?? ""),
        event: String(e.event ?? ""),
        importance: String(e.importance ?? ""),
        forecast: String(e.forecast ?? ""),
        previous: String(e.previous ?? ""),
        actual: String(e.actual ?? ""),
      };
    })
    .sort((a, b) => a.timeWat.localeCompare(b.timeWat));
}

export interface SnapshotChange {
  label: string;
  from: string;
  to: string;
}

function computeChanges(cur: any, prev: any): SnapshotChange[] {
  const out: SnapshotChange[] = [];
  const cr = cur?.regime?.regime_label;
  const pr = prev?.regime?.regime_label;
  if (cr && pr && cr !== pr) out.push({ label: "Regime", from: String(pr), to: String(cr) });

  const deltas: Array<{ ccy: string; d: number; from: number; to: number }> = [];
  for (const ccy of ["USD", "EUR", "GBP", "JPY", "AUD", "CAD", "NZD", "CHF"]) {
    const cv = Number(cur?.composite?.[ccy]);
    const pv = Number(prev?.composite?.[ccy]);
    if (Number.isFinite(cv) && Number.isFinite(pv) && Math.abs(cv - pv) >= 0.15) {
      deltas.push({ ccy, d: Math.abs(cv - pv), from: pv, to: cv });
    }
  }
  deltas.sort((a, b) => b.d - a.d);
  for (const d of deltas.slice(0, 4)) {
    out.push({ label: `${d.ccy} score`, from: d.from.toFixed(2), to: d.to.toFixed(2) });
  }

  for (const ccy of ["EUR", "GBP", "JPY", "AUD", "CAD", "NZD", "CHF", "USD"]) {
    const cc = cur?.cot?.[ccy];
    const pc = prev?.cot?.[ccy];
    if (!cc || !pc) continue;
    if (Boolean(cc.crowded) !== Boolean(pc.crowded)) {
      out.push({
        label: `${ccy} COT crowded`,
        from: pc.crowded ? "crowded" : "not crowded",
        to: cc.crowded ? "crowded" : "not crowded",
      });
    } else if (Number(pc.net_long_k) && Number(cc.net_long_k) && Math.sign(Number(pc.net_long_k)) !== Math.sign(Number(cc.net_long_k))) {
      out.push({ label: `${ccy} COT net`, from: `${pc.net_long_k}k`, to: `${cc.net_long_k}k` });
    }
  }
  return out.slice(0, 6);
}

function riskUsdOf(row: CallRow & { thesisJson?: string }, fallback: number): number {
  try {
    const parsed = row.thesisJson ? JSON.parse(row.thesisJson) : null;
    const v = Number(parsed?.card?.size?.riskUsd);
    return Number.isFinite(v) && v > 0 ? v : fallback;
  } catch {
    return fallback;
  }
}

async function buildLive(): Promise<{
  thesis: GuidedThesis;
  risk: { equity: number; riskPct: number; riskUsd: number; source: string };
  stats: ReturnType<typeof aggregateTrackRecord> & { shadowEquity: number; shadowCurve: Array<{ dateKey: string; equity: number }> };
  history: Array<CallRow & { outcome: GuidedOutcome }>;
  cotStale: { asof: string | null; ageDays: number | null; stale: boolean };
  snapshotInfo: { at: string | null; source: string; ageHours: number | null; stale: boolean };
  regime: { label: string; vix: number | null; hyOas: number | null; pRiskOff: number | null };
  todaysEvents: TodayEvent[];
  changes: SnapshotChange[];
  previousAt: string | null;
}> {
  const snapshot = await loadSnapshot();
  const limits = await getRiskLimits();
  const risk = { equity: limits.equity, riskPct: limits.perTradePct, riskUsd: limits.perTradeAmount };

  const rows = await db.guidedMacroCall
    .findMany({ orderBy: { createdAt: "desc" }, take: 30 })
    .catch(() => [] as CallRow[]);
  const history = await withOutcomes(rows as CallRow[]);
  const baseStats = aggregateTrackRecord(history.map((h) => ({ outcome: h.outcome })));
  const shadow = shadowEquityCurve(
    history.map((h) => ({
      dateKey: h.dateKey,
      decision: h.decision,
      riskUsd: riskUsdOf(h as CallRow & { thesisJson?: string }, limits.perTradeAmount),
      outcome: h.outcome,
    })),
    limits.equity,
  );
  const stats = { ...baseStats, shadowEquity: shadow.equity, shadowCurve: shadow.curve };

  const thesis = buildGuidedThesis(snapshot, risk, new Date(), {
    resolved: baseStats.resolved,
    hitRatePct: baseStats.hitRatePct,
  });

  // Snapshot freshness: the health-check cron alerts at 36h, and the page
  // banners anything older (or non-live source) so stale data never
  // quietly drives a decision.
  const snapAtRaw = snapshot?.timestamp;
  const snapAtMs = snapAtRaw
    ? new Date(String(snapAtRaw).replace(" ", "T").replace(" UTC", "Z")).getTime()
    : NaN;
  const snapAgeHours = Number.isFinite(snapAtMs)
    ? Math.round(((Date.now() - snapAtMs) / 3600000) * 10) / 10
    : null;
  const snapSource = String(snapshot?._source ?? "unknown");
  const snapshotInfo = {
    at: snapAtRaw ? String(snapAtRaw) : null,
    source: snapSource,
    ageHours: snapAgeHours,
    stale: snapAgeHours == null || snapAgeHours > 36 || snapSource !== "live",
  };

  // Today's releases + what changed vs the previous snapshot run.
  const todaysEvents = todaysEventsOf(snapshot);
  // Merge printed actuals from the live ForexFactory feed (the 06:00
  // snapshot predates today's US prints; actuals land here intraday).
  try {
    const live = await fetchCalendar();
    if (live.length > 0) {
      const byKey = new Map(live.map((e) => [`${e.date}|${e.currency}|${e.event}`, e]));
      for (const ev of todaysEvents) {
        const hit = byKey.get(`${ev.utcDate}|${ev.currency}|${ev.event}`) as any;
        if (hit && String(hit.actual ?? "").trim()) ev.actual = String(hit.actual);
      }
    }
  } catch { /* live merge best-effort */ }
  let changes: SnapshotChange[] = [];
  let previousAt: string | null = null;
  try {
    const hist = await getMacroSnapshotHistory(5, true);
    const curMs = parseSnapTs(snapshot?.timestamp);
    const prevEntry = Number.isFinite(curMs)
      ? hist.find((h) => h.generatedAt.getTime() < curMs)
      : hist[1];
    if (prevEntry?.payload) {
      previousAt = prevEntry.generatedAt.toISOString();
      changes = computeChanges(snapshot, prevEntry.payload);
    }
  } catch {
    // History is best-effort context — never block the brief on it.
  }

  const cotAsofRaw = snapshot?.data_quality?.cot_asof;
  const cotAsof = typeof cotAsofRaw === "string" && cotAsofRaw ? cotAsofRaw.slice(0, 10) : null;
  const cotAgeDays = cotAsof ? Math.floor((Date.now() - new Date(cotAsof + "T00:00:00Z").getTime()) / 86400000) : null;
  const numOrNull = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const regime = {
    label: String(snapshot?.regime?.regime_label ?? "UNKNOWN"),
    vix: numOrNull(snapshot?.regime?.vix),
    hyOas: numOrNull(snapshot?.regime?.hy_oas),
    pRiskOff: numOrNull(snapshot?.regime?.p_risk_off),
  };
  return {
    thesis,
    risk: { ...risk, source: limits.source },
    stats,
    history,
    cotStale: { asof: cotAsof, ageDays: cotAgeDays, stale: cotAgeDays != null && cotAgeDays > 10 },
    snapshotInfo,
    regime,
    todaysEvents,
    changes,
    previousAt,
  };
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
  thesisJson?: string;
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
    const { thesis, risk, stats, history, cotStale, snapshotInfo, regime, todaysEvents, changes, previousAt } = await buildLive();
    const key = todayKey();
    const savedTodayRow = await db.guidedMacroCall.findUnique({ where: { dateKey: key } }).catch(() => null);
    return NextResponse.json({
      live: thesis,
      savedToday: savedTodayRow
        ? {
            id: savedTodayRow.id, dateKey: savedTodayRow.dateKey, decision: savedTodayRow.decision,
            pair: savedTodayRow.pair, direction: savedTodayRow.direction, confidence: savedTodayRow.confidence,
            cronCreated: (() => { try { return JSON.parse(savedTodayRow.thesisJson ?? "{}")._cronCreated === true; } catch { return false; } })(),
          }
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
      cotStale,
      snapshotInfo,
      regime,
      todaysEvents,
      changes,
      previousAt,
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
      // A cron-created morning record can be replaced by the user's own
      // Save; a human-saved call is never overwritten.
      let cronCreated = false;
      try { cronCreated = JSON.parse(existing.thesisJson ?? "{}")._cronCreated === true; } catch { /* manual row */ }
      if (!cronCreated) {
        return NextResponse.json({ saved: existing, alreadySaved: true, live: thesis });
      }
      const replaced = await db.guidedMacroCall.update({
        where: { id: existing.id },
        data: {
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
      return NextResponse.json({ saved: replaced, alreadySaved: false, replacedCron: true, live: thesis });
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
