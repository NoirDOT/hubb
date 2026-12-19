// ─── Second‑derivative tracker ────────────────────────────────────────────
// Tracks not just "surprise vs consensus" but "change in surprise vs last month."
// Markets price momentum, not levels. A CPI that beats consensus by 0.2% is less
// bullish if last month it beat by 0.5%.

export interface SurpriseSeries {
  period: string;       // e.g. "2026-11"
  surprise_z: number;
}

export interface SecondDerivativeResult {
  current_surprise_z: number;
  prior_surprise_z: number;
  delta: number;        // current - prior
  momentum: "accelerating" | "decelerating" | "flat";
  note: string;
}

/** Compute the second derivative of surprise (change in surprise). */
export function computeSecondDerivative(
  series: SurpriseSeries[]
): SecondDerivativeResult {
  if (series.length < 2) {
    return {
      current_surprise_z: series[0]?.surprise_z ?? 0,
      prior_surprise_z: 0,
      delta: 0,
      momentum: "flat",
      note: "Need at least 2 observations to compute second derivative.",
    };
  }

  const sorted = [...series].sort((a, b) => a.period.localeCompare(b.period));
  const current = sorted[sorted.length - 1];
  const prior = sorted[sorted.length - 2];

  const delta = current.surprise_z - prior.surprise_z;
  const momentum: "accelerating" | "decelerating" | "flat" =
    delta > 0.3 ? "accelerating" : delta < -0.3 ? "decelerating" : "flat";

  const note =
    momentum === "accelerating"
      ? `Surprise accelerating: ${prior.surprise_z.toFixed(2)} → ${current.surprise_z.toFixed(2)} (Δ${delta.toFixed(2)}). Market prices momentum.`
      : momentum === "decelerating"
      ? `Surprise decelerating: ${prior.surprise_z.toFixed(2)} → ${current.surprise_z.toFixed(2)} (Δ${delta.toFixed(2)}). Beat is smaller than last month.`
      : `Surprise flat: ${prior.surprise_z.toFixed(2)} → ${current.surprise_z.toFixed(2)}. No momentum change.`;

  return {
    current_surprise_z: current.surprise_z,
    prior_surprise_z: prior.surprise_z,
    delta: Math.round(delta * 100) / 100,
    momentum,
    note,
  };
}