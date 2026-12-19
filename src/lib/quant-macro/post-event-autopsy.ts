// ─── Post‑event autopsy ────────────────────────────────────────────────────
// After each release, explains why the market moved. Builds the implications
// map faster than writing it by hand. Output is a structured "what happened"
// record that feeds the LLM advisor and the feedback loop.
//
// Input: engine snapshot + actual reaction data.
// Output: autopsy record with surprise, reaction, and a one‑sentence explanation.

export interface AutopsyInput {
  event_code: string;
  currency: string;
  surprise_z: number;
  prior_revision_delta: number;
  priced_in_pct: number;
  regime: string;
  reactions: { asset: string; return_pct: number; horizon: string }[];
  scenario_label: "hot" | "inline" | "cold" | "mixed";
}

export interface AutopsyRecord {
  event_code: string;
  currency: string;
  surprise_z: number;
  scenario_label: string;
  market_moved: boolean;
  moved_direction: "up" | "down" | "flat";
  moved_magnitude: number; // avg % move
  priced_in_pct: number;
  explanation: string; // one sentence
  implications_update: string; // suggested map update
}

/** Run a post‑event autopsy. */
export function runAutopsy(input: AutopsyInput): AutopsyRecord {
  const avgMove =
    input.reactions.length > 0
      ? input.reactions.reduce((a, b) => a + Math.abs(b.return_pct), 0) / input.reactions.length
      : 0;

  const marketMoved = avgMove > 0.1; // 0.1% threshold for "moved"
  const upCount = input.reactions.filter((r) => r.return_pct > 0).length;
  const downCount = input.reactions.filter((r) => r.return_pct < 0).length;
  const movedDirection: "up" | "down" | "flat" =
    upCount > downCount ? "up" : downCount > upCount ? "down" : "flat";

  // Build one‑sentence explanation.
  let explanation = "";
  if (input.scenario_label === "hot") {
    explanation = `Hot surprise (z=${input.surprise_z.toFixed(1)}) drove ${movedDirection} move of ${avgMove.toFixed(2)}% avg.`;
  } else if (input.scenario_label === "cold") {
    explanation = `Cold surprise (z=${input.surprise_z.toFixed(1)}) drove ${movedDirection} move of ${avgMove.toFixed(2)}% avg.`;
  } else if (input.scenario_label === "inline") {
    explanation = `Inline print — market moved ${avgMove.toFixed(2)}% avg, mostly noise.`;
  } else {
    explanation = `Mixed signals — market moved ${movedDirection} ${avgMove.toFixed(2)}% avg despite conflicting data.`;
  }

  if (input.priced_in_pct > 0.7) {
    explanation += ` Surprise was ${Math.round(input.priced_in_pct * 100)}% priced in, so reaction was muted.`;
  }

  // Suggested implications‑map update.
  const implicationsUpdate =
    input.prior_revision_delta !== 0
      ? `Add revision‑delta trap: prior was revised ${input.prior_revision_delta > 0 ? "up" : "down"} ${Math.abs(input.prior_revision_delta).toFixed(2)}.`
      : "No revision delta — headline surprise was the driver.";

  return {
    event_code: input.event_code,
    currency: input.currency,
    surprise_z: input.surprise_z,
    scenario_label: input.scenario_label,
    market_moved: marketMoved,
    moved_direction: movedDirection,
    moved_magnitude: Math.round(avgMove * 10000) / 10000,
    priced_in_pct: input.priced_in_pct,
    explanation,
    implications_update: implicationsUpdate,
  };
}