// ─────────────────────────────────────────────────────────────────────────────
// quant-loop/regime-bridge.ts — Read the current regime from Quant Macro.
//
// Thin wrapper around the existing QmMacroSnapshot table (singleton id="current").
// The loop calls getCurrentRegime() at the start of each cycle to tag the
// hypothesis with the regime it was generated under.
//
// Reuses — never rebuilds — Quant Macro's regime detection.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db";
import type { RegimeLabel } from "./types";

export interface CurrentRegime {
  label: RegimeLabel;
  vix: number | null;
  hyOas: number | null;
  snapshotAt: string | null;
  source: "live" | "sample" | "unknown";
}

/**
 * Read the current regime from the singleton QmMacroSnapshot row.
 *
 * Returns { label: "NEUTRAL", source: "unknown" } if no snapshot exists
 * (e.g. fresh DB before the macro engine has ever run). The loop should
 * still proceed — the prior updater handles the "ANY" regime gracefully.
 */
export async function getCurrentRegime(): Promise<CurrentRegime> {
  try {
    const snapshot = await db.qmMacroSnapshot.findUnique({
      where: { id: "current" },
    });
    if (!snapshot) {
      return {
        label: "NEUTRAL",
        vix: null,
        hyOas: null,
        snapshotAt: null,
        source: "unknown",
      };
    }
    const label = (snapshot.regimeLabel as RegimeLabel) ?? "NEUTRAL";
    return {
      label,
      vix: snapshot.vix,
      hyOas: snapshot.hyOas,
      snapshotAt: snapshot.generatedAt.toISOString(),
      source: (snapshot.source as "live" | "sample") ?? "unknown",
    };
  } catch (e) {
    console.error("[quant-loop/regime-bridge] getCurrentRegime failed:", e);
    return {
      label: "NEUTRAL",
      vix: null,
      hyOas: null,
      snapshotAt: null,
      source: "unknown",
    };
  }
}

/**
 * Map a Quant Macro regime label to the loop's regime tag space.
 *
 * Quant Macro uses "RISK_ON" / "RISK_OFF" / "NEUTRAL" (uppercase, snake_case).
 * The loop uses the same labels. This function is a passthrough today but
 * exists so future regime taxonomies (e.g. 4-state HMM) can be remapped here
 * without touching the rest of the loop.
 */
export function normalizeRegimeLabel(raw: string | null | undefined): RegimeLabel {
  if (!raw) return "NEUTRAL";
  const upper = raw.toUpperCase();
  if (upper === "RISK_ON" || upper === "RISK_OFF" || upper === "NEUTRAL") {
    return upper as RegimeLabel;
  }
  return "NEUTRAL";
}
