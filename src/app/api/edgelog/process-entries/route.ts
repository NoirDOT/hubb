import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'

// GET /api/edgelog/process-entries?accountId=...&limit=...
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url)
  const accountId = searchParams.get('accountId') ?? 'default'
  const limit = Number(searchParams.get('limit') ?? 50)
  const entries = await db.processEntry.findMany({
    where: { accountId },
    orderBy: { date: 'desc' },
    take: limit,
    include: { playbook: true },
  })
  return NextResponse.json({ entries })
}

// POST /api/edgelog/process-entries  — the hero: capture before the outcome.
export async function POST(req: NextRequest) {
  try {
    const body = await req.json()
    const accountId = body.accountId ?? 'default'
    const entry = await db.processEntry.create({
      data: {
        accountId,
        date: body.date ? new Date(body.date) : new Date(),
        instrument: body.instrument ?? '',
        session: body.session ?? null,
        timeframe: body.timeframe ?? null,
        setup: body.setup ?? null,
        playbookId: body.playbookId ?? null,
        thoughts: body.thoughts ?? '',
        emotionTag: body.emotionTag ?? null,
        futureReview: body.futureReview ?? 'unsure',
        futureReviewReason: body.futureReviewReason ?? null,
        ifThen: body.ifThen ?? null,
        preMortem: body.preMortem ?? null,
        screenshotDataUrl: body.screenshotDataUrl ?? null,
        declarationSigned: !!body.declarationSigned,
        signature: body.signature ?? null,
        signedAt: body.declarationSigned ? new Date() : null,
      },
    })
    return NextResponse.json({ entry })
  } catch (e: any) {
    return NextResponse.json({ error: e?.message ?? 'failed' }, { status: 400 })
  }
}
