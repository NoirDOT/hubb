// ─── MAE / MFE Excursion Profiling ──────────────────────────────────────────
//
// For every closed trade we compute:
//
//   MAE — Maximum Adverse Excursion: the worst unrealized drawdown DURING the
//         trade (the most negative the position went before it was closed).
//         Reported as a NEGATIVE number (or 0 when the trade never went
//         against the entry).
//
//   MFE — Maximum Favorable Excursion: the best unrealized gain DURING the
//         trade (the most positive the position went before it was closed).
//         Reported as a POSITIVE number.
//
// Both are reported in two units:
//   • Price units (the raw high/low delta from the entry price).
//   • R-multiples (relative to the trade's risk = |entry − stop|). Trades with
//     no `sl` field skip the R conversion and are excluded from the aggregate
//     R-multiple stats (but kept in the per-trade list).
//
// Aggregate stats computed:
//   • avgMaeWinners / avgMaeLosers  — average MAE (R) for winners vs losers.
//   • avgMfeWinners / avgMfeLosers  — average MFE (R) for winners vs losers.
//   • prematureStops — trades where |MAE| < 0.5R AND outcome = "loss"
//                       (price never moved meaningfully against entry but the
//                       trade still lost — stop was too tight / closed early).
//   • prematureTargets — trades where MFE ≥ 2R AND rMultiple < 1R
//                        (price ran 2R+ in favor but the trade only banked
//                        <1R — target was too tight / closed too early).
//
// The function is PURE: it takes the trades and a pre-fetched price-series map
// keyed by symbol, and returns the full result. The API route handles the
// Yahoo / market-data fetching.

// ── Public types ────────────────────────────────────────────────────────────

export interface ExcursionTrade {
  id: string;
  symbol: string;
  direction: "buy" | "sell" | "long" | "short";
  openPrice: number;
  closePrice: number | null;
  sl: number | null;
  tp: number | null;
  netProfit: number | null;
  rMultiple: number | null;
  openTime: Date | string;
  closeTime: Date | string | null;
  status: string;
}

export interface ExcursionBar {
  /** Epoch milliseconds. */
  time: number;
  high: number;
  low: number;
  close: number;
}

export interface TradeExcursion {
  tradeId: string;
  symbol: string;
  direction: "buy" | "sell" | "long" | "short";
  /** Worst unrealized drawdown in PRICE units (negative). */
  mae: number;
  /** Best unrealized gain in PRICE units (positive). */
  mfe: number;
  /** MAE in R-multiples (negative). Null when the trade has no `sl`. */
  maeR: number | null;
  /** MFE in R-multiples (positive). Null when the trade has no `sl`. */
  mfeR: number | null;
  /** Trade's stored R-multiple (passed through from input). */
  rMultiple: number | null;
  /** "win" if (closePrice − openPrice) favored the direction, else "loss". */
  outcome: "win" | "loss";
}

export interface ExcursionSummary {
  /** Average MAE (R) for trades that ended as winners. */
  avgMaeWinners: number | null;
  /** Average MAE (R) for trades that ended as losers. */
  avgMaeLosers: number | null;
  /** Average MFE (R) for winners. */
  avgMfeWinners: number | null;
  /** Average MFE (R) for losers. */
  avgMfeLosers: number | null;
  /** Count + trade IDs of premature-stop trades. */
  prematureStops: { count: number; tradeIds: string[] };
  /** Count + trade IDs of premature-target trades. */
  prematureTargets: { count: number; tradeIds: string[] };
  /** Number of trades analyzed (closed trades only). */
  totalTrades: number;
  /** Number of trades with insufficient price data (no MAE/MFE computed). */
  skipped: number;
}

export interface ExcursionResult {
  trades: TradeExcursion[];
  summary: ExcursionSummary;
  recommendations: string[];
}

// ── Internal config ─────────────────────────────────────────────────────────

/** A trade is a "win" if its final R-multiple is positive (or its closed
 *  price moved favorably relative to entry, when R is unavailable). */
function isWin(trade: ExcursionTrade): boolean {
  if (trade.rMultiple != null && Number.isFinite(trade.rMultiple)) {
    return trade.rMultiple > 0;
  }
  if (trade.netProfit != null && Number.isFinite(trade.netProfit)) {
    return trade.netProfit > 0;
  }
  // Fall back to close-price vs entry-price.
  if (trade.closePrice == null) return false;
  const isLong = trade.direction === "buy" || trade.direction === "long";
  const favorable = isLong
    ? trade.closePrice > trade.openPrice
    : trade.closePrice < trade.openPrice;
  return favorable;
}

/** Filter bars to those strictly within the trade's open → close window. */
function barsInWindow(
  bars: ExcursionBar[],
  openTimeMs: number,
  closeTimeMs: number
): ExcursionBar[] {
  // Include bars at or after openTime AND at or before closeTime. We give
  // a 1-second grace on each side so the bar at the exact entry / exit time
  // is included.
  return bars.filter(
    (b) => b.time >= openTimeMs - 1000 && b.time <= closeTimeMs + 1000
  );
}

/**
 * Compute MAE / MFE for a single trade from its in-window bars.
 *
 * Returns null when there are no usable bars (no price data available — the
 * trade is then skipped in the aggregate stats but kept in the per-trade
 * list with mae=0 / mfe=0).
 */
function computeTradeExcursion(
  trade: ExcursionTrade,
  bars: ExcursionBar[]
): TradeExcursion | null {
  if (!bars.length) return null;

  const isLong = trade.direction === "buy" || trade.direction === "long";

  let maePrice = 0;
  let mfePrice = 0;

  for (const b of bars) {
    if (!Number.isFinite(b.high) || !Number.isFinite(b.low)) continue;
    if (isLong) {
      // Adverse: low below entry. Favorable: high above entry.
      const adverse = b.low - trade.openPrice;
      const favorable = b.high - trade.openPrice;
      if (adverse < maePrice) maePrice = adverse;
      if (favorable > mfePrice) mfePrice = favorable;
    } else {
      // Short: adverse when high above entry, favorable when low below entry.
      const adverse = trade.openPrice - b.high;
      const favorable = trade.openPrice - b.low;
      if (adverse < maePrice) maePrice = adverse;
      if (favorable > mfePrice) mfePrice = favorable;
    }
  }

  // R-multiple conversion: risk = |entry − stop|. Null when no stop is set.
  let maeR: number | null = null;
  let mfeR: number | null = null;
  if (
    trade.sl != null &&
    Number.isFinite(trade.sl) &&
    trade.openPrice !== trade.sl
  ) {
    const risk = Math.abs(trade.openPrice - trade.sl);
    if (risk > 0) {
      maeR = maePrice / risk;
      mfeR = mfePrice / risk;
    }
  }

  const outcome = isWin(trade) ? "win" : "loss";

  return {
    tradeId: trade.id,
    symbol: trade.symbol,
    direction: trade.direction,
    mae: maePrice,
    mfe: mfePrice,
    maeR,
    mfeR,
    rMultiple: trade.rMultiple,
    outcome,
  };
}

function avg(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((s, v) => s + v, 0) / values.length;
}

function roundTo(v: number, dp: number): number {
  const f = Math.pow(10, dp);
  return Math.round(v * f) / f;
}

// ── Public function ─────────────────────────────────────────────────────────

/**
 * Compute MAE / MFE excursions for every closed trade.
 *
 * @param trades      The closed trades to analyze.
 * @param priceSeries Pre-fetched per-symbol bar series (the API route fetches
 *                    these from Yahoo / market-data). Trades whose symbol isn't
 *                    in this map are skipped in the aggregate stats.
 */
export function computeExcursions(
  trades: ExcursionTrade[],
  priceSeries: Record<string, ExcursionBar[]>
): ExcursionResult {
  const perTrade: TradeExcursion[] = [];
  const skippedIds: string[] = [];

  for (const t of trades) {
    if (t.status !== "closed") continue;
    if (t.closeTime == null) continue;

    const openMs = new Date(t.openTime).getTime();
    const closeMs = new Date(t.closeTime).getTime();
    if (!Number.isFinite(openMs) || !Number.isFinite(closeMs)) continue;

    const bars = priceSeries[t.symbol] ?? [];
    const inWindow = barsInWindow(bars, openMs, closeMs);
    const ex = computeTradeExcursion(t, inWindow);

    if (!ex) {
      skippedIds.push(t.id);
      // Still record the trade with zeros so the caller can see the symbol
      // was attempted. outcome is computed from the stored rMultiple.
      perTrade.push({
        tradeId: t.id,
        symbol: t.symbol,
        direction: t.direction,
        mae: 0,
        mfe: 0,
        maeR: null,
        mfeR: null,
        rMultiple: t.rMultiple,
        outcome: isWin(t) ? "win" : "loss",
      });
      continue;
    }
    perTrade.push(ex);
  }

  // Split into winners / losers (using the R-capable subset for averages).
  const withR = perTrade.filter((p) => p.maeR != null && p.mfeR != null);
  const winners = withR.filter((p) => p.outcome === "win");
  const losers = withR.filter((p) => p.outcome === "loss");

  const avgMaeWinners = avg(winners.map((p) => p.maeR!));
  const avgMaeLosers = avg(losers.map((p) => p.maeR!));
  const avgMfeWinners = avg(winners.map((p) => p.mfeR!));
  const avgMfeLosers = avg(losers.map((p) => p.mfeR!));

  // Premature stops: |MAE| < 0.5R but trade still lost (price barely moved
  // against entry but the trade closed negative — stop was too tight or the
  // user bailed early).
  const prematureStops = perTrade.filter(
    (p) =>
      p.outcome === "loss" &&
      p.maeR != null &&
      Math.abs(p.maeR) < 0.5
  );

  // Premature targets: MFE ≥ 2R but final rMultiple < 1R (price ran 2R+ in
  // favor but trade closed at <1R — target was too tight).
  const prematureTargets = perTrade.filter(
    (p) =>
      p.mfeR != null &&
      p.mfeR >= 2 &&
      p.rMultiple != null &&
      Number.isFinite(p.rMultiple) &&
      p.rMultiple < 1
  );

  const recommendations = buildRecommendations({
    totalTrades: perTrade.length,
    avgMaeWinners,
    avgMaeLosers,
    avgMfeWinners,
    avgMfeLosers,
    prematureStops: prematureStops.length,
    prematureTargets: prematureTargets.length,
    skipped: skippedIds.length,
  });

  // Round the per-trade R values for display cleanliness.
  const rounded = perTrade.map((p) => ({
    ...p,
    mae: roundTo(p.mae, 6),
    mfe: roundTo(p.mfe, 6),
    maeR: p.maeR == null ? null : roundTo(p.maeR, 3),
    mfeR: p.mfeR == null ? null : roundTo(p.mfeR, 3),
    rMultiple:
      p.rMultiple == null || !Number.isFinite(p.rMultiple)
        ? null
        : roundTo(p.rMultiple, 3),
  }));

  return {
    trades: rounded,
    summary: {
      avgMaeWinners: avgMaeWinners == null ? null : roundTo(avgMaeWinners, 3),
      avgMaeLosers: avgMaeLosers == null ? null : roundTo(avgMaeLosers, 3),
      avgMfeWinners: avgMfeWinners == null ? null : roundTo(avgMfeWinners, 3),
      avgMfeLosers: avgMfeLosers == null ? null : roundTo(avgMfeLosers, 3),
      prematureStops: {
        count: prematureStops.length,
        tradeIds: prematureStops.map((p) => p.tradeId),
      },
      prematureTargets: {
        count: prematureTargets.length,
        tradeIds: prematureTargets.map((p) => p.tradeId),
      },
      totalTrades: perTrade.length,
      skipped: skippedIds.length,
    },
    recommendations,
  };
}

// ── Recommendation engine ─────────────────────────────────────────────────────

interface RecInput {
  totalTrades: number;
  avgMaeWinners: number | null;
  avgMaeLosers: number | null;
  avgMfeWinners: number | null;
  avgMfeLosers: number | null;
  prematureStops: number;
  prematureTargets: number;
  skipped: number;
}

function buildRecommendations(r: RecInput): string[] {
  const recs: string[] = [];

  if (r.totalTrades === 0) {
    recs.push(
      "No closed trades to analyze. Import or paper-trade a few closed positions first."
    );
    return recs;
  }

  if (r.skipped > 0) {
    recs.push(
      `${r.skipped} trade(s) had no price history available — MAE/MFE not computed. ` +
        `Import intraday price data for the affected symbols to get full excursion stats.`
    );
  }

  // Stop-too-tight signal: a high premature-stops count.
  if (r.prematureStops > 0) {
    recs.push(
      `${r.prematureStops} trade(s) had a small adverse excursion (< 0.5R) but still closed as a loss — ` +
        `consider widening your stop placement. These trades were likely stopped out before the setup had room to work.`
    );
  }

  // Target-too-tight signal.
  if (r.prematureTargets > 0) {
    recs.push(
      `${r.prematureTargets} trade(s) reached ≥2R in favor but closed at <1R — ` +
        `consider trailing your stop or widening your take-profit target to capture more of the move.`
    );
  }

  // Win-vs-loss MAE comparison.
  if (
    r.avgMaeWinners != null &&
    r.avgMaeLosers != null &&
    Number.isFinite(r.avgMaeWinners) &&
    Number.isFinite(r.avgMaeLosers)
  ) {
    const winnerDrawdown = Math.abs(r.avgMaeWinners);
    const loserDrawdown = Math.abs(r.avgMaeLosers);
    if (loserDrawdown > winnerDrawdown * 1.5) {
      recs.push(
        `Losers averaged ${Math.abs(r.avgMaeLosers).toFixed(2)}R of adverse excursion vs ` +
          `${Math.abs(r.avgMaeWinners).toFixed(2)}R for winners — the gap suggests winners ` +
          `and losers are being distinguished by price action, not by random noise. Tighten entries ` +
          `so losers are cut earlier (before they reach full −1R).`
      );
    } else if (winnerDrawdown > loserDrawdown * 1.2) {
      recs.push(
        `Winners actually had a LARGER average adverse excursion (${Math.abs(r.avgMaeWinners).toFixed(2)}R) ` +
          `than losers (${Math.abs(r.avgMaeLosers).toFixed(2)}R) — your stops may be too tight on what ` +
          `would have been winning trades. Consider giving entries more breathing room.`
      );
    }
  }

  // MFE comparison.
  if (
    r.avgMfeWinners != null &&
    r.avgMfeLosers != null &&
    Number.isFinite(r.avgMfeWinners) &&
    Number.isFinite(r.avgMfeLosers)
  ) {
    if (r.avgMfeWinners < 1.0) {
      recs.push(
        `Winners only reached ${r.avgMfeWinners.toFixed(2)}R of favorable excursion on average — ` +
          `your winning trades have limited runway. Either the timeframe is too short, or the setup ` +
          `lacks follow-through. Consider holding winners longer or letting them run with a trailing stop.`
      );
    }
    if (r.avgMfeLosers > 1.5) {
      recs.push(
        `Losers peaked at ${r.avgMfeLosers.toFixed(2)}R in favor on average before reversing — ` +
          `you're giving back meaningful gains. Add a break-even stop or scale out as soon as the trade ` +
          `reaches +1R to protect against full reversals.`
      );
    }
  }

  if (recs.length === 0) {
    recs.push(
      "No structural issues detected — MAE/MFE profile looks balanced. Keep tracking excursions to detect drift over time."
    );
  }

  return recs;
}
