// ─── Pair state and action ──────────────────────────────────────────────────
//
// A score is not a decision. This module turns the macro gap, the price trend
// and the cross-market flow into one state and one action for a pair.
//
//   State  — Continuation | Ranging | Reversal Risk
//   Action — Trade | Half size | Wait
//
// Rules (fixed, not tuned):
//
//   Ranging        |gap| is below PAIR_CONF_MEDIUM_DIFF (the same bar the
//                  ranking uses). Macro has no view strong enough to act on.
//   Continuation   |gap| is at or above the medium bar AND the 20-day price
//                  trend points the same way as the trade.
//   Reversal Risk  |gap| is at or above PAIR_CONF_HIGH_DIFF AND price moves
//                  against the gap. The score says one thing, price another.
//   Ranging        all other cases.
//
//   Trade      Continuation, and the flow score is at least +10 (the money
//              pushes the trade).
//   Half size  Continuation but flow is mixed or against, or Reversal Risk
//              with flow on the trade's side.
//   Wait       Ranging, or Reversal Risk with flow against.
//
// Slow turns: a new state must show up on 3 runs in a row before it is
// published, unless the gap is above PAIR_STRONG_DIFF. One week therefore
// cannot flip the read by itself.

import { PAIR_CONF_HIGH_DIFF, PAIR_CONF_MEDIUM_DIFF, PAIR_STRONG_DIFF } from "./constants";

export type PairStateLabel = "Continuation" | "Ranging" | "Reversal Risk";
export type PairAction = "Trade" | "Half size" | "Wait";

export interface PendingState {
  state: PairStateLabel;
  count: number;
}

export interface PairStateRead {
  state: PairStateLabel;
  action: PairAction;
  /** Plain-English reason for the state. */
  reason: string;
  /** True when this run changed the published state. */
  changed: boolean;
  pending: PendingState;
  gap_points: number;
  trend_20d_pct: number;
  flow_score: number;
}

const CONFIRM_RUNS = 3;

function baseState(
  direction: "Long" | "Short",
  gapPoints: number,
  trendPct: number
): PairStateLabel {
  const aligned = direction === "Long" ? trendPct > 0 : trendPct < 0;
  const abs = Math.abs(gapPoints);
  if (abs >= PAIR_CONF_HIGH_DIFF && !aligned) return "Reversal Risk";
  if (abs >= PAIR_CONF_MEDIUM_DIFF && aligned) return "Continuation";
  return "Ranging";
}

function pickAction(
  state: PairStateLabel,
  flowScore: number,
  auctionBias?: "with" | "against" | "neutral",
  newsBlocked?: boolean
): PairAction {
  if (newsBlocked) return "Wait";
  if (state === "Ranging") return "Wait";
  // Failed auction in the trade direction = rejection verdict (Seb/Rida rule):
  // never promote a rejected breakout to full size, whatever the flow says.
  if (auctionBias === "against") return "Wait";
  const flowWith = flowScore >= 10 || auctionBias === "with";
  if (state === "Continuation") return flowWith ? "Trade" : "Half size";
  // Reversal Risk: only take it when the money backs the macro side.
  return flowWith ? "Half size" : "Wait";
}

export function readPairState(args: {
  direction: "Long" | "Short";
  gapPoints: number;
  /** 20-day change of the pair price, in percent. 0 when unknown. */
  trend20dPct: number;
  flowScore: number;
  /** Last published read, from the previous run. */
  previous?: { state: PairStateLabel; pending?: PendingState };
  /** Daily-close auction acceptance verdict for this pair/direction. */
  auction?: { state: string; direction_bias: "with" | "against" | "neutral"; reason: string };
  /** High-impact release within the entry window — hard block (Capital_Hungry rule). */
  newsBlocked?: boolean;
}): PairStateRead {
  const { direction, gapPoints, trend20dPct, flowScore, previous, auction, newsBlocked } = args;
  const fresh = baseState(direction, gapPoints, trend20dPct);

  let state = fresh;
  let changed = false;
  let pending: PendingState = { state: fresh, count: 1 };

  if (previous && previous.state !== fresh) {
    const prevPending = previous.pending ?? { state: fresh, count: 0 };
    const count =
      prevPending.state === fresh ? prevPending.count + 1 : 1;
    const strong = Math.abs(gapPoints) >= PAIR_STRONG_DIFF;
    if (count >= CONFIRM_RUNS || strong) {
      state = fresh;
      changed = true;
      pending = { state: fresh, count };
    } else {
      state = previous.state;
      pending = { state: fresh, count };
    }
  } else if (previous) {
    state = previous.state;
    pending = { state: fresh, count: 0 };
  }

  const reason =
    state === "Ranging"
      ? `Gap ${Math.abs(gapPoints).toFixed(1)} points is below the ${PAIR_CONF_MEDIUM_DIFF.toFixed(0)}-point bar` +
        (Math.abs(gapPoints) >= PAIR_CONF_MEDIUM_DIFF
          ? ", and price does not confirm the side."
          : ".")
      : state === "Continuation"
        ? `Gap ${Math.abs(gapPoints).toFixed(1)} points, and the 20-day trend (${trend20dPct.toFixed(1)}%) goes the same way.`
        : `Gap ${Math.abs(gapPoints).toFixed(1)} points, but the 20-day trend (${trend20dPct.toFixed(1)}%) fights it.`;

  return {
    state,
    action: pickAction(state, flowScore, auction?.direction_bias, newsBlocked),
    reason: auction ? `${reason} Auction ${auction.state}: ${auction.reason}.` : reason,
    changed,
    pending,
    gap_points: Math.round(gapPoints * 10) / 10,
    trend_20d_pct: Math.round(trend20dPct * 10) / 10,
    flow_score: flowScore,
  };
}
