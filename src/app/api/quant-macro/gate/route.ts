// ─── /api/quant-macro/gate ───────────────────────────────────────────────────
//
// The EA-facing gate JSON: decisions (TRADE / REDUCE_SIZE / STAND_ASIDE),
// UTC event risk windows, digest state, prop_blackout_active, correlated USD
// exposure, direction states and liquidity flags.
//
// Read-only and cheap: uses the last saved macro snapshot + direction state.
// EAs poll this route (or a static export of it).

import { NextResponse } from "next/server";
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
      surpriseKind,
      events: snap?.calendar ?? [],
      directionStates: states,
      regime: v2
        ? regimeV2Label(v2)
        : String(snap?.regime?.regime_label ?? "unknown"),
      regimeV2: v2,
      bias: "neutral",
    });
    return NextResponse.json(gate);
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "gate failed" },
      { status: 500 }
    );
  }
}
