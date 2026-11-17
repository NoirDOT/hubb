import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextRequest, NextResponse } from 'next/server'
import { orchestrationService } from '@/lib/orchestration/orchestration-service'

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url)
    const agentId = searchParams.get('agentId') ?? undefined
    const rules = await orchestrationService.getGovernanceRules(agentId)
    return NextResponse.json({ rules })
  } catch (error) {
    console.error('[orchestration/governance] GET error:', error)
    return NextResponse.json({ error: 'Failed to fetch governance rules' }, { status: 500 })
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
    const { action, agentId, ruleName, ruleType, condition, params } = body

    if (!action) {
      return NextResponse.json({ error: 'action is required (add|check|toggle)' }, { status: 400 })
    }

    switch (action) {
      case 'add': {
        if (!agentId || !ruleName || !ruleType) {
          return NextResponse.json(
            { error: 'agentId, ruleName, and ruleType are required' },
            { status: 400 },
          )
        }
        const rule = await orchestrationService.addGovernanceRule(
          agentId,
          ruleName,
          ruleType,
          condition,
        )
        return NextResponse.json({ rule }, { status: 201 })
      }

      case 'check': {
        if (!agentId) {
          return NextResponse.json(
            { error: 'agentId is required' },
            { status: 400 },
          )
        }
        const checkAction = body.checkAction ?? 'execute'
        const result = await orchestrationService.checkGovernance(
          agentId,
          checkAction,
          params,
        )
        return NextResponse.json(result)
      }

      case 'toggle': {
        const { ruleId, isActive } = body
        if (!ruleId || typeof isActive !== 'boolean') {
          return NextResponse.json(
            { error: 'ruleId and isActive (boolean) are required' },
            { status: 400 },
          )
        }
        const rule = await orchestrationService.toggleGovernanceRule(ruleId, isActive)
        return NextResponse.json({ rule })
      }

      default:
        return NextResponse.json(
          { error: 'Invalid action. Use: add|check|toggle' },
          { status: 400 },
        )
    }
  } catch (error) {
    console.error('[orchestration/governance] POST error:', error)
    return NextResponse.json({ error: 'Failed to process governance action' }, { status: 500 })
  }
}
