// ─── /api/quant-macro/advisor ────────────────────────────────────────────────
//
// Read-only view for the HUBB Advisor page: the EA gate JSON plus the latest
// advisor notes and alerts (from QmAlert). No writes here.

import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getMacroSnapshot } from "@/lib/quant-macro/persist";
import { getAllDirectionStates } from "@/lib/quant-macro/direction-state";
import { buildGateJson } from "@/lib/quant-macro/gate";
import { getPreferredEventReactionMap } from "@/lib/quant-macro/event-reactions";
import { getLatestRegimeV2, isRegimeV2Fresh, regimeV2Label } from "@/lib/quant-macro/regime-v2";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const snap = await getMacroSnapshot();
    const states = await getAllDirectionStates();
    const latestV2 = await getLatestRegimeV2();
    const v2 = latestV2 && isRegimeV2Fresh(latestV2) ? latestV2 : null;
    const { map: eventReactions, surpriseKind } = await getPreferredEventReactionMap();
    const gate = buildGateJson({
      eventReactions,
      events: snap?.calendar ?? [],
      directionStates: states,
      regime: v2
        ? regimeV2Label(v2)
        : String(snap?.regime?.regime_label ?? "unknown"),
      regimeV2: v2,
      bias: "neutral",
      surpriseKind,
    });

    let alerts: Array<{
      id: string;
      kind: string;
      title: string;
      message: string;
      createdAt: string;
    }> = [];
    try {
      const rows = await db.qmAlert.findMany({
        orderBy: { createdAt: "desc" },
        take: 30,
        select: { id: true, kind: true, title: true, message: true, createdAt: true },
      });
      alerts = rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        title: r.title,
        message: r.message,
        createdAt: r.createdAt.toISOString(),
      }));
    } catch {
      alerts = [];
    }

    return NextResponse.json({ gate, alerts });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "advisor view failed" },
      { status: 500 }
    );
  }
}
