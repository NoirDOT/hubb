import { NextResponse } from 'next/server'
import { orchestrationService } from '@/lib/orchestration/orchestration-service'

export async function GET() {
  try {
    const orgChart = await orchestrationService.getOrgChart()
    return NextResponse.json({ orgChart })
  } catch (error) {
    console.error('[orchestration/org-chart] GET error:', error)
    return NextResponse.json({ error: 'Failed to fetch org chart' }, { status: 500 })
  }
}
