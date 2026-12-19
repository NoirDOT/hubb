// ─── Priced‑in detector ────────────────────────────────────────────────────
// Computes how much of the expected surprise is already reflected in prices
// before the release. Uses pre‑release drift (24h and 1h moves in 2Y yield,
// DXY, and target asset) as the signal.
//
// Returns a 0‑1 "priced_in_pct": 0 = nothing priced in, 1 = fully priced in.

export interface DriftInputs {
  asset_24h_pct: number;    // target asset 24h change %
  asset_1h_pct: number;     // target asset 1h change %
  us_2y_24h_bps: number;    // 2Y yield 24h change (bps)
  us_2y_1h_bps: number;     // 2Y yield 1h change (bps)
  dxy_24h_pct: number;      // DXY 24h change %
  dxy_1h_pct: number;       // DXY 1h change %
}

export interface PricedInResult {
  priced_in_pct: number;    // 0‑1
  signal: "none" | "partial" | "mostly" | "fully";
  note: string;
}

/** Compute how much of the surprise is already priced in. */
export function computePricedIn(drift: DriftInputs): PricedInResult {
  // Weighted combination: 2Y yield drift is the strongest predictor of
  // rate‑expectation repricing; asset drift confirms direction.
  const yieldSignal = Math.abs(drift.us_2y_24h_bps) / 10; // 10bps = 1.0
  const assetSignal = Math.abs(drift.asset_24h_pct) / 0.5; // 0.5% = 1.0
  const dxySignal = Math.abs(drift.dxy_24h_pct) / 0.3;     // 0.3% = 1.0

  // Combine with weights: yield 40%, asset 40%, DXY 20%.
  const combined = Math.min(
    1,
    yieldSignal * 0.4 + assetSignal * 0.4 + dxySignal * 0.2
  );

  // 1h drift can override: if 1h move is large relative to 24h, it's "last minute" pricing.
  const oneHourBoost = Math.abs(drift.us_2y_1h_bps) > 5 ? 0.1 : 0;
  const pricedIn = Math.min(1, combined + oneHourBoost);

  const signal: PricedInResult["signal"] =
    pricedIn < 0.2 ? "none" : pricedIn < 0.5 ? "partial" : pricedIn < 0.8 ? "mostly" : "fully";

  const note =
    signal === "none"
      ? "Little pre‑release drift — surprise is likely unpriced. Full reaction expected."
      : signal === "partial"
      ? "Moderate pre‑release drift — some pricing already in. Expect partial reaction."
      : signal === "mostly"
      ? "Strong pre‑release drift — most of the surprise is priced in. Expect fade."
      : "Very strong pre‑release drift — surprise fully priced. Expect minimal reaction.";

  return {
    priced_in_pct: Math.round(pricedIn * 100) / 100,
    signal,
    note,
  };
}