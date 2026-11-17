import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url)
  const accountId = searchParams.get('accountId') ?? 'default'
  const reviews = await db.weekendReview.findMany({
    where: { accountId },
    orderBy: { weekOf: 'desc' },
    take: 20,
  })
  return NextResponse.json({ reviews })
}

// POST — the weekend review: belief check + pattern summary + do/stop/pause.
export async function POST(req: NextRequest) {
  try {
    const body = await req.json()
    const accountId = body.accountId ?? 'default'
    const weekOf = body.weekOf ? new Date(body.weekOf) : lastMonday(new Date())
    const review = await db.weekendReview.create({
      data: {
        accountId,
        weekOf,
        beliefsJson: JSON.stringify(body.beliefs ?? []),
        otherBeliefs: body.otherBeliefs ?? null,
        thoughtPatterns: body.thoughtPatterns ?? null,
        beliefsBehind: body.beliefsBehind ?? null,
        doNextWeek: body.doNextWeek ?? null,
        stopNextWeek: body.stopNextWeek ?? null,
        pauseDecision: body.pauseDecision ?? 'continue',
        noteToSelf: body.noteToSelf ?? null,
        tradesCount: Number(body.tradesCount) || 0,
        totalR: Number(body.totalR) || 0,
        adherencePct: Number(body.adherencePct) || 0,
        recurringDemons: JSON.stringify(body.recurringDemons ?? []),
      },
    })
    return NextResponse.json({ review })
  } catch (e: any) {
    return NextResponse.json({ error: e?.message ?? 'failed' }, { status: 400 })
  }
}

function lastMonday(d: Date): Date {
  const x = new Date(d)
  const day = (x.getUTCDay() + 6) % 7 // Mon=0
  x.setUTCDate(x.getUTCDate() - day)
  x.setUTCHours(0, 0, 0, 0)
  return x
}
