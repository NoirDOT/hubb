import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextRequest, NextResponse } from 'next/server'
import { orchestrationService } from '@/lib/orchestration/orchestration-service'

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url)
    const workspaceId = searchParams.get('workspaceId') ?? undefined
    const status = searchParams.get('status') ?? undefined
    const agents = await orchestrationService.getAgents(workspaceId, status)
    return NextResponse.json({ agents })
  } catch (error) {
    console.error('[orchestration/agents] GET error:', error)
    return NextResponse.json({ error: 'Failed to fetch agents' }, { status: 500 })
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
    const { workspaceId, name, role, parentId } = body

    if (!workspaceId || !name || !role) {
      return NextResponse.json(
        { error: 'workspaceId, name, and role are required' },
        { status: 400 },
      )
    }

    const agent = await orchestrationService.registerAgent(
      workspaceId,
      name,
      role,
      parentId,
    )
    return NextResponse.json({ agent }, { status: 201 })
  } catch (error) {
    console.error('[orchestration/agents] POST error:', error)
    return NextResponse.json({ error: 'Failed to register agent' }, { status: 500 })
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json()
    const { id, status } = body

    if (!id || !status) {
      return NextResponse.json(
        { error: 'id and status are required' },
        { status: 400 },
      )
    }

    const agent = await orchestrationService.updateAgentStatus(id, status)
    return NextResponse.json({ agent })
  } catch (error) {
    console.error('[orchestration/agents] PATCH error:', error)
    return NextResponse.json({ error: 'Failed to update agent' }, { status: 500 })
  }
}
