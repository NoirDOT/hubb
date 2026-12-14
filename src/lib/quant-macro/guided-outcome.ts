// ─── Guided-call outcome scoring (track record) ──────────────────────────────
//
// A guidance system earns trust only by being scored against reality. Every
// saved guided call is replayed against daily closes after its date:
//   - stop/trade target touched first  -> -1R / +riskReward R
//   - 20 trading days elapsed          -> completed at the day-20 close (R)
//   - 5–19 days elapsed                -> still open, current R shown
//   - stand-aside days                 -> no_trade (counted, R = null)
//
// Pure functions only — the API route fetches candles and passes them in.

export interface GuidedCallLike {
  dateKey: string; // YYYY-MM-DD (UTC date the call was saved)
  decision: string; // "guided_trade" | "stand_aside"
  pair: string | null;
  direction: string | null; // "Long" | "Short"
  entry: number | null;
  stop: number | null;
  target: number | null;
  riskReward: number | null;
}

export interface GuidedOutcome {
  status: "target_hit" | "stopped_out" | "completed_20d" | "still_open" | "no_trade" | "insufficient_data";
  rMultiple: number | null;
  daysObserved: number;
}

export interface OutcomeCandle {
  timestamp: number; // unix seconds
  close: number;
}

function dateKeyOf(unixSec: number): string {
  return new Date(unixSec * 1000).toISOString().slice(0, 10);
}

export function scoreGuidedCall(call: GuidedCallLike, candles: OutcomeCandle[]): GuidedOutcome {
  if (call.decision !== "guided_trade" || !call.pair || !call.direction || call.entry == null || call.stop == null || call.target == null) {
    return { status: "no_trade", rMultiple: null, daysObserved: 0 };
  }
  const sign = call.direction === "Short" ? -1 : 1;
  const riskDist = Math.abs(call.entry - call.stop);
  if (!(riskDist > 0)) return { status: "insufficient_data", rMultiple: null, daysObserved: 0 };

  const after = candles
    .filter((c) => Number.isFinite(c.close) && dateKeyOf(c.timestamp) >= call.dateKey)
    .sort((a, b) => a.timestamp - b.timestamp);
  if (after.length === 0) return { status: "insufficient_data", rMultiple: null, daysObserved: 0 };

  for (let i = 0; i < after.length; i++) {
    const close = after[i]!.close;
    if (sign > 0) {
      if (close <= call.stop) return { status: "stopped_out", rMultiple: -1, daysObserved: i + 1 };
      if (close >= call.target) {
        return { status: "target_hit", rMultiple: Math.round(((call.target - call.entry) / riskDist) * 100) / 100, daysObserved: i + 1 };
      }
    } else {
      if (close >= call.stop) return { status: "stopped_out", rMultiple: -1, daysObserved: i + 1 };
      if (close <= call.target) {
        return { status: "target_hit", rMultiple: Math.round(((call.entry - call.target) / riskDist) * 100) / 100, daysObserved: i + 1 };
      }
    }
  }

  const last = after[after.length - 1]!;
  const rNow = Math.round((((last.close - call.entry) * sign) / riskDist) * 100) / 100;
  if (after.length >= 20) {
    return { status: "completed_20d", rMultiple: rNow, daysObserved: after.length };
  }
  return { status: "still_open", rMultiple: rNow, daysObserved: after.length };
}

export interface TrackRecordStats {
  calls: number;
  tradeCalls: number;
  standAside: number;
  resolved: number;
  wins: number;
  hitRatePct: number | null;
  avgR: number | null;
}

/**
 * Self-calibration: if the guide's resolved calls are losing (hit rate
 * <40% over ≥10 resolved), downgrade the confidence bucket one step and
 * say so. Never upgrades — a good streak does not inflate confidence.
 */
export function capConfidenceByTrackRecord(
  confidence: "High" | "Medium" | "Low" | "Stand aside",
  stats: Pick<TrackRecordStats, "resolved" | "hitRatePct"> | null | undefined,
): { confidence: "High" | "Medium" | "Low" | "Stand aside"; reason: string | null } {
  if (!stats || stats.resolved < 10 || stats.hitRatePct == null) return { confidence, reason: null };
  if (stats.hitRatePct >= 40) return { confidence, reason: null };
  const downgrade: Record<string, "High" | "Medium" | "Low" | "Stand aside"> = {
    High: "Medium",
    Medium: "Low",
    Low: "Stand aside",
    "Stand aside": "Stand aside",
  };
  const next = downgrade[confidence] ?? confidence;
  return {
    confidence: next,
    reason: `capped by track record: ${stats.resolved} resolved guided calls at ${stats.hitRatePct}% hit rate (<40%)`,
  };
}

export interface ShadowPoint {
  dateKey: string;
  equity: number;
}

/**
 * Shadow (paper) equity curve from scored guided calls: start at
 * startingEquity, add R × riskUsd per resolved trade call in date order.
 * Stand-aside days and unresolved calls don't move equity.
 */
export function shadowEquityCurve(
  scored: Array<{ dateKey: string; decision: string; riskUsd: number; outcome: GuidedOutcome }>,
  startingEquity: number,
): { equity: number; curve: ShadowPoint[]; resolvedTrades: number } {
  const ordered = [...scored].sort((a, b) => (a.dateKey < b.dateKey ? -1 : 1));
  let equity = startingEquity;
  let resolvedTrades = 0;
  const curve: ShadowPoint[] = [{ dateKey: ordered[0]?.dateKey ?? "", equity: Math.round(equity * 100) / 100 }];
  for (const s of ordered) {
    const final = s.outcome.status === "target_hit" || s.outcome.status === "stopped_out" || s.outcome.status === "completed_20d";
    if (s.decision === "guided_trade" && final && s.outcome.rMultiple != null) {
      equity += s.outcome.rMultiple * s.riskUsd;
      resolvedTrades++;
      curve.push({ dateKey: s.dateKey, equity: Math.round(equity * 100) / 100 });
    }
  }
  return { equity: Math.round(equity * 100) / 100, curve, resolvedTrades };
}

export function aggregateTrackRecord(
  scored: Array<{ outcome: GuidedOutcome }>,
): TrackRecordStats {
  let tradeCalls = 0;
  let standAside = 0;
  let resolved = 0;
  let wins = 0;
  let rSum = 0;
  for (const { outcome } of scored) {
    if (outcome.status === "no_trade") {
      standAside++;
      continue;
    }
    tradeCalls++;
    const final = outcome.status === "target_hit" || outcome.status === "stopped_out" || outcome.status === "completed_20d";
    if (final && outcome.rMultiple != null) {
      resolved++;
      rSum += outcome.rMultiple;
      if (outcome.rMultiple > 0) wins++;
    }
  }
  return {
    calls: scored.length,
    tradeCalls,
    standAside,
    resolved,
    wins,
    hitRatePct: resolved > 0 ? Math.round((wins / resolved) * 1000) / 10 : null,
    avgR: resolved > 0 ? Math.round((rSum / resolved) * 100) / 100 : null,
  };
}
