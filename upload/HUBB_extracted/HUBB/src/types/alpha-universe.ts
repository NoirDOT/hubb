// ─────────────────────────────────────────────────────────────────────────────
// types/alpha-universe.ts — Shared type contract for the Alpha Universe.
//
// Imported by both QuantMind (research/browse) and QuantLoop (automated search).
// Single source of truth for "what data dimensions exist."
// ─────────────────────────────────────────────────────────────────────────────

export type DimensionStatus = 'connected' | 'partial' | 'planned' | 'coming-soon';
export type DimensionCategory =
  | 'Market Data'
  | 'Technical'
  | 'Macro & Fundamental'
  | 'Alternative'
  | 'Sentiment'
  | 'Derivatives'
  | 'Experimental';

export type ModuleOwner = 'quantforge' | 'quantmacro' | 'quantmind' | 'quantloop';

export interface AlphaDimension {
  id: string;
  name: string;
  description: string;
  category: DimensionCategory;
  status: DimensionStatus;
  module: ModuleOwner;
  featureKeys: string[];
  signalCount: number;
  hypothesesTested: number;
  edgeFound: number;
  avgSharpe: number | null;
  hitRate: number | null;
  lastTested: string | null;
  priority: number;
  coverageNote?: string;
}

export interface DimensionStats {
  total: number;
  connected: number;
  partial: number;
  planned: number;
  comingSoon: number;
  totalSignals: number;
  totalHypotheses: number;
}

export interface CategoryCoverage {
  category: DimensionCategory;
  total: number;
  connected: number;
  percentage: number;
  dimensions: AlphaDimension[];
}

export const MODULE_LABELS: Record<ModuleOwner, string> = {
  quantforge: 'QuantForge',
  quantmacro: 'QuantMacro',
  quantmind: 'QuantMind',
  quantloop: 'QuantLoop',
};

export const STATUS_CONFIG: Record<DimensionStatus, { label: string; color: string; dotColor: string }> = {
  connected:     { label: 'Connected',   color: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400', dotColor: 'bg-emerald-500' },
  partial:       { label: 'Partial',     color: 'bg-amber-500/15 text-amber-700 dark:text-amber-400',   dotColor: 'bg-amber-500' },
  planned:       { label: 'Planned',     color: 'bg-blue-500/15 text-blue-700 dark:text-blue-400',     dotColor: 'bg-blue-500' },
  'coming-soon': { label: 'Coming Soon', color: 'bg-zinc-500/15 text-zinc-600 dark:text-zinc-400',   dotColor: 'bg-zinc-400' },
};
