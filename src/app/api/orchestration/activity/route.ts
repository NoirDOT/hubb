import { NextRequest, NextResponse } from 'next/server'
import { orchestrationService } from '@/lib/orchestration/orchestration-service'

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url)
    const agentId = searchParams.get('agentId') ?? undefined
    const limit = parseInt(searchParams.get('limit') ?? '50', 10)
    const activities = await orchestrationService.getRecentActivity(agentId, limit)
    return NextResponse.json({ activities })
  } catch (error) {
    console.error('[orchestration/activity] GET error:', error)
    return NextResponse.json({ error: 'Failed to fetch activity' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json()
    const { agentId, action, detail, result, durationMs, success } = body

    if (!agentId || !action) {
      return NextResponse.json(
        { error: 'agentId and action are required' },
        { status: 400 },
      )
    }

    await orchestrationService.logActivity(
      agentId,
      action,
      detail,
      result,
      durationMs,
      success,
    )
    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error('[orchestration/activity] POST error:', error)
    return NextResponse.json({ error: 'Failed to log activity' }, { status: 500 })
  }
}
