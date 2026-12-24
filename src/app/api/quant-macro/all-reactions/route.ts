import { NextResponse } from "next/server";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    const rows = await db.qmEventReaction.findMany({
      orderBy: { measuredAt: "desc" },
      take: 200,
      select: {
        pair: true,
        eventCode: true,
        family: true,
        tier: true,
        n: true,
        drift1dPct: true,
        drift5dPct: true,
        signConsistency: true,
        whipsawRangePct: true,
        confidence: true,
        surpriseKind: true,
      },
    });

    // Group by eventCode + surpriseKind
    const byEvent: Record<string, { surpriseKind: string; rows: any[] }> = {};
    for (const r of rows) {
      const key = `${r.eventCode}|${r.surpriseKind}`;
      if (!byEvent[key]) {
        byEvent[key] = { surpriseKind: r.surpriseKind, rows: [] };
      }
      const list = byEvent[key].rows;
      if (list.some((x) => x.pair === r.pair)) continue;
      list.push({
        pair: r.pair,
        tier: r.tier,
        n: r.n,
        drift1dPct: r.drift1dPct,
        drift5dPct: r.drift5dPct,
        signConsistency: r.signConsistency,
        whipsawRangePct: r.whipsawRangePct,
        confidence: r.confidence,
        surpriseKind: r.surpriseKind,
      });
    }

    return NextResponse.json({ reactions: byEvent });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e), reactions: {} },
      { status: 500 }
    );
  }
}
