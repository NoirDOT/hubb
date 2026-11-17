import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'

export async function POST() {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  try {
    // Check if agents already exist
    const existing = await db.agentNode.count()
    if (existing > 0) {
      return NextResponse.json({
        seeded: false,
        message: `Agents already exist (${existing} found). Delete existing agents first if you want to re-seed.`,
      })
    }

    // ── Register the 6 Quant Hub agents ────────────────────────────────

    const hub = await db.agentNode.create({
      data: {
        workspaceId: 'hub',
        name: 'Hub',
        role: 'coordinator',
        status: 'active',
        config: JSON.stringify({ description: 'CEO — coordination & oversight' }),
      },
    })

    const quantforge = await db.agentNode.create({
      data: {
        workspaceId: 'quantforge',
        name: 'QuantForge',
        role: 'worker',
        parentId: hub.id,
        status: 'idle',
        config: JSON.stringify({ description: 'Strategy QA' }),
      },
    })

    const quantmind = await db.agentNode.create({
      data: {
        workspaceId: 'quantmind',
        name: 'QuantMind',
        role: 'worker',
        parentId: hub.id,
        status: 'idle',
        config: JSON.stringify({ description: 'Research & Mining' }),
      },
    })

    const quantmacro = await db.agentNode.create({
      data: {
        workspaceId: 'quantmacro',
        name: 'QuantMacro',
        role: 'worker',
        parentId: hub.id,
        status: 'idle',
        config: JSON.stringify({ description: 'Macro Data' }),
      },
    })

    const edgelog = await db.agentNode.create({
      data: {
        workspaceId: 'edgelog',
        name: 'EdgeLog',
        role: 'worker',
        parentId: hub.id,
        status: 'idle',
        config: JSON.stringify({ description: 'Journaling' }),
      },
    })

    const quantloop = await db.agentNode.create({
      data: {
        workspaceId: 'quantloop',
        name: 'QuantLoop',
        role: 'executor',
        parentId: hub.id,
        status: 'idle',
        config: JSON.stringify({ description: 'Trading — requires human approval for large positions' }),
      },
    })

    // ── Budgets ───────────────────────────────────────────────────

    // Hub — no budgets (oversight only)

    // QuantForge
    await db.agentBudget.createMany({
      data: [
        { agentId: quantforge.id, resourceKey: 'max_backtests_per_day', limitValue: 100, unit: 'backtests', period: 'daily' },
        { agentId: quantforge.id, resourceKey: 'compute_credits', limitValue: 500, unit: 'credits', period: 'daily' },
      ],
    })

    // QuantMind
    await db.agentBudget.createMany({
      data: [
        { agentId: quantmind.id, resourceKey: 'crawl_requests_per_day', limitValue: 200, unit: 'requests', period: 'daily' },
        { agentId: quantmind.id, resourceKey: 'api_calls_per_hour', limitValue: 60, unit: 'requests', period: 'daily' },
      ],
    })

    // QuantMacro
    await db.agentBudget.createMany({
      data: [
        { agentId: quantmacro.id, resourceKey: 'data_refresh_interval', limitValue: 240, unit: 'minutes', period: 'daily' },
        { agentId: quantmacro.id, resourceKey: 'storage_quota', limitValue: 100, unit: 'MB', period: 'monthly' },
      ],
    })

    // EdgeLog
    await db.agentBudget.createMany({
      data: [
        { agentId: edgelog.id, resourceKey: 'journal_entries_per_day', limitValue: 50, unit: 'entries', period: 'daily' },
      ],
    })

    // QuantLoop — strict trading limits
    await db.agentBudget.createMany({
      data: [
        { agentId: quantloop.id, resourceKey: 'max_position_size', limitValue: 10000, unit: 'USD', period: 'per_trade' },
        { agentId: quantloop.id, resourceKey: 'max_drawdown_pct', limitValue: 2, unit: '%', period: 'daily' },
        { agentId: quantloop.id, resourceKey: 'daily_loss_limit', limitValue: 500, unit: 'USD', period: 'daily' },
      ],
    })

    // ── Governance Rules ──────────────────────────────────────────

    // Hub — read-only, no trade execution
    await db.agentGovernance.createMany({
      data: [
        {
          agentId: hub.id,
          ruleName: 'no_trade_execution',
          ruleType: 'deny',
          condition: JSON.stringify({ actions: ['execute_trade', 'place_order', 'modify_position'] }),
        },
        {
          agentId: hub.id,
          ruleName: 'read_only_oversight',
          ruleType: 'allow',
          condition: JSON.stringify({ actions: ['view_dashboard', 'check_health', 'view_reports'] }),
        },
      ],
    })

    // QuantForge — no live execution
    await db.agentGovernance.createMany({
      data: [
        {
          agentId: quantforge.id,
          ruleName: 'no_live_execution',
          ruleType: 'deny',
          condition: JSON.stringify({ actions: ['execute_trade', 'place_order'] }),
        },
      ],
    })

    // QuantMind — no trade execution, web access only
    await db.agentGovernance.createMany({
      data: [
        {
          agentId: quantmind.id,
          ruleName: 'no_trade_execution',
          ruleType: 'deny',
          condition: JSON.stringify({ actions: ['execute_trade', 'place_order', 'modify_position'] }),
        },
        {
          agentId: quantmind.id,
          ruleName: 'web_access_only',
          ruleType: 'deny',
          condition: JSON.stringify({ actions: ['file_write', 'system_exec'] }),
        },
      ],
    })

    // QuantMacro — read-only data
    await db.agentGovernance.createMany({
      data: [
        {
          agentId: quantmacro.id,
          ruleName: 'read_only_data',
          ruleType: 'deny',
          condition: JSON.stringify({ actions: ['write_data', 'modify_data', 'delete_data'] }),
        },
      ],
    })

    // EdgeLog — read-only market data, no execution
    await db.agentGovernance.createMany({
      data: [
        {
          agentId: edgelog.id,
          ruleName: 'read_only_market_data',
          ruleType: 'deny',
          condition: JSON.stringify({ actions: ['stream_live_prices', 'subscribe_orderbook'] }),
        },
        {
          agentId: edgelog.id,
          ruleName: 'no_execution',
          ruleType: 'deny',
          condition: JSON.stringify({ actions: ['execute_trade', 'place_order', 'modify_position'] }),
        },
      ],
    })

    // QuantLoop — strict trading governance
    await db.agentGovernance.createMany({
      data: [
        {
          agentId: quantloop.id,
          ruleName: 'human_approval_above_10000',
          ruleType: 'approval_required',
          condition: JSON.stringify({ thresholdKey: 'positionSize', thresholdValue: 10000 }),
        },
        {
          agentId: quantloop.id,
          ruleName: 'max_correlation_0.7',
          ruleType: 'conditional',
          condition: JSON.stringify({ maxValues: { correlation: 0.7 } }),
        },
        {
          agentId: quantloop.id,
          ruleName: 'no_naked_short',
          ruleType: 'deny',
          condition: JSON.stringify({ actions: ['naked_short', 'uncovered_sell'] }),
        },
      ],
    })

    // ── Goals ─────────────────────────────────────────────────────

    // Hub
    await db.agentGoal.create({
      data: {
        agentId: hub.id,
        title: 'Platform uptime > 99.5%',
        metric: 'platform_uptime',
        targetValue: 99.5,
        priority: 'critical',
      },
    })

    // QuantForge
    await db.agentGoal.create({
      data: {
        agentId: quantforge.id,
        title: 'Average backtest Sharpe > 1.0',
        metric: 'avg_backtest_sharpe',
        targetValue: 1.0,
        priority: 'high',
      },
    })

    // QuantMind
    await db.agentGoal.createMany({
      data: [
        {
          agentId: quantmind.id,
          title: 'Generate >= 3 hypotheses per day',
          metric: 'hypotheses_per_day',
          targetValue: 3,
          priority: 'high',
        },
        {
          agentId: quantmind.id,
          title: 'Crawl success rate > 80%',
          metric: 'crawl_success_rate',
          targetValue: 0.8,
          priority: 'medium',
        },
      ],
    })

    // QuantMacro
    await db.agentGoal.create({
      data: {
        agentId: quantmacro.id,
        title: 'Data freshness < 4 hours',
        metric: 'data_freshness_hours',
        targetValue: 4,
        priority: 'high',
      },
    })

    // EdgeLog
    await db.agentGoal.create({
      data: {
        agentId: edgelog.id,
        title: 'Daily journal completion = 100%',
        metric: 'daily_journal_completion',
        targetValue: 100,
        priority: 'medium',
      },
    })

    // QuantLoop
    await db.agentGoal.createMany({
      data: [
        {
          agentId: quantloop.id,
          title: 'Compounding Sharpe > 1.5',
          metric: 'compounding_sharpe',
          targetValue: 1.5,
          priority: 'critical',
        },
        {
          agentId: quantloop.id,
          title: 'Validated hypotheses >= 10',
          metric: 'validated_hypotheses',
          targetValue: 10,
          priority: 'high',
        },
      ],
    })

    // ── Initial Heartbeats ────────────────────────────────────────

    const now = new Date()
    await db.agentHeartbeat.createMany({
      data: [
        { agentId: hub.id, status: 'healthy', latencyMs: 12, message: 'Coordinator active', checkedAt: now },
        { agentId: quantforge.id, status: 'healthy', latencyMs: 45, message: 'Idle — awaiting backtest requests', checkedAt: now },
        { agentId: quantmind.id, status: 'healthy', latencyMs: 78, message: 'Idle — awaiting crawl schedule', checkedAt: now },
        { agentId: quantmacro.id, status: 'healthy', latencyMs: 120, message: 'Idle — awaiting data refresh', checkedAt: now },
        { agentId: edgelog.id, status: 'healthy', latencyMs: 8, message: 'Idle — awaiting journal entries', checkedAt: now },
        { agentId: quantloop.id, status: 'healthy', latencyMs: 200, message: 'Idle — awaiting trade signals', checkedAt: now },
      ],
    })

    // ── Initial Activity Log ──────────────────────────────────────

    await db.agentActivity.createMany({
      data: [
        {
          agentId: hub.id,
          action: 'system_init',
          detail: JSON.stringify({ event: 'Paperclip orchestration seeded' }),
          result: JSON.stringify({ agentsCreated: 6 }),
          durationMs: 0,
          success: true,
        },
        {
          agentId: quantforge.id,
          action: 'register',
          detail: JSON.stringify({ workspace: 'quantforge' }),
          result: JSON.stringify({ status: 'idle' }),
          durationMs: 0,
          success: true,
        },
        {
          agentId: quantmind.id,
          action: 'register',
          detail: JSON.stringify({ workspace: 'quantmind' }),
          result: JSON.stringify({ status: 'idle' }),
          durationMs: 0,
          success: true,
        },
        {
          agentId: quantmacro.id,
          action: 'register',
          detail: JSON.stringify({ workspace: 'quantmacro' }),
          result: JSON.stringify({ status: 'idle' }),
          durationMs: 0,
          success: true,
        },
        {
          agentId: edgelog.id,
          action: 'register',
          detail: JSON.stringify({ workspace: 'edgelog' }),
          result: JSON.stringify({ status: 'idle' }),
          durationMs: 0,
          success: true,
        },
        {
          agentId: quantloop.id,
          action: 'register',
          detail: JSON.stringify({ workspace: 'quantloop' }),
          result: JSON.stringify({ status: 'idle' }),
          durationMs: 0,
          success: true,
        },
      ],
    })

    return NextResponse.json({
      seeded: true,
      agents: {
        hub: hub.id,
        quantforge: quantforge.id,
        quantmind: quantmind.id,
        quantmacro: quantmacro.id,
        edgelog: edgelog.id,
        quantloop: quantloop.id,
      },
      message: '6 Quant Hub agents seeded with budgets, governance rules, goals, heartbeats, and initial activity.',
    })
  } catch (error) {
    console.error('[orchestration/seed] POST error:', error)
    return NextResponse.json({ error: 'Failed to seed agents' }, { status: 500 })
  }
}
