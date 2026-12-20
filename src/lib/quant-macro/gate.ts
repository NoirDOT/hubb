// ─── Advisor gate JSON (TRADE / REDUCE_SIZE / STAND_ASIDE) ──────────────────
//
// Replaces the keyword table as the EA-facing output. It carries:
//   - decisions per currency
//   - event risk windows in UTC (release start to release + prop blackout)
//   - digest state (DIGESTING / DIGESTED / NONE)
//   - prop_blackout_active
//   - correlated USD exposure across open pairs
//   - direction state per currency
//   - measured drift score per pair (+1d / +5d, from the reaction study)
//   - liquidity flags
//   - cross-asset confirmation flag (disagreement lowers to REDUCE_SIZE)
//
// Pure builder (no DB reads): callers pass events, states, exposure and now.

import type { CalendarEvent } from "./types";
import { buildPlaybooks } from "./playbook";
import {
  classifyEvent,
  pairDirectionStates,
  type DirectionState,
  type PairDirection,
} from "./direction-state";
import { getPropConfig } from "./prop-config";
import { isWeekendMarketClosed, liquidityFlags, type LiquidityFlags } from "./liquidity-calendar";
import { digestState } from "./digested";
import {
  driftForCurrencyEvent,
  eventCodeOf,
  pairDriftScores,
  tierForCurrencyEvent,
  type EventReactionMap,
  type PairDriftScore,
} from "./reaction-scores";

export type GateDecision = "TRADE" | "REDUCE_SIZE" | "STAND_ASIDE";

/** Hours before release when the gate window opens. Shared with advisor-note. */
export const GATE_WINDOW_HOURS = 24;

export interface GateEventWindow {
  currency: string;
  event: string;
  start_utc: string;
  end_utc: string;
  impact: string;
  tier: string;
  /** "measured" when the tier came from the reaction study, else "keyword". */
  tier_source: "measured" | "keyword";
  digest_state: string;
  /** Measured drift for the pairs that trade this currency. */
  drift_1d_pct: number | null;
  drift_5d_pct: number | null;
  drift_n: number | null;
}

export interface GateRegimeV2 {
  policy_stance: string;
  inflation_trend: string;
  labour_trend: string;
  p_bear: number | null;
  asof: string;
}

export interface GateJsonV2 {
  date: string;
  generated_at_utc: string;
  regime: string;
  regime_v2: GateRegimeV2 | null;
  bias: string;
  decisions: Record<string, GateDecision>;
  event_risk_windows_utc: GateEventWindow[];
  stand_aside: string[];
  digest_state: "DIGESTING" | "DIGESTED" | "NONE";
  prop_blackout_active: boolean;
  prop_blackout_minutes: number;
  correlated_usd_exposure: { usd_risk_pct: number; max_pct: number; overweight: boolean };
  cross_asset_confirmed: boolean | null;
  /**
   * Which surprise bucket the measured tiers/drift came from:
   * "consensus" (logged forecasts), "proxy" (rolling-mean expectation),
   * or "none" (no stored reaction rows — keyword tiers only). The two
   * buckets are never mixed; the gate always states which one it used.
   */
  surprise_kind: "consensus" | "proxy" | "none";
  /** FX week closed (Fri 22:00 UTC → Sun 22:00 UTC). Decisions are unchanged;
   *  UIs must not present a closed weekend market as “clear to trade”. */
  market_closed: boolean;
  direction_states: Record<string, { stance: string; evidence: string }>;
  /** Pair leans derived from the two legs' direction states (both legs required). */
  pair_direction: Record<string, PairDirection>;
  pair_drift_scores: Record<string, PairDriftScore>;
  liquidity: LiquidityFlags;
  restricted_instruments: string[];
}

export interface OpenPosition {
  pair: string;
  riskPct: number;
}

const USD_PAIRS = ["EURUSD", "GBPUSD", "USDJPY", "USDCHF", "USDCAD", "AUDUSD", "NZDUSD"];

/** Combined USD risk across correlated pairs (EURUSD + GBPUSD share the USD leg). */
export function correlatedUsdExposure(
  positions: OpenPosition[],
  maxPct = 1.0
): { usd_risk_pct: number; max_pct: number; overweight: boolean } {
  let sum = 0;
  for (const p of positions) {
    const key = p.pair.toUpperCase().replace("/", "");
    if (USD_PAIRS.includes(key)) sum += p.riskPct;
  }
  const usd_risk_pct = Math.round(sum * 100) / 100;
  return { usd_risk_pct, max_pct: maxPct, overweight: usd_risk_pct > maxPct };
}

function clampDown(d: GateDecision): GateDecision {
  if (d === "TRADE") return "REDUCE_SIZE";
  return d; // REDUCE_SIZE and STAND_ASIDE stay
}

function eventDueMs(ev: CalendarEvent): number | null {
  const iso = (ev as { release_ts_utc?: string; ts_utc?: string }).release_ts_utc ??
    (ev as { ts_utc?: string }).ts_utc;
  if (iso) {
    const t = Date.parse(iso);
    if (Number.isFinite(t)) return t;
  }
  if (ev.date && ev.time && ev.time !== "TBD") {
    const t = Date.parse(`${ev.date}T${ev.time}:00Z`);
    if (Number.isFinite(t)) return t;
  }
  return null;
}

/** Build the gate JSON for EAs and the HUBB gate endpoint. */
export function buildGateJson(args: {
  events: CalendarEvent[];
  now?: Date;
  regime?: string;
  regimeV2?: {
    policyStance: string;
    inflationTrend: string;
    labourTrend: string;
    pBear: number | null;
    asof: string;
  } | null;
  bias?: string;
  directionStates?: Record<string, DirectionState>;
  crossAssetConfirmed?: boolean | null;
  openPositions?: OpenPosition[];
  /** Measured reaction rows. When present, they set the tier, not the names. */
  eventReactions?: EventReactionMap | null;
  /**
   * Surprise bucket the eventReactions rows belong to. Pass the kind from
   * getPreferredEventReactionMap(); when omitted it is derived from the
   * rows (single kind) or "none" when there are no rows.
   */
  surpriseKind?: "consensus" | "proxy" | "none";
}): GateJsonV2 {
  const surpriseKind: GateJsonV2["surprise_kind"] = (() => {
    if (args.surpriseKind) return args.surpriseKind;
    const kinds = new Set<string>();
    for (const list of Object.values(args.eventReactions ?? {})) {
      for (const r of list) if (r.surpriseKind) kinds.add(r.surpriseKind);
    }
    if (kinds.size === 1) return [...kinds][0] as GateJsonV2["surprise_kind"];
    if (kinds.size === 0 && Object.keys(args.eventReactions ?? {}).length > 0) return "consensus";
    return "none";
  })();
  const now = args.now ?? new Date();
  const nowMs = now.getTime();
  const prop = getPropConfig();
  const playbooks = buildPlaybooks(args.events);
  const windowMinutes = 60;

  const windows: GateEventWindow[] = [];
  const windowEvents: Array<{ currency: string; eventCode: string }> = [];
  const standAside = new Set<string>();
  const decisions: Record<string, GateDecision> = {};
  const currencies = new Set<string>();
  let propBlackoutActive = false;
  let nearestEvent: { ms: number; name: string; eventCode: string; currency: string } | null = null;

  for (const ev of args.events) {
    const dueMs = eventDueMs(ev);
    if (dueMs == null) continue;
    const impact = String(ev.importance ?? (ev as { impact?: string }).impact ?? "low").toLowerCase();
    if (impact !== "high") continue;
    const ccy = String(ev.currency ?? "").toUpperCase();
    if (!ccy) continue;

    const blackoutEnd = dueMs + prop.blackoutMinutes * 60000;
    const minsToRelease = (dueMs - nowMs) / 60000;
    const inBlackout = nowMs >= dueMs - prop.blackoutMinutes * 60000 && nowMs <= blackoutEnd;
    if (inBlackout) propBlackoutActive = true;

    // Windows for the next 24h (plus any in progress).
    if (blackoutEnd >= nowMs - 4 * 3600 * 1000 && dueMs <= nowMs + GATE_WINDOW_HOURS * 3600 * 1000) {
      currencies.add(ccy);
      const eventName = String(ev.event ?? "");
      const eventCode = eventCodeOf(ccy, eventName);
      const cls = classifyEvent(eventName);
      const measured = tierForCurrencyEvent(args.eventReactions, ccy, eventCode);
      const tier = measured?.tier ?? cls.tier;
      const drift = driftForCurrencyEvent(args.eventReactions, ccy, eventCode);
      const digest = digestState({
        releaseMs: dueMs,
        nowMs,
        blackoutMinutes: prop.blackoutMinutes,
        tier,
      });
      windows.push({
        currency: ccy,
        event: eventName,
        start_utc: new Date(dueMs).toISOString(),
        end_utc: new Date(blackoutEnd).toISOString(),
        impact,
        tier,
        tier_source: measured ? "measured" : "keyword",
        digest_state: digest.state,
        drift_1d_pct: drift?.drift1dPct ?? null,
        drift_5d_pct: drift?.drift5dPct ?? null,
        drift_n: drift?.n ?? null,
      });
      windowEvents.push({ currency: ccy, eventCode });
      if (dueMs <= nowMs + windowMinutes * 60000 && blackoutEnd >= nowMs) {
        standAside.add(ccy);
      }
      if (!nearestEvent || Math.abs(dueMs - nowMs) < Math.abs(nearestEvent.ms - nowMs)) {
        nearestEvent = { ms: dueMs, name: eventName, eventCode, currency: ccy };
      }
    }
  }

  const exposure = correlatedUsdExposure(
    args.openPositions ?? [],
    prop.maxCorrelatedUsdRiskPct
  );

  // Base decisions per currency that has high-impact events in the window.
  for (const ccy of currencies) {
    let d: GateDecision = "TRADE";
    if (standAside.has(ccy) || propBlackoutActive) d = "STAND_ASIDE";
    // Cross-asset disagreement lowers the gate to REDUCE_SIZE.
    if (args.crossAssetConfirmed === false) d = clampDown(d);
    if (exposure.overweight && USD_PAIRS.some((p) => p.includes(ccy) || p.startsWith(ccy))) {
      d = clampDown(d);
    }
    decisions[ccy] = d;
  }

  // Digest state for the nearest event (within -4h .. +1h window).
  let digestOverall: GateJsonV2["digest_state"] = "NONE";
  if (nearestEvent && nearestEvent.ms <= nowMs + 3600000 && nearestEvent.ms >= nowMs - 4 * 3600000) {
    const cls = classifyEvent(nearestEvent.name);
    const measured = tierForCurrencyEvent(
      args.eventReactions,
      nearestEvent.currency,
      nearestEvent.eventCode
    );
    digestOverall = digestState({
      releaseMs: nearestEvent.ms,
      nowMs,
      blackoutMinutes: prop.blackoutMinutes,
      tier: measured?.tier ?? cls.tier,
    }).state;
  }

  const directionStates: GateJsonV2["direction_states"] = {};
  for (const [ccy, st] of Object.entries(args.directionStates ?? {})) {
    directionStates[ccy] = { stance: st.stance, evidence: st.evidence };
  }

  return {
    date: now.toISOString().slice(0, 10),
    generated_at_utc: now.toISOString(),
    regime: args.regime ?? "unknown",
    regime_v2: args.regimeV2
      ? {
          policy_stance: args.regimeV2.policyStance,
          inflation_trend: args.regimeV2.inflationTrend,
          labour_trend: args.regimeV2.labourTrend,
          p_bear: args.regimeV2.pBear,
          asof: args.regimeV2.asof,
        }
      : null,
    bias: args.bias ?? "neutral",
    decisions,
    event_risk_windows_utc: windows,
    stand_aside: Array.from(standAside),
    digest_state: digestOverall,
    prop_blackout_active: propBlackoutActive,
    prop_blackout_minutes: prop.blackoutMinutes,
    correlated_usd_exposure: exposure,
    cross_asset_confirmed: args.crossAssetConfirmed ?? null,
    surprise_kind: surpriseKind,
    market_closed: isWeekendMarketClosed(now),
    direction_states: directionStates,
    pair_direction: pairDirectionStates(args.directionStates ?? {}),
    pair_drift_scores: pairDriftScores(args.eventReactions, windowEvents),
    liquidity: liquidityFlags(now),
    restricted_instruments: prop.restrictedInstruments,
  };
}

/** Pair driver map re-export for callers of the gate endpoint. */
export { getPairDrivers } from "./pair-drivers";
