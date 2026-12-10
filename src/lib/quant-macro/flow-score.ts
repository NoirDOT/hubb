// ─── Cross-market flow score ────────────────────────────────────────────────
//
// Reads 8 linked markets and answers one question for a pair:
// does the money push this trade, or does it push against it?
//
// Score runs from −99 to +99. A score under ±5 is "Mixed" — no push either way.
//
// Two factors:
//   usd  — dollar push. Dollar index and US 10-year yield rising = stronger.
//   risk — risk appetite. Stocks and bitcoin up, gold, silver, oil and VIX
//          down = more appetite.
//
// Each market's 5-day change is divided by its own 20-day average absolute
// change, so a big move counts as big only for that market. Each factor is the
// weighted sum of its markets, clamped to [−1, +1].
//
// A currency has a fixed sensitivity to each factor (table below). A pair's
// flow score is the strength gap between its two currencies, signed by the
// trade direction, times 99.
//
// The tables are fixed and documented, not fitted. They say "which way money
// usually leans", not a forecast.

import { fetchYahooMulti } from "./yahoo-fetch";
import type { MarketCandle } from "./yahoo-fetch";
import { CURRENCIES } from "./constants";

export interface FlowLeg {
  name: string;
  ticker: string;
  change_5d_pct: number;
  /** How this market pushes the pair: "with", "against" or "neutral". */
  pushes: "with" | "against" | "neutral";
}

export interface PairFlow {
  score: number;
  label: "Bullish flows" | "Bearish flows" | "Mixed flows";
  factors: { usd: number; risk: number };
  legs: FlowLeg[];
}

export interface FlowFactors {
  usd: number;
  risk: number;
  legs: FlowLeg[];
  as_of: string;
}

const LOOKBACK_5D = 5;
const LOOKBACK_20D = 20;
const MIXED_BAND = 5;

/** Linked markets, with the factor they feed and the sign of their push. */
const MARKETS: Array<{
  ticker: string;
  name: string;
  factor: "usd" | "risk";
  /** +1 = a rise pushes the factor up. */
  sign: 1 | -1;
  weight: number;
}> = [
  { ticker: "DX-Y.NYB", name: "Dollar index", factor: "usd", sign: 1, weight: 0.3 },
  { ticker: "^TNX", name: "US 10Y yield", factor: "usd", sign: 1, weight: 0.15 },
  { ticker: "ES=F", name: "S&P 500", factor: "risk", sign: 1, weight: 0.1 },
  { ticker: "BTC-USD", name: "Bitcoin", factor: "risk", sign: 1, weight: 0.05 },
  { ticker: "GC=F", name: "Gold", factor: "risk", sign: -1, weight: 0.1 },
  { ticker: "SI=F", name: "Silver", factor: "risk", sign: -1, weight: 0.1 },
  { ticker: "CL=F", name: "Oil", factor: "risk", sign: -1, weight: 0.1 },
  { ticker: "^VIX", name: "VIX", factor: "risk", sign: -1, weight: 0.1 },
];

/** How much a currency gains when the dollar pushes (usd factor +1). */
const USD_BETA: Record<string, number> = {
  USD: 1.0,
  EUR: -0.6,
  GBP: -0.5,
  JPY: -0.4,
  CHF: -0.3,
  CAD: -0.5,
  AUD: -0.5,
  NZD: -0.5,
};

/** How much a currency gains when risk appetite rises (risk factor +1). */
const RISK_BETA: Record<string, number> = {
  AUD: 1.0,
  NZD: 0.9,
  CAD: 0.7,
  GBP: 0.4,
  EUR: 0.3,
  USD: -0.5,
  JPY: -0.9,
  CHF: -1.0,
};

function clamp(x: number, lo = -1, hi = 1): number {
  return Math.max(lo, Math.min(hi, x));
}

function round(x: number, dp: number): number {
  const f = 10 ** dp;
  return Math.round(x * f) / f;
}

/**
 * Normalized 5-day move: change over 5 days divided by the average absolute
 * 5-day change over the last 20 days. Clamped to ±2.
 */
function normalizedMove(candles: MarketCandle[]): number | null {
  if (candles.length < LOOKBACK_20D + LOOKBACK_5D + 1) return null;
  const last = candles[candles.length - 1].close;
  const back = candles[candles.length - 1 - LOOKBACK_5D].close;
  if (!(back > 0) || !Number.isFinite(last)) return null;
  const move = last / back - 1;

  // Volatility of the same window size, over the last 20 windows.
  const moves: number[] = [];
  for (let i = candles.length - LOOKBACK_20D - LOOKBACK_5D; i < candles.length - LOOKBACK_5D; i++) {
    const a = candles[i].close;
    const b = candles[i + LOOKBACK_5D].close;
    if (a > 0 && b > 0) moves.push(Math.abs(b / a - 1));
  }
  if (moves.length < 10) return null;
  const scale = moves.reduce((s, v) => s + v, 0) / moves.length;
  if (!(scale > 0)) return null;
  return clamp(move / scale, -2, 2);
}

/**
 * Read the 8 linked markets. One Yahoo call. Returns zero factors with a
 * warning when no price data lands.
 */
export async function computeFlowFactors(): Promise<FlowFactors> {
  const period2 = new Date();
  const period1 = new Date(period2.getTime() - 90 * 86400_000);

  let prices: Record<string, MarketCandle[]> = {};
  try {
    prices = await fetchYahooMulti(
      MARKETS.map((m) => m.ticker),
      { period1, period2, interval: "1d" }
    );
  } catch (e: unknown) {
    console.warn(
      `  [FLOW] price fetch failed: ${e instanceof Error ? e.message : String(e)}`
    );
  }

  let usd = 0;
  let risk = 0;
  let asOf = "";
  const legs: FlowLeg[] = [];

  for (const m of MARKETS) {
    const candles = prices[m.ticker] ?? [];
    const z = normalizedMove(candles);
    if (z == null) {
      console.warn(`  [FLOW] ${m.name}: no usable price history — skipped`);
      continue;
    }
    const push = z * m.sign * m.weight;
    if (m.factor === "usd") usd += push;
    else risk += push;

    const last = candles[candles.length - 1];
    const back = candles[candles.length - 1 - LOOKBACK_5D];
    if (!asOf) asOf = new Date(last.timestamp * 1000).toISOString().slice(0, 10);
    legs.push({
      name: m.name,
      ticker: m.ticker,
      change_5d_pct: round((last.close / back.close - 1) * 100, 2),
      pushes: "neutral",
    });
  }

  return {
    usd: round(clamp(usd), 3),
    risk: round(clamp(risk), 3),
    legs,
    as_of: asOf,
  };
}

/** The linked markets, for callers that need the same table (backtest). */
export const FLOW_MARKETS = MARKETS;

/**
 * Same factors as computeFlowFactors(), but from candles already in memory.
 * Used by the backtest, where the price history is read once for the whole
 * window and each date is scored on its own.
 *
 * `idxByTicker` is the last candle index usable on that date. -1 = no data.
 */
export function flowFactorsAt(
  candlesByTicker: Record<string, MarketCandle[]>,
  idxByTicker: Record<string, number>
): { usd: number; risk: number; legs: FlowLeg[]; as_of: string } {
  let usd = 0;
  let risk = 0;
  let asOf = "";
  const legs: FlowLeg[] = [];

  for (const m of MARKETS) {
    const candles = candlesByTicker[m.ticker] ?? [];
    const idx = idxByTicker[m.ticker] ?? -1;
    if (idx < LOOKBACK_5D || idx >= candles.length) continue;
    const z = normalizedMove(candles.slice(0, idx + 1));
    if (z == null) continue;
    const push = z * m.sign * m.weight;
    if (m.factor === "usd") usd += push;
    else risk += push;

    if (!asOf) {
      asOf = new Date(candles[idx].timestamp * 1000).toISOString().slice(0, 10);
    }
    legs.push({
      name: m.name,
      ticker: m.ticker,
      change_5d_pct: round(
        (candles[idx].close / candles[idx - LOOKBACK_5D].close - 1) * 100,
        2
      ),
      pushes: "neutral",
    });
  }

  return { usd: round(clamp(usd), 3), risk: round(clamp(risk), 3), legs, as_of: asOf };
}

/** One currency's push from the two factors, in [−1, +1]. */
function strength(ccy: string, factors: FlowFactors): number {
  const u = USD_BETA[ccy] ?? 0;
  const r = RISK_BETA[ccy] ?? 0;
  // 0.6 / 0.4 splits the weight between the dollar story and risk appetite.
  return clamp(0.6 * factors.usd * u + 0.4 * factors.risk * r);
}

/**
 * Flow score for one pair. `direction` is the side the macro ranking picked.
 */
export function pairFlow(
  base: string,
  quote: string,
  direction: "Long" | "Short",
  factors: FlowFactors
): PairFlow {
  const gap = strength(base, factors) - strength(quote, factors);
  const signed = direction === "Long" ? gap : -gap;
  const score = Math.round(clamp(signed, -1, 1) * 99);

  const legs: FlowLeg[] = factors.legs.map((l) => {
    const m = MARKETS.find((x) => x.ticker === l.ticker);
    let pushes: FlowLeg["pushes"] = "neutral";
    if (m) {
      // Does this market move the pair in the trade direction?
      const pairEffect =
        (0.6 * (USD_BETA[base] ?? 0) * m.sign * (m.factor === "usd" ? 1 : 0) +
          0.4 * (RISK_BETA[base] ?? 0) * m.sign * (m.factor === "risk" ? 1 : 0)) -
        (0.6 * (USD_BETA[quote] ?? 0) * m.sign * (m.factor === "usd" ? 1 : 0) +
          0.4 * (RISK_BETA[quote] ?? 0) * m.sign * (m.factor === "risk" ? 1 : 0));
      const dirSign = direction === "Long" ? 1 : -1;
      const v = pairEffect * dirSign * l.change_5d_pct;
      if (v > 0.05) pushes = "with";
      else if (v < -0.05) pushes = "against";
    }
    return { ...l, pushes };
  });

  return {
    score,
    label:
      Math.abs(score) < MIXED_BAND
        ? "Mixed flows"
        : score > 0
          ? "Bullish flows"
          : "Bearish flows",
    factors: { usd: factors.usd, risk: factors.risk },
    legs,
  };
}

/** Every pair the engine ranks, keyed by "Base/Quote". */
export function pairFlowsFor(
  factors: FlowFactors
): Record<string, PairFlow> {
  const out: Record<string, PairFlow> = {};
  for (const base of CURRENCIES) {
    for (const quote of CURRENCIES) {
      if (base === quote) continue;
      out[`${base}/${quote}`] = pairFlow(base, quote, "Long", factors);
    }
  }
  return out;
}
