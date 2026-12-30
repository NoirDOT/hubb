// ─── Implications report: scored calls grouped by currency × event ───────────
//
// The feedback loop, as a table: every scored QmEventCall grouped by
// (currency, eventCode) with hit rate and a Wilson interval, so thin groups
// visibly cannot support conclusions. Pure builder + DB gatherer.

import { db } from "@/lib/db";
import { wilsonInterval } from "./reaction-scores";

export interface ScoredCallInput {
  currency: string;
  eventCode: string;
  direction: string; // up | down | none
  outcomeUp: boolean | null;
}

export interface ImplicationGroup {
  currency: string;
  eventCode: string;
  n: number;
  hits: number;
  hitRatePct: number | null;
  ciLoPct: number | null;
  ciHiPct: number | null;
}

export function buildImplicationsReport(calls: ScoredCallInput[]): ImplicationGroup[] {
  const groups = new Map<string, ImplicationGroup & { hits: number }>();
  for (const c of calls) {
    if (c.outcomeUp == null || (c.direction !== "up" && c.direction !== "down")) continue;
    const key = `${c.currency}|${c.eventCode}`;
    const g = groups.get(key) ?? {
      currency: c.currency,
      eventCode: c.eventCode,
      n: 0,
      hits: 0,
      hitRatePct: null,
      ciLoPct: null,
      ciHiPct: null,
    };
    g.n++;
    if ((c.direction === "up") === c.outcomeUp) g.hits++;
    groups.set(key, g);
  }
  return [...groups.values()]
    .map((g) => {
      const ci = wilsonInterval(g.hits, g.n);
      return {
        currency: g.currency,
        eventCode: g.eventCode,
        n: g.n,
        hits: g.hits,
        hitRatePct: Math.round((g.hits / g.n) * 1000) / 10,
        ciLoPct: ci ? Math.round(ci[0] * 1000) / 10 : null,
        ciHiPct: ci ? Math.round(ci[1] * 1000) / 10 : null,
      };
    })
    .sort((a, b) => b.n - a.n);
}

export async function getImplicationsReport(): Promise<ImplicationGroup[]> {
  try {
    const calls = await db.qmEventCall.findMany({
      where: { outcomeUp: { not: null } },
      select: { currency: true, eventCode: true, direction: true, outcomeUp: true },
      take: 10000,
    });
    return buildImplicationsReport(calls);
  } catch {
    return [];
  }
}
