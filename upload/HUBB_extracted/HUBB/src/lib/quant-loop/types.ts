// ─────────────────────────────────────────────────────────────────────────────
// quant-loop/types.ts — Shared types for the compounding AI trading loop.
//
// The "Quant Loop" workspace (workspace 6) is the self-improving loop's spine.
// It reads from Quant Macro (regime), QuantForge (strategies), EdgeLog (trades),
// and the existing QmHypothesisLesson memory; writes to new Ql* tables.
// ─────────────────────────────────────────────────────────────────────────────

// ── Mechanism family ────────────────────────────────────────────────────────
// Drives the Thompson sampler. Coarse on purpose — the LLM fills in archetype.
export type MechanismFamily =
  | "trend"
  | "momentum"
  | "mean_reversion"
  | "breakout"
  | "carry"
  | "reversal"
  | "liquidity"
  | "stat_arb"
  | "default";

export const MECHANISM_FAMILIES: MechanismFamily[] = [
  "trend",
  "momentum",
  "mean_reversion",
  "breakout",
  "carry",
  "reversal",
  "liquidity",
  "stat_arb",
];

// ── Regime labels (must match quant-macro/regime.ts) ────────────────────────
export type RegimeLabel = "RISK_ON" | "RISK_OFF" | "NEUTRAL" | "ANY";

export const REGIME_LABELS: RegimeLabel[] = ["RISK_ON", "RISK_OFF", "NEUTRAL"];

// ── Hypothesis status lifecycle ─────────────────────────────────────────────
export type HypothesisStatus =
  | "proposed"      // LLM just generated it
  | "testing"       // backtest in progress
  | "validated"     // backtest passed
  | "failed"        // backtest failed
  | "decayed"       // previously-working, now failing in this regime
  | "promoted_live"; // deployed to live execution

// ── Failure type ────────────────────────────────────────────────────────────
// Semantic failure taxonomy. Distinct from the existing FailureMode in
// hypothesis-graph.ts (which is for the structural per-backtest lesson).
// FailureType is the LLM-curated reason the HYPOTHESIS itself failed.
export type FailureType =
  | "weak_ic"                 // signal has no information coefficient
  | "unstable_oos"            // works in-sample, fails out-of-sample
  | "direction_inconsistency" // signal direction flips across sub-periods
  | "redundancy"              // too correlated with existing live strategies
  | "capacity_exceeded"       // alpha decays at the target AUM
  | "live_backtest_gap"       // looked good in backtest, bled live
  | "engine_error";           // uncaught throw during backtest

export const FAILURE_TYPE_LABELS: Record<FailureType, string> = {
  weak_ic: "Weak information coefficient",
  unstable_oos: "Unstable out-of-sample",
  direction_inconsistency: "Direction inconsistency",
  redundancy: "Redundant with live strategies",
  capacity_exceeded: "Capacity exceeded",
  live_backtest_gap: "Live-to-backtest gap",
  engine_error: "Engine error",
};

// ── Edge type ───────────────────────────────────────────────────────────────
export type EdgeType =
  | "DERIVATIVE_OF"
  | "CONTRADICTS"
  | "COMBINES"
  | "DECAYED_INTO"
  | "SIMILAR_TO"
  | "RESPONDS_TO_FAILURE";

// ── Cycle status ────────────────────────────────────────────────────────────
export type CycleStatus = "running" | "success" | "failed" | "partial";

// ── Meta-critic verdict ─────────────────────────────────────────────────────
export type MetaVerdict = "compounding" | "flat" | "overfitting" | "unknown";

// ── LLM-generated hypothesis (output of research-agent) ─────────────────────
export interface GeneratedHypothesis {
  statement: string;                  // natural-language hypothesis
  mechanismFamily: MechanismFamily;   // coarse family
  archetype: string;                  // fine archetype, e.g. "ema_crossover"
  codeSpec: {
    inputs: string[];                 // ["close", "volume", "vix"]
    transformations: string[];        // ["ema(close, 10)", "ema(close, 50)"]
    output: string;                   // "signal = 1 if ema_fast > ema_slow else -1"
  };
  regimeTags: RegimeLabel[];          // regimes this hypothesis is intended for
  respondsToFailureIds: string[];    // ancestor hypothesis_ids (lineage)
  rationale: string;                  // why this hypothesis, given past failures
}

// ── Cycle run input/output ──────────────────────────────────────────────────
export interface CycleInput {
  regimeLabel?: RegimeLabel;          // override; if absent, read from QmMacroSnapshot
  targetArchetype?: string;           // override; if absent, Thompson-sample the family
  epochHoldoutActive?: boolean;       // skip prior update this cycle (epoch holdout)
  dryRun?: boolean;                   // generate hypothesis only, no backtest
  /** Skip all LLM calls + use a hardcoded placeholder hypothesis instead of
   *  calling generateHypothesis(). Used by the auto-bootstrap path so the
   *  QuantLoop page has SOMETHING to show on first load without burning an
   *  LLM call (or failing silently when Gemini is rate-limited).
   *
   *  Stub cycles are marked with `metaNotes: "[STUB] ..."` so the UI can
   *  surface a "this is a placeholder - click Run Cycle for a real one"
   *  banner. */
  stub?: boolean;
}

export interface CycleOutput {
  cycleNumber: number;
  regimeLabel: RegimeLabel;
  hypothesisId: string | null;
  hypothesis: GeneratedHypothesis | null;
  // Backtest results (null on dry-run or engine error)
  btSharpe: number | null;
  btDeflatedSharpe: number | null;
  btVerdict: "passed" | "failed" | "error" | null;
  btFailureMode: FailureType | null;
  /** Total return from the backtest (used for cumulativeBtPnl running sum).
   *  Null when the backtest didn't run (dry-run or engine error). */
  btTotalReturn?: number | null;
  // Meta-critic
  metaVerdict: MetaVerdict;
  metaNotes: string;
  /** True when the AST gate was skipped because the Python backtest-svc
   *  on port 8002 was unreachable. The orchestrator soft-fails through
   *  to the backtest phase, but downstream consumers (the QuantLoop UI)
   *  should annotate the result as "unvalidated". */
  astGateSkipped?: boolean;
  /** Detailed results of the 4-stage lite validation gate
   *  (IS Sharpe, OOS Sharpe, t-stat, 3× cost-sensitivity). Computed in
   *  backtest-bridge.runFactorBacktest, surfaced through CycleOutput,
   *  persisted to QlCycleRun.validationStagesJson, and rendered in the
   *  QuantLoop UI when a cycle is expanded. */
  validationStages?: Array<{
    name: string;
    passed: boolean;
    value: number;
    threshold: number;
    dataSource: string;
    notes?: string;
  }>;
  /** Origin of the backtest data — "real" (live backtest-svc) or
   *  "simulation" (synthetic / fallback). Computed in backtest-bridge,
   *  surfaced on CycleOutput so the UI can warn the user when a result
   *  was produced without real market data. */
  dataSource?: "real" | "simulation";
  // Audit
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  status: CycleStatus;
  error?: string;
}

// ── Search prior ────────────────────────────────────────────────────────────
export interface SearchPrior {
  mechanismFamily: MechanismFamily;
  regimeLabel: RegimeLabel;
  alpha: number;
  beta: number;
  trials: number;
  successes: number;
  failures: number;
  // Sampled score (Beta(α, β) draw) — used for ranking this cycle
  sampledScore?: number;
}

// ── Trade audit ─────────────────────────────────────────────────────────────
export interface TradeAuditRow {
  tradeTicket: number;
  strategyId: string;
  instrument: string;
  signalTs: string;
  btEntry: number;
  btExit: number | null;
  btRMultiple: number | null;
  liveEntry: number;
  liveExit: number | null;
  liveRMultiple: number | null;
  spreadAtFill: number;
  commission: number;
  swap: number;
  slippageR: number | null;
  costDragPct: number | null;
  regimeTag: string | null;
  source: "mt5" | "alpaca_paper" | "alpaca_live";
}

// ── Meta-critic report ──────────────────────────────────────────────────────
export interface MetaCriticReport {
  cycleNumber: number;
  deflatedSharpe: number | null;
  trialsCounted: number | null;
  rollingLiveSharpe: number | null;
  rollingBtSharpe: number | null;
  compoundingLoopSharpe: number | null;
  verdict: MetaVerdict;
  notes: string | null;
  epochHoldoutActive: boolean;
  epochHoldoutCycles: number;
}
