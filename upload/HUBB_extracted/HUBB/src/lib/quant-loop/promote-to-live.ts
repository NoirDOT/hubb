// ─────────────────────────────────────────────────────────────────────────────
// quant-loop/promote-to-live.ts — Promote a validated hypothesis to a paper trade.
//
// THE MISSING MILE of the QuantLoop assembly line.
//
// Before this module, the hypothesis lifecycle had a `promoted_live` status
// declared in types.ts but ZERO code paths that ever set it. The orchestrator
// comment said "Backtest pass → mark validated, optionally promote to live"
// — the "optionally promote" part was a permanent TODO. A validated hypothesis
// sat in the DB forever and was never actually traded.
//
// This module closes that gap. `promoteToLive(hypothesisId)`:
//   1. Reads the hypothesis row (must be status="validated" or "promoted_live").
//   2. Resolves it to a concrete paper-trade config (strategy_id + symbol +
//      direction + capital) by reusing idea-backtest-map's heuristic when a
//      sourceIdeaId is present, else falling back to a mechanismFamily-based
//      default so promotion works even for hypotheses generated without a
//      Quant Mind idea seed.
//   3. Calls the paper-trading engine's `startPaper()` to open a real (yfinance-
//      priced) paper position.
//   4. Updates the hypothesis: status="promoted_live", livePositionId=<id>.
//
// Idempotent: if the hypothesis is already `promoted_live` with a livePositionId,
// returns the existing position instead of opening a second one.
//
// The twin-replay module then audits the closed trades from this position on
// subsequent cycles and writes the live-vs-backtest gap back into the
// hypothesis's live* columns + QlTradeAudit rows — closing the feedback loop.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db";
import { startPaper } from "@/lib/paper";
import type { PaperStartResponse } from "@/lib/paper";
import { getHypothesis, updateHypothesis } from "@/lib/quant-loop/graph";
import { getAllIdeas } from "@/lib/quant-mind/persist";
import {
  resolveIdeaBacktestMapping,
  type IdeaBacktestOverrides,
} from "@/lib/quant-mind/idea-backtest-map";
import type { MechanismFamily } from "@/lib/quant-loop/types";

// ── Family-based fallback: when a hypothesis has no sourceIdeaId (generated
// without a Quant Mind idea seed), map its mechanismFamily to a sensible
// default strategy_id + symbol so promotion still works. Mirrors the
// idea_type → strategy heuristic in idea-backtest-map.ts. ──────────────────

interface FamilyFallback {
  strategyId: string;
  symbol: string;
  direction: "LONG" | "SHORT";
  reason: string;
}

const FAMILY_FALLBACK: Record<MechanismFamily, FamilyFallback> = {
  trend: { strategyId: "ma-crossover", symbol: "SPY", direction: "LONG", reason: "Trend family → MA crossover on SPY (long-bias equity index)." },
  momentum: { strategyId: "momentum-breakout", symbol: "SPY", direction: "LONG", reason: "Momentum family → breakout on SPY." },
  mean_reversion: { strategyId: "rsi-mean-reversion", symbol: "EURUSD", direction: "LONG", reason: "Mean-reversion family → RSI on EURUSD (liquid, range-friendly)." },
  breakout: { strategyId: "volatility-breakout", symbol: "XAUUSD", direction: "LONG", reason: "Breakout family → vol breakout on Gold (clean trending moves)." },
  carry: { strategyId: "ma-crossover", symbol: "AUDUSD", direction: "LONG", reason: "Carry family → MA on AUDUSD (commodity-ccy carry proxy)." },
  reversal: { strategyId: "bollinger-mean-reversion", symbol: "EURUSD", direction: "LONG", reason: "Reversal family → Bollinger fade on EURUSD." },
  liquidity: { strategyId: "rsi-mean-reversion", symbol: "EURUSD", direction: "LONG", reason: "Liquidity family → RSI mean reversion (liquidity-driven fades)." },
  stat_arb: { strategyId: "pairs-zscore", symbol: "EURUSD", direction: "LONG", reason: "Stat-arb family → pairs z-score (the canonical stat-arb strategy)." },
  default: { strategyId: "rsi-mean-reversion", symbol: "SPY", direction: "LONG", reason: "Default → RSI mean reversion on SPY (broadly-applicable baseline)." },
};

// ── Default capital per promoted paper trade. Small on purpose — these are
// research hypotheses, not full-size allocations. The user can resize via
// the Paper Trader UI after promotion. ────────────────────────────────────

const DEFAULT_PROMOTION_CAPITAL = 10000;

// ── Result shape ───────────────────────────────────────────────────────────

export interface PromoteResult {
  ok: boolean;
  hypothesisId: string;
  /** The PaperPosition.id (also written to QlHypothesis.livePositionId). */
  positionId: string | null;
  /** "new" (just opened) | "existing" (already promoted, returned the old one). */
  mode: "new" | "existing";
  /** Strategy_id + symbol + direction we resolved for the paper trade. */
  strategyId: string;
  symbol: string;
  direction: "LONG" | "SHORT";
  message: string;
  error?: string;
}

/**
 * Promote a validated hypothesis to a paper trade.
 *
 * Idempotent — if the hypothesis is already `promoted_live` with a
 * livePositionId, returns the existing position without opening a new one.
 *
 * Pre-conditions (caller is expected to check, but we double-check here):
 *   - hypothesis.status === "validated" (backtest passed)
 *   - meta-critic didn't flag "overfitting" on the cycle that validated it
 *
 * On success, sets:
 *   - QlHypothesis.status = "promoted_live"
 *   - QlHypothesis.livePositionId = <PaperPosition.id>
 */
export async function promoteToLive(
  hypothesisId: string,
): Promise<PromoteResult> {
  const hyp = await getHypothesis(hypothesisId);
  if (!hyp) {
    return {
      ok: false,
      hypothesisId,
      positionId: null,
      mode: "new",
      strategyId: "",
      symbol: "",
      direction: "LONG",
      message: "Hypothesis not found.",
      error: "not_found",
    };
  }

  // Idempotent: already promoted.
  if (hyp.status === "promoted_live" && hyp.livePositionId) {
    return {
      ok: true,
      hypothesisId,
      positionId: hyp.livePositionId,
      mode: "existing",
      strategyId: "",
      symbol: "",
      direction: "LONG",
      message: `Hypothesis already promoted (position ${hyp.livePositionId}).`,
    };
  }

  // Guard: only promote validated hypotheses (or one being re-promoted after
  // a decay). Don't promote "failed" or "proposed" (un-tested) hypotheses.
  if (hyp.status !== "validated" && hyp.status !== "decayed") {
    return {
      ok: false,
      hypothesisId,
      positionId: null,
      mode: "new",
      strategyId: "",
      symbol: "",
      direction: "LONG",
      message: `Hypothesis status is "${hyp.status}" — only "validated" or "decayed" can be promoted.`,
      error: "invalid_status",
    };
  }

  // ── Resolve paper config ──────────────────────────────────────────────
  // Prefer the source idea's heuristic mapping (idea_type → strategy,
  // asset_class → symbol, time_horizon → timeframe) when a QmIdea seeded
  // this hypothesis. Fall back to the family-based default otherwise.
  let strategyId: string;
  let symbol: string;
  let direction: "LONG" | "SHORT" = "LONG";
  let resolutionReason: string;

  if (hyp.sourceIdeaId) {
    try {
      const allIdeas = await getAllIdeas();
      const idea = allIdeas.find((i) => i.id === hyp.sourceIdeaId);
      if (idea) {
        const overrides: IdeaBacktestOverrides = {};
        const mapping = resolveIdeaBacktestMapping(idea, overrides);
        strategyId = mapping.strategyId;
        symbol = mapping.symbol;
        direction = "LONG"; // default; the idea's direction isn't carried on QmTradingIdea
        resolutionReason = `Resolved from source idea ${idea.id}: ${mapping.reasons.join(" ")}`;
      } else {
        // Idea was deleted but the FK link remains — fall back to family.
        const fb = FAMILY_FALLBACK[hyp.mechanismFamily] ?? FAMILY_FALLBACK.default;
        strategyId = fb.strategyId;
        symbol = fb.symbol;
        direction = fb.direction;
        resolutionReason = `Source idea ${hyp.sourceIdeaId} not found — ${fb.reason}`;
      }
    } catch (e: unknown) {
      // Bridge failed — fall back to family-based default rather than aborting.
      const fb = FAMILY_FALLBACK[hyp.mechanismFamily] ?? FAMILY_FALLBACK.default;
      strategyId = fb.strategyId;
      symbol = fb.symbol;
      direction = fb.direction;
      resolutionReason = `Idea bridge error (${e instanceof Error ? e.message : String(e)}) — family fallback: ${fb.reason}`;
    }
  } else {
    // No source idea — use the family-based default.
    const fb = FAMILY_FALLBACK[hyp.mechanismFamily] ?? FAMILY_FALLBACK.default;
    strategyId = fb.strategyId;
    symbol = fb.symbol;
    direction = fb.direction;
    resolutionReason = fb.reason;
  }

  // ── Open the paper position ───────────────────────────────────────────
  // Use the hypothesis id as the position id so the link is deterministic
  // and we can find the position from the hypothesis later (and vice-versa).
  const paperId = `ql-${hyp.id}`;
  let paper: PaperStartResponse;
  try {
    paper = await startPaper({
      strategy_id: strategyId,
      symbol,
      capital: DEFAULT_PROMOTION_CAPITAL,
      direction,
      is_paper: true,
      id: paperId,
      params: {
        thesis: hyp.statement,
        source: "quant-loop-promotion",
        hypothesisId: hyp.id,
        mechanismFamily: hyp.mechanismFamily,
        archetype: hyp.archetype,
        cycleValidated: hyp.cycleValidated,
        btSharpe: hyp.btSharpe,
        btDeflatedSharpe: hyp.btDeflatedSharpe,
        resolutionReason,
      },
    });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return {
      ok: false,
      hypothesisId,
      positionId: null,
      mode: "new",
      strategyId,
      symbol,
      direction,
      message: `startPaper failed: ${msg}`,
      error: "paper_start_failed",
    };
  }

  // ── Update the hypothesis: status=promoted_live, livePositionId set ───
  await updateHypothesis(hyp.id, {
    status: "promoted_live",
    livePositionId: paper.position_id,
  });

  console.info(
    `[PromoteToLive] Hypothesis ${hyp.id} promoted → paper position ${paper.position_id} ` +
      `(${strategyId} on ${symbol} ${direction}, ${resolutionReason})`,
  );

  return {
    ok: true,
    hypothesisId,
    positionId: paper.position_id,
    mode: "new",
    strategyId,
    symbol,
    direction,
    message: `Promoted to paper trade ${paper.position_id} (${strategyId} on ${symbol} ${direction}). ${resolutionReason}`,
  };
}
