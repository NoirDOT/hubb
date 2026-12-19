// ─── Market pricing error tracker ──────────────────────────────────────────
// Tracks when the market's implied path (2Y yield, FedWatch) diverges from
// what the data implies. That gap is the trade — not the headline.
//
// Input: implied rate path (from 2Y yield / FedWatch) vs. data-implied path
// (from Taylor rule / regression). Output: gap in bps and direction.

export interface PricingInputs {
  implied_rate_3m: number;     // market-implied rate 3 months ahead (bps or %)
  data_implied_rate_3m: number; // Taylor-rule / regression-implied rate (bps or %)
  current_rate: number;         // current policy rate
}

export interface PricingErrorResult {
  gap_bps: number;              // implied - data_implied (positive = market too hawkish)
  direction: "market_too_hawkish" | "market_too_dovish" | "aligned";
  note: string;
}

/** Compute the gap between market-implied and data-implied rate path. */
export function computePricingError(inputs: PricingInputs): PricingErrorResult {
  const gap = inputs.implied_rate_3m - inputs.data_implied_rate_3m;
  const gapBps = Math.round(gap * 10000); // convert % to bps if needed

  const direction: PricingErrorResult["direction"] =
    gap > 0.25 ? "market_too_hawkish" : gap < -0.25 ? "market_too_dovish" : "aligned";

  const note =
    direction === "market_too_hawkish"
      ? `Market prices ${gapBps}bps more hikes than data implies. Data supports dovish repricing.`
      : direction === "market_too_dovish"
      ? `Market prices ${Math.abs(gapBps)}bps fewer hikes than data implies. Data supports hawkish repricing.`
      : "Market-implied path aligns with data. No pricing error to exploit.";

  return {
    gap_bps: gapBps,
    direction,
    note,
  };
}