// /api/memory/knowledge — Knowledge tier (QuantMind)
// GET  ?domain=regime&minRelevance=0.5&tags=macro,pattern  → search knowledge
// POST { title, domain, content, sourceUrl?, sourceType?, relevance?, tags? } → add knowledge

import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextRequest, NextResponse } from 'next/server'
import { memoryService } from '@/lib/memory/memory-service'

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url)
    const domain = searchParams.get('domain') ?? undefined
    const minRelevanceStr = searchParams.get('minRelevance')
    const minRelevance = minRelevanceStr
      ? parseFloat(minRelevanceStr)
      : undefined
    const tagsStr = searchParams.get('tags')
    const tags = tagsStr ? tagsStr.split(',').map((t) => t.trim()) : undefined

    const items = await memoryService.searchKnowledge(
      domain,
      minRelevance,
      tags,
    )
    return NextResponse.json({ knowledge: items, count: items.length })
  } catch (err) {
    console.error('[memory/knowledge] GET error:', err)
    return NextResponse.json(
      { error: 'Failed to search knowledge' },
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
    const { title, domain, content, sourceUrl, sourceType, relevance, tags } =
      body

    if (!title || !domain || !content) {
      return NextResponse.json(
        { error: 'title, domain, and content are required' },
        { status: 400 },
      )
    }

    const validDomains = ['macro', 'micro', 'regime', 'pattern', 'research']
    if (!validDomains.includes(domain)) {
      return NextResponse.json(
        { error: `domain must be one of: ${validDomains.join(', ')}` },
        { status: 400 },
      )
    }

    const item = await memoryService.addKnowledge(title, domain, content, {
      sourceUrl,
      sourceType,
      relevance,
      tags,
    })
    return NextResponse.json({ knowledge: item }, { status: 201 })
  } catch (err) {
    console.error('[memory/knowledge] POST error:', err)
    return NextResponse.json(
      { error: 'Failed to add knowledge' },
      { status: 500 },
    )
  }
}
