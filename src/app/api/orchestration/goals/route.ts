import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextRequest, NextResponse } from 'next/server'
import { orchestrationService } from '@/lib/orchestration/orchestration-service'

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url)
    const agentId = searchParams.get('agentId') ?? undefined
    const goals = await orchestrationService.getGoals(agentId)
    return NextResponse.json({ goals })
  } catch (error) {
    console.error('[orchestration/goals] GET error:', error)
    return NextResponse.json({ error: 'Failed to fetch goals' }, { status: 500 })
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
    const { action, agentId, title, metric, targetValue, priority, goalId, currentValue } = body

    if (!action) {
      return NextResponse.json({ error: 'action is required (set|update)' }, { status: 400 })
    }

    switch (action) {
      case 'set': {
        if (!agentId || !title || !metric || targetValue == null) {
          return NextResponse.json(
            { error: 'agentId, title, metric, and targetValue are required' },
            { status: 400 },
          )
        }
        const goal = await orchestrationService.setGoal(
          agentId,
          title,
          metric,
          targetValue,
          priority,
        )
        return NextResponse.json({ goal }, { status: 201 })
      }

      case 'update': {
        if (!goalId || currentValue == null) {
          return NextResponse.json(
            { error: 'goalId and currentValue are required' },
            { status: 400 },
          )
        }
        const goal = await orchestrationService.updateGoalProgress(goalId, currentValue)
        return NextResponse.json({ goal })
      }

      default:
        return NextResponse.json(
          { error: 'Invalid action. Use: set|update' },
          { status: 400 },
        )
    }
  } catch (error) {
    console.error('[orchestration/goals] POST error:', error)
    return NextResponse.json({ error: 'Failed to process goal action' }, { status: 500 })
  }
}
