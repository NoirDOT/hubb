// ─── Digested-entry rules ────────────────────────────────────────────────────
//
// The gate shows DIGESTING or DIGESTED so range-break setups only fire after
// the first move has settled. "Digested" per event class:
//   - day_shifter / noise: blackout over.
//   - direction_setter: blackout over AND the first post-event 1h bar is closed
//     AND price has left that bar's range (or 4 hours have passed).
//
// Pure. Intraday bars (15m or 1h) are optional; without bars only the time
// rules apply and the result says so.

import type { Bar } from "./reaction-study-v2";
import type { EventTier } from "./direction-state";

export type DigestState = "DIGESTING" | "DIGESTED";

export interface DigestResult {
  state: DigestState;
  reason: string;
  firstPostEventRange: { high: number; low: number } | null;
}

export function digestState(args: {
  releaseMs: number;
  nowMs: number;
  blackoutMinutes?: number;
  tier?: EventTier;
  intradayBars?: Bar[];
}): DigestResult {
  const blackoutMinutes = args.blackoutMinutes ?? 15;
  const tier = args.tier ?? "direction_setter";
  const blackoutEnd = args.releaseMs + blackoutMinutes * 60000;

  if (args.nowMs < blackoutEnd) {
    return { state: "DIGESTING", reason: "no-trade window is still open", firstPostEventRange: null };
  }
  if (tier !== "direction_setter") {
    return { state: "DIGESTED", reason: "blackout over; day-shifter class", firstPostEventRange: null };
  }
  if (args.nowMs >= args.releaseMs + 4 * 3600 * 1000) {
    return { state: "DIGESTED", reason: "4 hours after release", firstPostEventRange: null };
  }

  const bars = args.intradayBars ?? [];
  const post = bars.filter((b) => b.tsUtc >= args.releaseMs && b.tsUtc <= args.releaseMs + 60 * 60000);
  if (post.length < 2) {
    return {
      state: "DIGESTING",
      reason: "first post-event 1h range not resolved (no intraday bars yet)",
      firstPostEventRange: null,
    };
  }
  const high = Math.max(...post.map((b) => b.high));
  const low = Math.min(...post.map((b) => b.low));
  const firstHourClosed = args.nowMs >= args.releaseMs + 60 * 60000;
  const latest = bars[bars.length - 1];

  if (firstHourClosed && latest && (latest.close > high || latest.close < low)) {
    return {
      state: "DIGESTED",
      reason: "first post-event 1h range resolved",
      firstPostEventRange: { high, low },
    };
  }
  return {
    state: "DIGESTING",
    reason: firstHourClosed
      ? "price is still inside the first post-event 1h range"
      : "first post-event hour is not closed yet",
    firstPostEventRange: { high, low },
  };
}
