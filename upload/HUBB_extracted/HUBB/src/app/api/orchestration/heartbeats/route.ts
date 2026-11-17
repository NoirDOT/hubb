import { NextRequest, NextResponse } from 'next/server'
import { orchestrationService } from '@/lib/orchestration/orchestration-service'

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url)
    const action = searchParams.get('action')

    if (action === 'stale') {
      const threshold = parseInt(searchParams.get('thresholdMinutes') ?? '5', 10)
      const stale = await orchestrationService.checkStaleAgents(threshold)
      return NextResponse.json({ staleAgents: stale, thresholdMinutes: threshold })
    }

    const heartbeats = await orchestrationService.getLatestHeartbeats()
    return NextResponse.json({ heartbeats })
  } catch (error) {
    console.error('[orchestration/heartbeats] GET error:', error)
    return NextResponse.json({ error: 'Failed to fetch heartbeats' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json()
    const { agentId, status, latencyMs, message } = body

    if (!agentId || !status) {
      return NextResponse.json(
        { error: 'agentId and status are required' },
        { status: 400 },
      )
    }

    await orchestrationService.recordHeartbeat(agentId, status, latencyMs, message)
    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error('[orchestration/heartbeats] POST error:', error)
    return NextResponse.json({ error: 'Failed to record heartbeat' }, { status: 500 })
  }
}
