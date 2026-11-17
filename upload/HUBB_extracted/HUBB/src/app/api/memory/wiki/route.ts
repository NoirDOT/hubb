// /api/memory/wiki — Wiki tier (QuantMacro)
// GET  ?section=macro_indicators  → list wiki entries by section
// POST { title, section, content } → upsert a wiki entry

import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextRequest, NextResponse } from 'next/server'
import { memoryService } from '@/lib/memory/memory-service'

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url)
    const section = searchParams.get('section') ?? undefined

    if (!section) {
      // Return all wiki entries if no section specified
      const { db } = await import('@/lib/db')
      const all = await db.wiki.findMany({ orderBy: { title: 'asc' } })
      return NextResponse.json({ wiki: all, count: all.length })
    }

    const items = await memoryService.getWikiSection(section)
    return NextResponse.json({ wiki: items, count: items.length })
  } catch (err) {
    console.error('[memory/wiki] GET error:', err)
    return NextResponse.json(
      { error: 'Failed to fetch wiki' },
      { status: 500 },
    )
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
    const { title, section, content } = body

    if (!title || !section || !content) {
      return NextResponse.json(
        { error: 'title, section, and content are required' },
        { status: 400 },
      )
    }

    const validSections = [
      'macro_indicators',
      'yield_curve',
      'economic_calendar',
      'market_structure',
    ]
    if (!validSections.includes(section)) {
      return NextResponse.json(
        { error: `section must be one of: ${validSections.join(', ')}` },
        { status: 400 },
      )
    }

    // content should be a JSON object
    const item = await memoryService.upsertWiki(
      title,
      section,
      typeof content === 'string' ? JSON.parse(content) : content,
    )
    return NextResponse.json({ wiki: item }, { status: 201 })
  } catch (err) {
    console.error('[memory/wiki] POST error:', err)
    return NextResponse.json(
      { error: 'Failed to upsert wiki' },
      { status: 500 },
    )
  }
}
