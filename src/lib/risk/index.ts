// ============================================================
// QuantForge – Risk Engine
// Pre-trade risk checks, drawdown circuit breaker,
// daily loss limits, and kill switch enforcement
// ============================================================

import type { RiskRule, RiskCheckResult, Position } from '@/lib/backtest/types';

// ── Default Risk Rules Factory ───────────────────────────────

export function createDefaultRiskRules(): RiskRule[] {
  return [
    {
      id: 'position-size',
      name: 'Max Position Size',
      maxPositionPct: 25,      // max 25% of portfolio in single position
      maxLeverage: 1,
      dailyLossLimit: 0.05,    // 5% daily loss limit
      maxDrawdownPct: 0.10,    // 10% max drawdown
      maxOpenPositions: 5,
      maxCorrelation: 0.7,
      isActive: true,
    },
    {
      id: 'drawdown-limit',
      name: 'Drawdown Circuit Breaker',
      maxPositionPct: 100,
      maxLeverage: 1,
      dailyLossLimit: 0.03,    // 3% daily loss
      maxDrawdownPct: 0.06,    // 6% max drawdown
      maxOpenPositions: 10,
      maxCorrelation: 1.0,
      isActive: true,
    },
    {
      id: 'prop-firm',
      name: 'Prop Firm Rules (FTMO-like)',
      maxPositionPct: 20,
      maxLeverage: 1,
      dailyLossLimit: 0.05,    // 5% daily loss
      maxDrawdownPct: 0.10,    // 10% max drawdown
      maxOpenPositions: 3,
      maxCorrelation: 0.8,
      isActive: true,
    },
  ];
}

// ── Pre-Trade Risk Check ─────────────────────────────────────

export function checkPreTradeRisk(params: {
  direction: 'long' | 'short';
  quantity: number;
  price: number;
  portfolio: number;
  existingPositions: Position[];
  rules: RiskRule[];
}): RiskCheckResult {
  const { direction, quantity, price, portfolio, existingPositions, rules } = params;
  const violations: string[] = [];
  let killSwitch = false;

  const tradeValue = quantity * price;
  const positionPct = portfolio > 0 ? (tradeValue / portfolio) * 100 : 0;

  const activeRules = rules.filter((r) => r.isActive);

  for (const rule of activeRules) {
    // Max position size
    if (positionPct > rule.maxPositionPct) {
      violations.push(
        `[${rule.name}] Position size ${positionPct.toFixed(1)}% exceeds max ${rule.maxPositionPct}%`
      );
    }

    // Max open positions
    if (existingPositions.length >= rule.maxOpenPositions) {
      violations.push(
        `[${rule.name}] Open positions ${existingPositions.length} >= max ${rule.maxOpenPositions}`
      );
    }

    // Max drawdown trigger kill switch
    if (rule.maxDrawdownPct <= 0.05) {
      killSwitch = true; // Very tight drawdown rules trigger kill switch consideration
    }
  }

  return {
    passed: violations.length === 0,
    violations,
    killSwitch: killSwitch && violations.length > 0,
  };
}

// ── Drawdown Circuit Breaker ─────────────────────────────────

export function evaluateDrawdownCircuitBreaker(
  currentEquity: number,
  peakEquity: number,
  rules: RiskRule[],
): RiskCheckResult {
  const violations: string[] = [];
  let killSwitch = false;

  if (peakEquity <= 0) {
    return { passed: true, violations: [], killSwitch: false };
  }

  const currentDrawdownPct = (peakEquity - currentEquity) / peakEquity;

  const activeRules = rules.filter((r) => r.isActive);

  for (const rule of activeRules) {
    if (currentDrawdownPct >= rule.maxDrawdownPct) {
      violations.push(
        `[${rule.name}] Current drawdown ${(currentDrawdownPct * 100).toFixed(1)}% exceeds max ${(rule.maxDrawdownPct * 100).toFixed(1)}%`
      );

      // Kill switch if drawdown exceeds 1.5x the limit
      if (currentDrawdownPct >= rule.maxDrawdownPct * 1.5) {
        killSwitch = true;
      }
    }
  }

  return {
    passed: violations.length === 0,
    violations,
    killSwitch,
  };
}

// ── Daily Loss Evaluator ─────────────────────────────────────

export function evaluateDailyLoss(
  todayPnl: number,
  startOfDayEquity: number,
  rules: RiskRule[],
): RiskCheckResult {
  const violations: string[] = [];
  let killSwitch = false;

  if (startOfDayEquity <= 0) {
    return { passed: true, violations: [], killSwitch: false };
  }

  const dailyLossPct = Math.abs(todayPnl) / startOfDayEquity;
  const isLoss = todayPnl < 0;

  const activeRules = rules.filter((r) => r.isActive);

  for (const rule of activeRules) {
    if (isLoss && dailyLossPct >= rule.dailyLossLimit) {
      violations.push(
        `[${rule.name}] Daily loss ${(dailyLossPct * 100).toFixed(1)}% exceeds limit ${(rule.dailyLossLimit * 100).toFixed(1)}%`
      );

      // Kill switch if daily loss exceeds 1.5x the limit
      if (dailyLossPct >= rule.dailyLossLimit * 1.5) {
        killSwitch = true;
      }
    }
  }

  return {
    passed: violations.length === 0,
    violations,
    killSwitch,
  };
}
