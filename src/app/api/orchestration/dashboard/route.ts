import { NextResponse } from 'next/server'
import { orchestrationService } from '@/lib/orchestration/orchestration-service'

export async function GET() {
  try {
    const dashboard = await orchestrationService.getOrchestrationDashboard()
    return NextResponse.json(dashboard)
  } catch (error) {
    console.error('[orchestration/dashboard] GET error:', error)
    return NextResponse.json({ error: 'Failed to fetch dashboard' }, { status: 500 })
  }
}
