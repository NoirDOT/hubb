// ─── Auction acceptance (daily-bar proxy) ────────────────────────────────────
//
// Implements the shared rule from @ridajarid2 (field guide) and @Seb_TFX
// (macro + auction masterclass): fundamentals give direction, the auction
// gives the verdict. A breakout only counts when price is ACCEPTED beyond
// the prior level — held there with time (and, on futures, volume). A push
// beyond value that fails and returns inside within a session or two is a
// REJECTION: the narrative was voted down, expect rotation back.
//
// Honest scope: this repo trades daily spot-FX candles from Yahoo, which
// have no reliable volume profile (no POC/TPO/VAH from these bars). So this
// module implements the TIME leg only, on closes:
//   - level   = highest/lowest CLOSE of the prior `lookback` sessions
//               (excluding the last 2 test sessions)
//   - accepted = both of the last 2 closes stay beyond the level
//   - failed   = first test close beyond the level, second back inside
//   - probing  = only the latest close beyond the level (not yet accepted)
//   - balance  = last 2 closes inside the prior range
// It is a proxy for acceptance, labelled as such wherever it is surfaced.

export type AuctionState = "imbalance" | "balance" | "failed" | "unknown";

export interface AuctionRead {
  state: AuctionState;
  /** "with" = acceptance confirms the trade direction; "against" = a failed
   *  breakout in the trade direction (rejection); "neutral" = no verdict yet. */
  direction_bias: "with" | "against" | "neutral";
  /** The prior-session level being tested (prior high for Long, low for Short). */
  level: number | null;
  closes_beyond: number;
  reason: string;
  basis: string;
}

export interface AuctionCandle {
  close: number;
  high?: number;
  low?: number;
  volume?: number;
}

export function evaluateAuctionAcceptance(
  candles: AuctionCandle[],
  direction: "Long" | "Short",
  lookback = 20,
): AuctionRead {
  const basis = "daily-close time acceptance (no volume profile on spot FX)";
  const closes = candles.map((c) => c.close).filter((v) => Number.isFinite(v) && v > 0);
  if (closes.length < lookback + 3) {
    return {
      state: "unknown",
      direction_bias: "neutral",
      level: null,
      closes_beyond: 0,
      reason: `only ${closes.length} usable closes — no auction verdict`,
      basis,
    };
  }

  const test = closes.slice(-2);
  const prior = closes.slice(-lookback - 2, -2);
  const long = direction === "Long";
  const level = long ? Math.max(...prior) : Math.min(...prior);
  const beyond = (v: number) => (long ? v > level : v < level);
  const closesBeyond = test.filter(beyond).length;

  if (closesBeyond === 2) {
    return {
      state: "imbalance",
      direction_bias: "with",
      level,
      closes_beyond: 2,
      reason: `accepted beyond ${level.toFixed(5)} for 2 closes — value is migrating ${long ? "up" : "down"}`,
      basis,
    };
  }
  if (beyond(test[0]) && !beyond(test[1])) {
    return {
      state: "failed",
      direction_bias: "against",
      level,
      closes_beyond: 1,
      reason: `push beyond ${level.toFixed(5)} failed and closed back inside — rejection, expect rotation back`,
      basis,
    };
  }
  if (closesBeyond === 1) {
    return {
      state: "balance",
      direction_bias: "neutral",
      level,
      closes_beyond: 1,
      reason: `only the latest close is beyond ${level.toFixed(5)} — probing, not yet accepted`,
      basis,
    };
  }
  return {
    state: "balance",
    direction_bias: "neutral",
    level,
    closes_beyond: 0,
    reason: `still inside the prior ${lookback}-session range (level ${level.toFixed(5)}) — balanced, no verdict`,
    basis,
  };
}
