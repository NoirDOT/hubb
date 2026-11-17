// /api/memory/stats — Memory pipeline stats for dashboard
// GET → returns stats across all 4 tiers

import { NextResponse } from 'next/server'
import { memoryService } from '@/lib/memory/memory-service'

export async function GET() {
  try {
    const stats = await memoryService.getMemoryStats()
    return NextResponse.json(stats)
  } catch (err) {
    console.error('[memory/stats] GET error:', err)
    return NextResponse.json(
      { error: 'Failed to fetch memory stats' },
      { status: 500 },
    )
  }
}
