// ─── MT5 gate export (stable file shape for Expert Advisors) ──────────────────
//
// /api/quant-macro/gate is the live JSON. This module renders the same gate
// into a stable, EA-friendly file shape (epoch-ms windows included) that a
// script/workflow can write to disk hourly, so MT5 EAs can read a local file
// instead of polling an authenticated endpoint. The hourly GitHub workflow
// (.github/workflows/gate-export.yml) commits the result to gate-export.json;
// EAs fetch it from the repo's raw URL (repo is public).

import { writeFileSync } from "node:fs";
import { getMacroSnapshot } from "./persist";
import { getAllDirectionStates } from "./direction-state";
import { buildGateJson, type GateJsonV2 } from "./gate";
import { getPreferredEventReactionMap } from "./event-reactions";
import { getLatestRegimeV2, isRegimeV2Fresh, regimeV2Label } from "./regime-v2";

export interface GateExportWindow {
  currency: string;
  event: string;
  start_utc: string;
  end_utc: string;
  start_ms: number;
  end_ms: number;
  impact: string;
  tier: string;
  tier_source: string;
  digest_state: string;
}

export interface GateExport {
  version: 2;
  generated_at_utc: string;
  market_closed: boolean;
  surprise_kind: string;
  regime: string;
  decisions: Record<string, string>;
  stand_aside: string[];
  digest_state: string;
  prop_blackout_active: boolean;
  prop_blackout_minutes: number;
  event_risk_windows_utc: GateExportWindow[];
  direction_states: Record<string, { stance: string; evidence: string }>;
  pair_direction: GateJsonV2["pair_direction"];
  pair_drift_scores: GateJsonV2["pair_drift_scores"];
}

/** Pure shape conversion (tested). Adds epoch-ms fields MQL5 can compare directly. */
export function buildGateExport(gate: GateJsonV2): GateExport {
  return {
    version: 2,
    generated_at_utc: gate.generated_at_utc,
    market_closed: gate.market_closed,
    surprise_kind: gate.surprise_kind,
    regime: gate.regime,
    decisions: gate.decisions,
    stand_aside: gate.stand_aside,
    digest_state: gate.digest_state,
    prop_blackout_active: gate.prop_blackout_active,
    prop_blackout_minutes: gate.prop_blackout_minutes,
    event_risk_windows_utc: gate.event_risk_windows_utc.map((w) => ({
      currency: w.currency,
      event: w.event,
      start_utc: w.start_utc,
      end_utc: w.end_utc,
      start_ms: Date.parse(w.start_utc),
      end_ms: Date.parse(w.end_utc),
      impact: w.impact,
      tier: w.tier,
      tier_source: w.tier_source,
      digest_state: w.digest_state,
    })),
    direction_states: gate.direction_states,
    pair_direction: gate.pair_direction,
    pair_drift_scores: gate.pair_drift_scores,
  };
}

/** Build the current gate from the DB (same inputs as /api/quant-macro/gate). */
export async function buildCurrentGateExport(): Promise<GateExport> {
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
    regime: v2 ? regimeV2Label(v2) : String(snap?.regime?.regime_label ?? "unknown"),
    regimeV2: v2,
    bias: "neutral",
  });
  return buildGateExport(gate);
}

/** Build + write the export file. Returns the export and the path written. */
export async function writeGateExportFile(
  path: string = process.env.GATE_EXPORT_PATH || "./gate-export.json"
): Promise<{ path: string; export: GateExport }> {
  const exp = await buildCurrentGateExport();
  writeFileSync(path, JSON.stringify(exp, null, 2) + "\n", "utf8");
  return { path, export: exp };
}
