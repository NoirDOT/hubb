/**
 * Agent-Paper Bridge
 * Connects agent trade decisions to the existing in-memory paper trading system.
 * Uses the EXACT function names from src/lib/paper/index.ts.
 * Does NOT create database records — paper trading is in-memory only.
 */

import { startPaper, stopPaper, listPositions, killSwitch, getKillSwitch, resetPaper } from '@/lib/paper';

export type AgentTradeAction = 'open' | 'close' | 'kill' | 'list';

export interface AgentTradeDecision {
  strategyId: string;
  symbol?: string;
  action: AgentTradeAction;
  reason?: string;
  positionId?: string;
  capital?: number;
  params?: Record<string, unknown>;
}

export async function executeAgentTrade(decision: AgentTradeDecision) {
  switch (decision.action) {
    case 'open':
      return startPaper({
        strategy_id: decision.strategyId,
        symbol: decision.symbol ?? 'SPY',
        capital: decision.capital,
        params: decision.params,
      });

    case 'close':
      if (!decision.positionId) {
        throw new Error('positionId is required for close action');
      }
      return stopPaper(decision.positionId);

    case 'kill':
      return killSwitch(true);

    case 'list':
      return listPositions();

    default:
      throw new Error(`Unknown action: ${decision.action}`);
  }
}

export async function getPaperStatus() {
  const { positions } = await listPositions();
  // Use the read-only getKillSwitch() — NOT killSwitch() with no args.
  // killSwitch() defaults to activate=true, so calling it without an argument
  // ACTIVATES the kill switch and immediately marks every running position
  // as 'killed'. That's the opposite of "get status" — silently wipes all
  // paper trades on every status read.
  const ks = await getKillSwitch();
  return { positions, killSwitchActive: ks.kill_switch_active };
}
