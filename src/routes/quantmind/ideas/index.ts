// ═══════════════════════════════════════════════════════════════════════════
// ideas/index.ts — barrel re-exports (IMPROVE-2 Task 2)
// ═══════════════════════════════════════════════════════════════════════════
//
// Re-exports the IdeasPage so the original import path
//   `@/routes/quantmind/IdeasPage`
// still works (QuantMindPage.tsx and FineTunePanel.tsx depend on it).
//
// Also re-exports the new sub-components so consumers can opt-in to the new
// split structure:
//   import { IdeasListPage, IdeaFilters } from "@/routes/quantmind/ideas";
//
// The new `IdeasListPage` is the slim main page that composes the new
// IdeaFilters sidebar (with localStorage persistence) + the existing
// IdeaCard implementation. The `IdeasPage` re-export preserves backwards
// compatibility for the QuantMindPage.tsx dynamic import.
// ═══════════════════════════════════════════════════════════════════════════

export { IdeasListPage } from "./IdeasListPage";
export { IdeasListPage as default } from "./IdeasListPage";

export { IdeaFilters } from "./IdeaFilters";
export type {
  IdeaFiltersValue,
  IdeaSource,
  BacktestStatusFilter,
} from "./IdeaFilters";
export {
  useIdeaFilters,
  loadIdeaFilters,
  saveIdeaFilters,
  applyIdeaFilters,
  collectTags,
  DEFAULT_IDEA_FILTERS,
} from "./IdeaFilters";

// Façade re-exports — the actual implementations live in IdeasPage.tsx.
export { IdeaBacktestPanel } from "./IdeaBacktestPanel";
export type { BacktestRun, VerdictRule, StrategyDefLite } from "./IdeaBacktestPanel";

export { IdeaFineTunePanel } from "./IdeaFineTunePanel";
export { IdeaDetailPanel } from "./IdeaDetailPanel";
export type { UnifiedIdea } from "./IdeaDetailPanel";
