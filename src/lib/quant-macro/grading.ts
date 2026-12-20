// ─── Phase 5: scoring (QmEventCall + alert grading) ─────────────────────────
//
// Every event call is logged at the gate decision. Calls with a direction and a
// probability are scored against price at the horizon: Brier = (p - hit)^2.
// Alerts are graded by the 4h move of the instrument they refer to.
// Rolling quarterly Brier and hit rates by gate feed the Friday scorecard and
// the kill criteria.

import { db } from "@/lib/db";
import type { CalendarEvent } from "./types";
import { getPriceBars } from "./price-bars";
import type { Bar } from "./reaction-study-v2";
import { buildGateJson } from "./gate";
import { getAllDirectionStates } from "./direction-state";

export function brierScore(probability: number, hit: boolean): number {
  const p = Math.max(0, Math.min(1, probability));
  const y = hit ? 1 : 0;
  const s = (p - y) * (p - y);
  return Math.round(s * 10000) / 10000;
}

export function quarterKey(date: Date | string): string {
  const d = typeof date === "string" ? new Date(date) : date;
  const q = Math.floor(d.getUTCMonth() / 3) + 1;
  return `${d.getUTCFullYear()}-Q${q}`;
}

export interface ScoredCallRow {
  id: string;
  currency: string;
  eventCode: string;
  releaseTsUtc: Date;
  symbol: string | null;
  gate: string;
  direction: string;
  probability: number | null;
  horizonHours: number;
  brier: number | null;
  createdAt: Date;
}

export interface QuarterlyRow {
  quarter: string;
  n: number;
  meanBrier: number | null;
  hitRateTrade: number | null;
  hitRateStandAside: number | null;
}

/** Roll scored calls into quarters. Pure. */
export function quarterlyBrier(
  calls: Array<{ createdAt: Date | string; brier: number | null; gate: string; direction: string; hit?: boolean | null }>
): QuarterlyRow[] {
  const map = new Map<
    string,
    { n: number; briers: number[]; trade: number[]; aside: number[] }
  >();
  for (const c of calls) {
    if (c.brier == null || !Number.isFinite(c.brier)) continue;
    const qk = quarterKey(c.createdAt);
    let e = map.get(qk);
    if (!e) {
      e = { n: 0, briers: [], trade: [], aside: [] };
      map.set(qk, e);
    }
    e.n++;
    e.briers.push(c.brier);
    const hit = c.hit ?? (1 - c.brier > 0.5 ? true : null);
    if (hit != null) {
      if (c.gate === "TRADE") e.trade.push(hit ? 1 : 0);
      if (c.gate === "STAND_ASIDE") e.aside.push(hit ? 1 : 0);
    }
  }
  const avg = (xs: number[]): number | null =>
    xs.length ? Math.round((xs.reduce((s, x) => s + x, 0) / xs.length) * 1000) / 1000 : null;
  return Array.from(map.entries())
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([quarter, e]) => ({
      quarter,
      n: e.n,
      meanBrier: avg(e.briers),
      hitRateTrade: avg(e.trade),
      hitRateStandAside: avg(e.aside),
    }));
}

const CCY_SYMBOL: Record<string, string> = {
  USD: "DX-Y.NYB",
  EUR: "EURUSD=X",
  GBP: "GBPUSD=X",
  AUD: "AUDCHF=X",
  CHF: "AUDCHF=X",
  JPY: "^N225",
};

function closeAt(bars: Bar[], ms: number): number | null {
  let c: number | null = null;
  for (const b of bars) {
    if (b.tsUtc <= ms) c = b.close;
    else break;
  }
  return c;
}

/**
 * Proxy symbols that move the other way when the currency is strong.
 * AUDCHF falls when CHF rises; ^N225 falls when JPY rises.
 */
const INVERTED_PROXY = new Set(["CHF", "JPY"]);

/** Direction of the proxy symbol for a currency stance. */
export function callDirection(
  currency: string,
  stance: string | null | undefined
): "up" | "down" | "none" {
  const s = String(stance ?? "").toLowerCase();
  if (s !== "hawkish" && s !== "dovish") return "none";
  const strongIsUp = !INVERTED_PROXY.has(currency.toUpperCase());
  const strong = s === "hawkish";
  return strong === strongIsUp ? "up" : "down";
}

/**
 * Shrunk hit rate: (hits + 5) / (n + 10). No history gives 0.5, the coin
 * flip baseline. All inputs are engine numbers from past scored calls.
 */
export function shrunkHitProbability(hits: number, n: number): number {
  const p = (hits + 5) / (n + 10);
  return Math.round(Math.max(0, Math.min(1, p)) * 1000) / 1000;
}

/** Log one event call per high-impact event in the gate window. */
export async function recordEventCalls(args: {
  events: CalendarEvent[];
  now?: Date;
}): Promise<{ created: number; updated: number }> {
  const now = args.now ?? new Date();
  const gate = buildGateJson({ events: args.events, now });
  const states = await getAllDirectionStates();
  const probCache = new Map<string, number>();
  let created = 0;
  let updated = 0;

  const probabilityFor = async (ccy: string, direction: "up" | "down"): Promise<number> => {
    const key = `${ccy}|${direction}`;
    const cached = probCache.get(key);
    if (cached != null) return cached;
    let hits = 0;
    let n = 0;
    try {
      const rows = await db.qmEventCall.findMany({
        where: {
          currency: ccy,
          direction,
          scoredAt: { not: null },
          outcomeUp: { not: null },
        },
        select: { outcomeUp: true },
        take: 300,
      });
      for (const r of rows) {
        if (r.outcomeUp == null) continue;
        n++;
        if (direction === "up" ? r.outcomeUp : !r.outcomeUp) hits++;
      }
    } catch {
      // No readable history: keep the coin-flip baseline.
    }
    const p = shrunkHitProbability(hits, n);
    probCache.set(key, p);
    return p;
  };

  for (const ev of args.events) {
    const impact = String(ev.importance ?? "").toLowerCase();
    if (impact !== "high") continue;
    const iso = (ev as { release_ts_utc?: string; ts_utc?: string }).release_ts_utc ??
      (ev as { ts_utc?: string }).ts_utc;
    const releaseMs = iso
      ? Date.parse(iso)
      : ev.date && ev.time && ev.time !== "TBD"
        ? Date.parse(`${ev.date}T${ev.time}:00Z`)
        : NaN;
    if (!Number.isFinite(releaseMs)) continue;
    // Log calls only for events within the next 24h.
    if (releaseMs < now.getTime() - 4 * 3600000 || releaseMs > now.getTime() + 24 * 3600000) continue;
    const ccy = String(ev.currency ?? "").toUpperCase();
    const eventCode = `${ccy}_${String(ev.event ?? "").toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`;
    const gateDecision = gate.decisions[ccy] ?? "TRADE";

    // A call is made only before the release, from the stored direction state.
    const direction = releaseMs > now.getTime()
      ? callDirection(ccy, states[ccy]?.stance)
      : "none";
    const probability = direction === "none" ? null : await probabilityFor(ccy, direction);

    try {
      const existing = await db.qmEventCall.findUnique({
        where: {
          currency_eventCode_releaseTsUtc: {
            currency: ccy,
            eventCode,
            releaseTsUtc: new Date(releaseMs),
          },
        },
      });
      if (!existing) {
        await db.qmEventCall.create({
          data: {
            currency: ccy,
            eventCode,
            releaseTsUtc: new Date(releaseMs),
            symbol: CCY_SYMBOL[ccy] ?? "DX-Y.NYB",
            gate: gateDecision,
            direction,
            probability,
            horizonHours: 4,
            note: String(ev.event ?? ""),
          },
        });
        created++;
      } else if (existing.scoredAt == null) {
        // Fill a call that was logged before a state existed. Never touch a
        // scored call.
        const fill =
          existing.direction === "none" && direction !== "none"
            ? { direction, probability }
            : {};
        await db.qmEventCall.update({
          where: { id: existing.id },
          data: { gate: gateDecision, ...fill },
        });
        updated++;
      }
    } catch (e: unknown) {
      console.warn(
        `  [GRADING] record call failed: ${e instanceof Error ? e.message : String(e)}`
      );
    }
  }
  return { created, updated };
}

/** Score calls that are due. Only calls with a direction + probability score. */
export async function scoreEventCalls(now: Date = new Date()): Promise<{ scored: number }> {
  let scored = 0;
  try {
    const rows = await db.qmEventCall.findMany({
      where: { scoredAt: null, probability: { not: null }, direction: { not: "none" } },
      orderBy: { releaseTsUtc: "asc" },
      take: 200,
    });
    for (const call of rows) {
      const releaseMs = call.releaseTsUtc.getTime();
      const horizonMs = releaseMs + call.horizonHours * 3600000;
      if (now.getTime() < horizonMs + 15 * 60000) continue;
      const symbol = call.symbol ?? CCY_SYMBOL[call.currency] ?? "DX-Y.NYB";
      const bars = await getPriceBars(
        symbol,
        "15m",
        new Date(releaseMs - 3600000),
        new Date(horizonMs + 3600000),
        800
      );
      if (bars.length === 0) continue;
      const base = closeAt(bars, releaseMs + 15 * 60000);
      const end = closeAt(bars, horizonMs);
      if (base == null || end == null || base <= 0 || end === base) continue;
      const outcomeUp = end > base;
      const hit = call.direction === "up" ? outcomeUp : !outcomeUp;
      const brier = brierScore(call.probability ?? 0.5, hit);
      try {
        await db.qmEventCall.update({
          where: { id: call.id },
          data: { outcomeUp, brier, scoredAt: new Date() },
        });
        scored++;
      } catch {
        /* skip */
      }
    }
  } catch (e: unknown) {
    console.warn(
      `  [GRADING] scoreEventCalls failed: ${e instanceof Error ? e.message : String(e)}`
    );
  }
  return { scored };
}

export async function getScoredCalls(): Promise<ScoredCallRow[]> {
  try {
    return await db.qmEventCall.findMany({ orderBy: { releaseTsUtc: "desc" }, take: 500 });
  } catch {
    return [];
  }
}

const ALERT_SYMBOL: Record<string, string> = {
  vix: "^VIX",
  dxy: "DX-Y.NYB",
  gold: "GC=F",
  oil: "CL=F",
  tnx: "^TNX",
};

/** Grade trigger alerts by the 4h move of the instrument they refer to. */
export async function gradeAlerts(now: Date = new Date()): Promise<{ graded: number }> {
  let graded = 0;
  try {
    const rows = await db.qmAlert.findMany({
      where: {
        scoredAt: null,
        kind: { startsWith: "trigger:" },
        createdAt: { lte: new Date(now.getTime() - 4 * 3600000 - 15 * 60000) },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    for (const a of rows) {
      const key = Object.keys(ALERT_SYMBOL).find((k) => a.kind.includes(k));
      const symbol = key ? ALERT_SYMBOL[key] : "DX-Y.NYB";
      const startMs = a.createdAt.getTime();
      const bars = await getPriceBars(
        symbol,
        "15m",
        new Date(startMs - 3600000),
        new Date(startMs + 5 * 3600000),
        600
      );
      const base = closeAt(bars, startMs);
      const end = closeAt(bars, startMs + 4 * 3600000);
      if (base == null || end == null || base <= 0) continue;
      const changePct = Math.round((end / base - 1) * 10000) / 100;
      try {
        await db.qmAlert.update({
          where: { id: a.id },
          data: {
            scoredAt: new Date(),
            outcomeJson: JSON.stringify({ symbol, changePct4h: changePct }),
          },
        });
        graded++;
      } catch {
        /* skip */
      }
    }
  } catch (e: unknown) {
    console.warn(
      `  [GRADING] gradeAlerts failed: ${e instanceof Error ? e.message : String(e)}`
    );
  }
  return { graded };
}
