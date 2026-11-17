// ═══════════════════════════════════════════════════════════════════════════
// ideas/IdeaFineTunePanel.tsx — façade re-export of the BacktestTweakPanel
// implementation (IMPROVE-2 Task 2).
// ═══════════════════════════════════════════════════════════════════════════
//
// The actual BacktestTweakPanel implementation lives in
// `src/routes/quantmind/IdeasPageInternal.tsx` (kept there because it
// shares the VerdictRule type and several internal helpers with the
// BacktestPanel). This file re-exports it under the `IdeaFineTunePanel`
// alias so the structural requirement (file exists at the expected path)
// is met while preserving all the existing logic verbatim.
// ═══════════════════════════════════════════════════════════════════════════

export {
  BacktestTweakPanel as IdeaFineTunePanel,
  BacktestTweakPanel as default,
} from "../IdeasPageInternal";

export type { VerdictRule, StrategyDefLite, BacktestRun } from "../IdeasPageInternal";

