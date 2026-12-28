// ─── /api/quant-macro/all-reactions ─────────────────────────────────────────
//
// Every stored measured reaction row, grouped by event code AND surprise
// kind (consensus/proxy are shown in separate groups, never pooled) — even
// when no event is inside the gate's 24h window. Read-only; the Advisor
// page's "All stored measured reactions" section consumes this.

import { NextResponse } from "next/server";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export interface AllReactionGroup {
  eventCode: string;
  surpriseKind: string;
  rows: Array<{
    pair: string;
    family: string;
    tier: string;
    n: number;
    drift1dPct: number | null;
    drift5dPct: number | null;
    signConsistency: number | null;
    whipsawRangePct: number | null;
    confidence: string;
    measuredAt: string;
    drift1hPct: number | null;
    n1h: number | null;
    drift21dPct: number | null;
    n21d: number | null;
    signConsistency21d: number | null;
  }>;
}

export async function GET() {
  try {
    const rows = await db.qmEventReaction.findMany({
      orderBy: { measuredAt: "desc" },
      take: 200,
      select: {
        pair: true,
        eventCode: true,
        surpriseKind: true,
        family: true,
        tier: true,
        n: true,
        drift1dPct: true,
        drift5dPct: true,
        signConsistency: true,
        whipsawRangePct: true,
        confidence: true,
        measuredAt: true,
        drift1hPct: true,
        n1h: true,
        drift21dPct: true,
        n21d: true,
        signConsistency21d: true,
      },
    });

    const groups = new Map<string, AllReactionGroup>();
    for (const r of rows) {
      // Hidden: non-US proxy rows. Their FRED release dates are OECD load
      // dates, not real release instants, so the measurements are unreliable.
      // (Measurement already excludes them; this hides rows stored before
      // the quarantine. Remove when a non-US series is date-verified.)
      if (r.surpriseKind === "proxy" && /^(EUR|GBP|JPY)_/.test(r.eventCode)) continue;
      const kind = r.surpriseKind || "consensus";
      const key = `${r.eventCode}|${kind}`;
      let group = groups.get(key);
      if (!group) {
        group = { eventCode: r.eventCode, surpriseKind: kind, rows: [] };
        groups.set(key, group);
      }
      group.rows.push({
        pair: r.pair,
        family: r.family,
        tier: r.tier,
        n: r.n,
        drift1dPct: r.drift1dPct,
        drift5dPct: r.drift5dPct,
        signConsistency: r.signConsistency,
        whipsawRangePct: r.whipsawRangePct,
        confidence: r.confidence,
        measuredAt: r.measuredAt.toISOString(),
        drift1hPct: r.drift1hPct,
        n1h: r.n1h,
        drift21dPct: r.drift21dPct,
        n21d: r.n21d,
        signConsistency21d: r.signConsistency21d,
      });
    }

    const sorted = Array.from(groups.values()).sort((a, b) =>
      a.eventCode === b.eventCode
        ? a.surpriseKind.localeCompare(b.surpriseKind)
        : a.eventCode.localeCompare(b.eventCode)
    );

    const visibleTotal = sorted.reduce((s, g) => s + g.rows.length, 0);
    return NextResponse.json({ groups: sorted, total: visibleTotal });
  } catch (e: unknown) {
    // e.g. surpriseKind column not pushed yet — degrade to an honest empty.
    return NextResponse.json(
      {
        groups: [],
        total: 0,
        error: e instanceof Error ? e.message : "all-reactions failed",
      },
      { status: 200 }
    );
  }
}
