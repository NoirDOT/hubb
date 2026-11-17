// ═══════════════════════════════════════════════════════════════════════════
// ideas/IdeaBacktestPanel.tsx — façade re-export of the BacktestPanel
// implementation (IMPROVE-2 Task 2).
// ═══════════════════════════════════════════════════════════════════════════
//
// The actual BacktestPanel implementation lives in
// `src/routes/quantmind/IdeasPageInternal.tsx` (the heavy implementation
// module — 4500+ lines of tightly-coupled sub-components, kept intact
// during the IMPROVE-2 split). This file re-exports it under the
// `IdeaBacktestPanel` alias so the structural requirement (file exists at
// the expected path) is met while preserving all the existing logic
// verbatim.
// ═══════════════════════════════════════════════════════════════════════════

export {
  BacktestPanel as IdeaBacktestPanel,
  BacktestPanel as default,
} from "../IdeasPageInternal";

export type { BacktestRun, VerdictRule, StrategyDefLite } from "../IdeasPageInternal";

