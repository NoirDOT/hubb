import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'

export async function GET() {
  const playbooks = await db.playbook.findMany({
    where: { isActive: true },
    orderBy: { createdAt: 'asc' },
  })
  return NextResponse.json({ playbooks })
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json()
    const pb = await db.playbook.create({
      data: {
        name: body.name ?? 'Untitled Playbook',
        description: body.description ?? null,
        rules: body.rules ?? null,
        category: body.category ?? null,
        color: body.color ?? '#10b981',
      },
    })
    return NextResponse.json({ playbook: pb })
  } catch (e: any) {
    return NextResponse.json({ error: e?.message ?? 'failed' }, { status: 400 })
  }
}
