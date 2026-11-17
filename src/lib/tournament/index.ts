// ============================================================
// QuantForge — Champion/Challenger Tournament System
// Port of python-engine/app/engine/tournament.py
//
// Score = w_pnl * norm(pnl) + w_wr * norm(win_rate)
//       + w_dd * (1 - norm(dd)) + w_trades * norm(trades)
//       + w_pf * norm(profit_factor)
// Normalized to 0-100 scale.
//
// v2: accepts start_date, end_date, initial_capital from the
//     frontend so backtests respect the user's dashboard settings.
// ============================================================

import { runBacktest } from '@/lib/backtest/engine';
import { getStrategyById } from '@/lib/strategies/registry';
import type { BacktestConfig, BacktestMetrics } from '@/lib/backtest/types';

// ── Types ────────────────────────────────────────────────────

export interface TournamentEntry {
  strategy_id: string;
  strategy_name?: string;
  symbol: string;
  params?: Record<string, number>;
}

export interface ScoringWeights {
  pnl?: number;
  win_rate?: number;
  max_dd?: number;
  trades?: number;
  profit_factor?: number;
}

export interface TournamentConfig {
  name?: string;
  entries: TournamentEntry[];
  rounds?: number;
  elimination_pct?: number;
  scoring_weights?: ScoringWeights;
  data_source?: 'synthetic' | 'alpaca' | 'yfinance' | 'csv';
  /** ISO date string for backtest start (default: 2023-01-01) */
  start_date?: string;
  /** ISO date string for backtest end (default: 2024-12-31) */
  end_date?: string;
  /** Starting capital for each backtest (default: 100000) */
  initial_capital?: number;
}

export interface TournamentRoundResultEntry {
  strategy_id: string;
  strategy_name: string;
  symbol?: string;
  score: number;
  sharpe?: number;
  return_pct?: number;
  total_return?: number;
  max_dd_pct?: number;
  max_dd?: number;
  win_rate?: number;
  trades?: number;
  profit_factor?: number;
  error?: string;
}

export interface TournamentRoundResult {
  round_number: number;
  results: TournamentRoundResultEntry[];
  eliminated: string[];
  advanced: string[];
}

export interface TournamentRankingEntry {
  rank: number;
  strategy_id: string;
  strategy_name: string;
  final_score: number;
}

export interface TournamentResult {
  name: string;
  rounds: TournamentRoundResult[];
  champion: TournamentRankingEntry | null;
  final_rankings: TournamentRankingEntry[];
}

// ── Default weights ──────────────────────────────────────────

const DEFAULT_WEIGHTS: Required<ScoringWeights> = {
  pnl: 0.25,
  win_rate: 0.20,
  max_dd: 0.25,
  trades: 0.10,
  profit_factor: 0.20,
};

// ── Score Computation ────────────────────────────────────────

/**
 * Compute composite tournament score (0-100).
 *
 * Mirrors `compute_tournament_score` from Python.
 * Accepts either camelCase (TS BacktestMetrics) or snake_case
 * (Python-style metric dict) field names for portability.
 */
export function computeTournamentScore(
  metrics: Partial<BacktestMetrics> & Record<string, any>,
  weights: ScoringWeights = {},
): number {
  const w = { ...DEFAULT_WEIGHTS, ...weights };

  // TS metrics use fractions; Python used percentage points (e.g. 5.0 = 5%).
  // Normalize both shapes to fractions before scoring.
  const rawReturn = (metrics.totalReturn ?? metrics.total_return_pct ?? 0) as number;
  const totalReturn = Math.abs(rawReturn) <= 1 ? rawReturn : rawReturn / 100; // → fraction
  const totalReturnPct = totalReturn * 100;

  const rawWinRate = (metrics.winRate ?? metrics.win_rate ?? 0) as number;
  const winRate = Math.abs(rawWinRate) <= 1 ? rawWinRate * 100 : rawWinRate; // → percentage points

  const rawDD = (metrics.maxDrawdown ?? metrics.max_drawdown_pct ?? 0) as number;
  const maxDD = Math.abs(rawDD) <= 1 ? rawDD * 100 : rawDD; // → percentage points

  const trades = (metrics.totalTrades ?? metrics.total_trades ?? 0) as number;
  const pf = (metrics.profitFactor ?? metrics.profit_factor ?? 0) as number;

  const pnlNorm = Math.min(1, Math.max(0, totalReturnPct / 50)); // 50% = max
  const wrNorm = winRate / 100;
  const ddNorm = Math.min(1, maxDD / 30); // 30% = worst
  const tradesNorm = Math.min(1, trades / 100);
  const pfNorm = Math.min(1, pf / 3); // 3 = excellent

  const score =
    w.pnl * pnlNorm +
    w.win_rate * wrNorm +
    w.max_dd * (1 - ddNorm) +
    w.trades * tradesNorm +
    w.profit_factor * pfNorm;

  return Math.round(score * 10000) / 100; // ×100 to 0-100 scale, 2dp
}

// ── Run Tournament ────────────────────────────────────────────

/**
 * Run a Champion/Challenger tournament.
 *
 * Each round:
 *   1. All remaining entries run a backtest
 *   2. Scores computed via scoring formula
 *   3. Bottom elimination_pct are eliminated
 *   4. Survivors advance to next round
 *   5. Last entry standing = Champion
 *
 * v2: Uses start_date, end_date, initial_capital from config
 *     instead of hardcoding them.
 */
export async function computeTournament(
  config: TournamentConfig,
): Promise<TournamentResult> {
  const name = config.name || `Tournament ${new Date().toISOString().slice(0, 10)}`;
  const rounds = Math.max(1, config.rounds ?? 3);
  const eliminationPct = Math.min(0.8, Math.max(0.1, config.elimination_pct ?? 0.5));
  const weights = config.scoring_weights || {};
  const dataSource = config.data_source || 'yfinance';
  const startDate = config.start_date || '2023-01-01';
  const endDate = config.end_date || '2024-12-31';
  const initialCapital = config.initial_capital || 100000;

  let activeEntries: TournamentEntry[] = [...config.entries];
  const roundResults: TournamentRoundResult[] = [];

  for (let roundNum = 1; roundNum <= rounds && activeEntries.length > 1; roundNum++) {
    const results: TournamentRoundResultEntry[] = [];

    for (const entry of activeEntries) {
      const entryName = entry.strategy_name || entry.strategy_id;
      try {
        const strategy = getStrategyById(entry.strategy_id);
        if (!strategy) {
          results.push({
            strategy_id: entry.strategy_id,
            strategy_name: entryName,
            symbol: entry.symbol,
            score: 0,
            error: `Unknown strategy: ${entry.strategy_id}`,
          });
          continue;
        }

        const btConfig: BacktestConfig = {
          strategyId: entry.strategy_id,
          symbol: entry.symbol || 'SPY',
          startDate,
          endDate,
          initialCapital,
          commissionPerTrade: 1.0,
          slippagePct: 0.001,
          positionSizePct: 95,
          strategyParams: { ...strategy.defaultParams, ...(entry.params || {}) },
          dataSource,
        };
        const btResult = runBacktest(btConfig);
        const m: BacktestMetrics = btResult.metrics;
        const score = computeTournamentScore(m, weights);

        results.push({
          strategy_id: entry.strategy_id,
          strategy_name: entryName,
          symbol: entry.symbol,
          score,
          sharpe: m.sharpeRatio,
          return_pct: Math.round(m.totalReturn * 10000) / 100,
          total_return: m.totalReturn,
          max_dd_pct: Math.round(m.maxDrawdown * 10000) / 100,
          max_dd: m.maxDrawdown,
          win_rate: Math.round(m.winRate * 100),
          trades: m.totalTrades,
          profit_factor: m.profitFactor,
        });
      } catch (e: unknown) {
        results.push({
          strategy_id: entry.strategy_id,
          strategy_name: entryName,
          symbol: entry.symbol,
          score: 0,
          error: (e instanceof Error ? e.message : String(e)),
        });
      }
    }

    // Sort by score descending
    results.sort((a, b) => b.score - a.score);

    // Eliminate bottom pct
    let nEliminate = Math.max(1, Math.floor(results.length * eliminationPct));
    // Don't eliminate all entries in final round
    if (roundNum === rounds || results.length <= 2) {
      nEliminate = Math.min(nEliminate, results.length - 1);
    }

    const eliminated = results.slice(-nEliminate).map((r) => r.strategy_id);
    const advanced = results.slice(0, results.length - nEliminate).map((r) => r.strategy_id);

    roundResults.push({
      round_number: roundNum,
      results,
      eliminated,
      advanced,
    });

    // Filter active entries for next round (keep insertion order)
    activeEntries = activeEntries.filter((e) => advanced.includes(e.strategy_id));
  }

  // Final rankings from last round
  const finalRankings: TournamentRankingEntry[] = [];
  if (roundResults.length > 0) {
    const lastRound = roundResults[roundResults.length - 1];
    for (let i = 0; i < lastRound.results.length; i++) {
      const r = lastRound.results[i];
      finalRankings.push({
        rank: i + 1,
        strategy_id: r.strategy_id,
        strategy_name: r.strategy_name,
        final_score: r.score,
      });
    }
  }

  const champion = finalRankings[0] || null;

  return {
    name,
    rounds: roundResults,
    champion,
    final_rankings: finalRankings,
  };
}

// ── In-memory tournament store (for /tournament/{id} GET lookups) ───

interface StoredTournament extends TournamentResult {
  id: string;
  created_at: string;
}

const tournaments = new Map<string, StoredTournament>();
let tournamentCounter = 0;

/** Persist a tournament result so it can be retrieved by id later. */
export function saveTournament(result: TournamentResult): string {
  tournamentCounter += 1;
  const id = `t-${Date.now()}-${tournamentCounter}`;
  tournaments.set(id, {
    ...result,
    id,
    created_at: new Date().toISOString(),
  });
  return id;
}

/** Retrieve a previously-run tournament by id. */
export function getTournament(id: string): StoredTournament | null {
  return tournaments.get(id) || null;
}

/** List all stored tournaments (newest first). */
export function listTournaments(): StoredTournament[] {
  return Array.from(tournaments.values()).sort((a, b) =>
    b.created_at.localeCompare(a.created_at),
  );
}
