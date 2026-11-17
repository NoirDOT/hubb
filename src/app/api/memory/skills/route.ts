// /api/memory/skills — Skill tier (QuantForge)
// GET  ?category=strategy&minConfidence=0.5  → list skills
// POST { name, category, content, sourceSession? } → create a skill

import { NextRequest, NextResponse } from 'next/server'
import { memoryService } from '@/lib/memory/memory-service'

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url)
    const category = searchParams.get('category') ?? undefined
    const minConfidenceStr = searchParams.get('minConfidence')
    const minConfidence = minConfidenceStr
      ? parseFloat(minConfidenceStr)
      : undefined

    const skills = await memoryService.getSkills(category, minConfidence)
    return NextResponse.json({ skills, count: skills.length })
  } catch (err) {
    console.error('[memory/skills] GET error:', err)
    return NextResponse.json(
      { error: 'Failed to fetch skills' },
      { status: 500 },
    )
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json()
    const { name, category, content, sourceSession } = body

    if (!name || !category || !content) {
      return NextResponse.json(
        { error: 'name, category, and content are required' },
        { status: 400 },
      )
    }

    const validCategories = ['strategy', 'backtest_config', 'execution_rule']
    if (!validCategories.includes(category)) {
      return NextResponse.json(
        { error: `category must be one of: ${validCategories.join(', ')}` },
        { status: 400 },
      )
    }

    // content should be a JSON object (the skill definition)
    const skill = await memoryService.createSkill(
      name,
      category,
      typeof content === 'string' ? JSON.parse(content) : content,
      sourceSession,
    )
    return NextResponse.json({ skill }, { status: 201 })
  } catch (err) {
    console.error('[memory/skills] POST error:', err)
    return NextResponse.json(
      { error: 'Failed to create skill' },
      { status: 500 },
    )
  }
}
