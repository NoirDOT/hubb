// ============================================================
// QuantForge – Alert System
// Check alert conditions and generate alert events
// ============================================================

import type { AlertConfig, AlertEvent, BacktestMetrics } from '@/lib/backtest/types';

// ── Default Alert Configs ────────────────────────────────────

export function createDefaultAlertConfigs(): AlertConfig[] {
  return [
    {
      id: 'drawdown-warning',
      type: 'drawdown',
      severity: 'warning',
      threshold: 0.05, // 5% drawdown
      channel: 'toast',
      webhookUrl: '',
      isActive: true,
    },
    {
      id: 'drawdown-critical',
      type: 'drawdown',
      severity: 'critical',
      threshold: 0.10, // 10% drawdown
      channel: 'toast',
      webhookUrl: '',
      isActive: true,
    },
    {
      id: 'sharpe-low',
      type: 'sharpe',
      severity: 'warning',
      threshold: 0.5,
      channel: 'toast',
      webhookUrl: '',
      isActive: true,
    },
    {
      id: 'winrate-low',
      type: 'winrate',
      severity: 'info',
      threshold: 0.4, // 40% win rate
      channel: 'toast',
      webhookUrl: '',
      isActive: true,
    },
    {
      id: 'high-volatility',
      type: 'volatility',
      severity: 'warning',
      threshold: 0.30, // 30% annualized vol
      channel: 'toast',
      webhookUrl: '',
      isActive: true,
    },
    {
      id: 'low-trade-count',
      type: 'trades',
      severity: 'info',
      threshold: 10,
      channel: 'toast',
      webhookUrl: '',
      isActive: true,
    },
  ];
}

// ── Alert Condition Checker ──────────────────────────────────

let alertEventCounter = 0;

function nextAlertEventId(): string {
  alertEventCounter++;
  return `EVT-${String(alertEventCounter).padStart(5, '0')}`;
}

/**
 * Check all alert configs against current metrics and drawdown.
 * Returns an array of AlertEvents for any triggered conditions.
 */
export function checkAlertConditions(
  alertConfigs: AlertConfig[],
  metrics: BacktestMetrics,
  drawdownPct: number,
): AlertEvent[] {
  const events: AlertEvent[] = [];
  const now = new Date().toISOString();

  for (const config of alertConfigs) {
    if (!config.isActive) continue;

    let triggered = false;
    let message = '';

    switch (config.type) {
      case 'drawdown':
        if (drawdownPct >= config.threshold) {
          triggered = true;
          message = `Drawdown ${(drawdownPct * 100).toFixed(1)}% exceeds threshold ${(config.threshold * 100).toFixed(1)}%`;
        }
        break;

      case 'sharpe':
        if (metrics.sharpeRatio < config.threshold) {
          triggered = true;
          message = `Sharpe ratio ${metrics.sharpeRatio.toFixed(2)} is below threshold ${config.threshold}`;
        }
        break;

      case 'winrate':
        if (metrics.winRate < config.threshold) {
          triggered = true;
          message = `Win rate ${(metrics.winRate * 100).toFixed(1)}% is below threshold ${(config.threshold * 100).toFixed(1)}%`;
        }
        break;

      case 'volatility':
        if (metrics.annualizedVolatility > config.threshold) {
          triggered = true;
          message = `Annualized volatility ${(metrics.annualizedVolatility * 100).toFixed(1)}% exceeds threshold ${(config.threshold * 100).toFixed(1)}%`;
        }
        break;

      case 'trades':
        if (metrics.totalTrades < config.threshold) {
          triggered = true;
          message = `Trade count ${metrics.totalTrades} is below threshold ${config.threshold}`;
        }
        break;

      case 'maxdrawdown':
        if (metrics.maxDrawdown > config.threshold) {
          triggered = true;
          message = `Max drawdown ${(metrics.maxDrawdown * 100).toFixed(1)}% exceeds threshold ${(config.threshold * 100).toFixed(1)}%`;
        }
        break;
    }

    if (triggered) {
      events.push({
        id: nextAlertEventId(),
        configId: config.id,
        message,
        severity: config.severity,
        triggeredAt: now,
        isRead: false,
      });
    }
  }

  return events;
}
