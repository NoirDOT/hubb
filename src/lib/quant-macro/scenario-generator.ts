// ─── Scenario generator — 3‑4 scenarios with probabilities per event ─────────
// Takes an engine snapshot (surprise, regime, pre‑release drift) + the matching
// implications‑map entry and returns 3‑4 scenarios with probabilities, expected
// reaction, and invalidation trigger. Used by the LLM advisor and the playbook gate.
//
// Design: the engine computes the numeric inputs; this module only structures
// them into scenarios. No model calls here — pure data transformation.

import type { ImplicationEntry } from "./implications-map";
import { findImplication } from "./implications-map";

export interface EngineSnapshot {
  event_code: string;
  currency: string;
  surprise_z: number;          // (actual - consensus) / rolling std
  prior_revision_delta: number; // current.previous - prior.actual
  pre_release_drift_24h: number; // 24h move in 2Y yield (bps) or asset %
  pre_release_drift_1h: number;  // 1h move
  regime: "tightening" | "easing" | "growth_shock";
  priced_in_pct: number;       // 0‑1: how much of the surprise is already in price
}

export interface Scenario {
  label: "hot" | "inline" | "cold" | "mixed";
  probability: number;          // 0‑1
  trigger: string;              // what surprise level produces this
  expected_reaction: string;     // per‑asset expected move
  action: "trade" | "reduce_size" | "stand_aside";
  invalidation: string;          // the single data point that flips the view
}

export interface ScenarioSet {
  event_code: string;
  currency: string;
  scenarios: Scenario[];
  net_stance: "hawkish" | "dovish" | "neutral";
  confidence: number;            // 0‑1, based on surprise magnitude + priced‑in
}

const REGIME_LABELS: Record<string, string> = {
  tightening: "tightening",
  easing: "easing",
  growth_shock: "growth shock",
};

/** Generate 3‑4 scenarios from an engine snapshot + implications map entry. */
export function generateScenarios(snap: EngineSnapshot): ScenarioSet {
  const entry = findImplication(snap.event_code);
  const scenarios: Scenario[] = [];

  // Base probabilities from surprise magnitude.
  const absZ = Math.abs(snap.surprise_z);
  const hotProb = absZ > 1.5 ? 0.5 : absZ > 0.8 ? 0.35 : 0.2;
  const coldProb = absZ > 1.5 ? 0.3 : absZ > 0.8 ? 0.25 : 0.15;
  const inlineProb = 1 - hotProb - coldProb;

  // Adjust for priced‑in: if > 70% priced in, reduce hot/cold probability.
  const pricedIn = snap.priced_in_pct;
  const hotAdj = hotProb * (1 - pricedIn * 0.5);
  const coldAdj = coldProb * (1 - pricedIn * 0.5);
  const inlineAdj = 1 - hotAdj - coldAdj;

  // Hot scenario.
  scenarios.push({
    label: "hot",
    probability: Math.round(hotAdj * 100) / 100,
    trigger: `Surprise > +1σ (z > 1.0)`,
    expected_reaction: entry
      ? entry.transmission_by_regime[snap.regime as keyof typeof entry.transmission_by_regime] || "USD rally"
      : "USD rally",
    action: pricedIn > 0.7 ? "reduce_size" : "trade",
    invalidation: entry?.invalidation || "If real rates fall on the print, the view flips.",
  });

  // Inline scenario.
  scenarios.push({
    label: "inline",
    probability: Math.round(inlineAdj * 100) / 100,
    trigger: `Surprise within ±0.5σ`,
    expected_reaction: "Choppy, no directional follow‑through; existing trend resumes.",
    action: "stand_aside",
    invalidation: "If the print is exactly at consensus but the prior is revised significantly, re‑evaluate.",
  });

  // Cold scenario.
  scenarios.push({
    label: "cold",
    probability: Math.round(coldAdj * 100) / 100,
    trigger: `Surprise < -1σ (z < -1.0)`,
    expected_reaction: entry
      ? entry.transmission_by_regime[snap.regime as keyof typeof entry.transmission_by_regime] || "USD drop"
      : "USD drop",
    action: pricedIn > 0.7 ? "reduce_size" : "trade",
    invalidation: entry?.invalidation || "If real rates rise on the print, the view flips.",
  });

  // Mixed scenario (only when conflicting signals detected).
  const conflicting =
    (snap.surprise_z > 0.5 && snap.prior_revision_delta < -0.3) ||
    (snap.surprise_z < -0.5 && snap.prior_revision_delta > 0.3);
  if (conflicting) {
    scenarios.push({
      label: "mixed",
      probability: 0.15,
      trigger: "Conflicting signals: headline beat + prior revision down (or vice versa)",
      expected_reaction: "Market may ignore headline and focus on revision; direction uncertain.",
      action: "reduce_size",
      invalidation: "If the market follows the headline, the view flips to hot/cold.",
    });
  }

  // Net stance.
  const netStance: "hawkish" | "dovish" | "neutral" =
    snap.surprise_z > 0.5 ? "hawkish" : snap.surprise_z < -0.5 ? "dovish" : "neutral";

  // Confidence: higher when surprise is large and priced‑in is low.
  const confidence = Math.min(1, (absZ / 2) * (1 - pricedIn * 0.5));

  return {
    event_code: snap.event_code,
    currency: snap.currency,
    scenarios,
    net_stance: netStance,
    confidence: Math.round(confidence * 100) / 100,
  };
}

/** Check if a scenario's invalidation trigger has fired. */
export function checkInvalidation(
  snap: EngineSnapshot,
  scenario: Scenario
): boolean {
  // Invalidation fires when the surprise sign flips relative to the scenario.
  if (scenario.label === "hot" && snap.surprise_z < -0.5) return true;
  if (scenario.label === "cold" && snap.surprise_z > 0.5) return true;
  if (scenario.label === "inline" && Math.abs(snap.surprise_z) > 1.0) return true;
  return false;
}