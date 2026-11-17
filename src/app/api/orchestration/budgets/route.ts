import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextRequest, NextResponse } from 'next/server'
import { orchestrationService } from '@/lib/orchestration/orchestration-service'

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url)
    const agentId = searchParams.get('agentId') ?? undefined
    const budgets = await orchestrationService.getBudgets(agentId)
    return NextResponse.json({ budgets })
  } catch (error) {
    console.error('[orchestration/budgets] GET error:', error)
    return NextResponse.json({ error: 'Failed to fetch budgets' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  try {
    const body = await req.json()
    const { action, agentId, resourceKey, limitValue, unit, period, proposedUsage, amount } = body

    if (!action) {
      return NextResponse.json({ error: 'action is required (set|check|record|reset)' }, { status: 400 })
    }

    switch (action) {
      case 'set': {
        if (!agentId || !resourceKey || limitValue == null) {
          return NextResponse.json(
            { error: 'agentId, resourceKey, and limitValue are required' },
            { status: 400 },
          )
        }
        const budget = await orchestrationService.setBudget(
          agentId,
          resourceKey,
          limitValue,
          unit,
          period,
        )
        return NextResponse.json({ budget }, { status: 201 })
      }

      case 'check': {
        if (!agentId || !resourceKey || proposedUsage == null) {
          return NextResponse.json(
            { error: 'agentId, resourceKey, and proposedUsage are required' },
            { status: 400 },
          )
        }
        const result = await orchestrationService.checkBudget(agentId, resourceKey, proposedUsage)
        return NextResponse.json(result)
      }

      case 'record': {
        if (!agentId || !resourceKey || amount == null) {
          return NextResponse.json(
            { error: 'agentId, resourceKey, and amount are required' },
            { status: 400 },
          )
        }
        await orchestrationService.recordBudgetUsage(agentId, resourceKey, amount)
        return NextResponse.json({ ok: true })
      }

      case 'reset': {
        const resetPeriod = period ?? 'daily'
        await orchestrationService.resetBudgets(resetPeriod)
        return NextResponse.json({ ok: true, period: resetPeriod })
      }

      default:
        return NextResponse.json(
          { error: 'Invalid action. Use: set|check|record|reset' },
          { status: 400 },
        )
    }
  } catch (error) {
    console.error('[orchestration/budgets] POST error:', error)
    return NextResponse.json({ error: 'Failed to process budget action' }, { status: 500 })
  }
}
