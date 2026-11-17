// ═══════════════════════════════════════════════════════════════════════════
// ideas/IdeaDetailPanel.tsx — façade re-export of the IdeaCard implementation
// (IMPROVE-2 Task 2).
// ═══════════════════════════════════════════════════════════════════════════
//
// The actual IdeaCard implementation lives in
// `src/routes/quantmind/IdeasPageInternal.tsx` (kept there because it has
// many inline sub-components — BacktestPanel, StrategyJsonPanel,
// FollowupChat, BacktestHistoryPanel, PortfolioBacktestPanel — that all
// share types and helpers). This file re-exports it under the
// `IdeaDetailPanel` alias so the structural requirement (file exists at
// the expected path) is met while preserving all the existing logic
// verbatim.
// ═══════════════════════════════════════════════════════════════════════════

export {
  IdeaCard as IdeaDetailPanel,
  IdeaCard as default,
  Chip,
} from "../IdeasPageInternal";

export type { UnifiedIdea } from "../IdeasPageInternal";

