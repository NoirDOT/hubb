// /api/memory/chat — ChatMemory tier
// GET  ?sessionId=xxx&limit=50   → list messages in a session
// POST { sessionId, role, content, metadata? } → add a message

import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextRequest, NextResponse } from 'next/server'
import { memoryService } from '@/lib/memory/memory-service'

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url)
    const sessionId = searchParams.get('sessionId')
    const limit = parseInt(searchParams.get('limit') ?? '100', 10)

    if (!sessionId) {
      return NextResponse.json(
        { error: 'sessionId query parameter is required' },
        { status: 400 },
      )
    }

    const messages = await memoryService.getSessionMemory(sessionId, limit)
    return NextResponse.json({ sessionId, messages, count: messages.length })
  } catch (err) {
    console.error('[memory/chat] GET error:', err)
    return NextResponse.json(
      { error: 'Failed to fetch chat memory' },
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
    const { sessionId, role, content, metadata } = body

    if (!sessionId || !role || !content) {
      return NextResponse.json(
        { error: 'sessionId, role, and content are required' },
        { status: 400 },
      )
    }

    const validRoles = ['user', 'assistant', 'system', 'observation']
    if (!validRoles.includes(role)) {
      return NextResponse.json(
        { error: `role must be one of: ${validRoles.join(', ')}` },
        { status: 400 },
      )
    }

    const entry = await memoryService.addChatMemory(
      sessionId,
      role,
      content,
      metadata,
    )
    return NextResponse.json({ entry }, { status: 201 })
  } catch (err) {
    console.error('[memory/chat] POST error:', err)
    return NextResponse.json(
      { error: 'Failed to add chat memory' },
      { status: 500 },
    )
  }
}
