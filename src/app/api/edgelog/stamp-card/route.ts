import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'

// GET — the active stamp card (creates one if none exists).
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url)
  const accountId = searchParams.get('accountId') ?? 'default'
  let card = await db.stampCard.findFirst({
    where: { accountId, isActive: true },
    orderBy: { createdAt: 'desc' },
  })
  if (!card) {
    card = await db.stampCard.create({
      data: { accountId, name: 'Process Adherence Card', boxes: JSON.stringify(Array(20).fill({ stamped: false })) },
    })
  }
  return NextResponse.json({ card })
}

// POST { action: 'stamp', processEntryId?, index? }  → stamps the next empty box
// POST { action: 'reset' }  → archives current card, starts a new 20-box card
export async function POST(req: NextRequest) {
  const { searchParams } = new URL(req.url)
  const accountId = searchParams.get('accountId') ?? 'default'
  const body = await req.json().catch(() => ({}))
  const action = body.action ?? 'stamp'

  let card = await db.stampCard.findFirst({
    where: { accountId, isActive: true },
    orderBy: { createdAt: 'desc' },
  })
  if (!card) {
    card = await db.stampCard.create({
      data: { accountId, name: 'Process Adherence Card', boxes: JSON.stringify(Array(20).fill({ stamped: false })) },
    })
  }

  const boxes: { stamped: boolean; stampedAt?: string; processEntryId?: string }[] =
    JSON.parse(card.boxes || '[]')

  if (action === 'reset') {
    const completed = card.completedCards + 1
    await db.stampCard.update({ where: { id: card.id }, data: { isActive: false, completedCards: completed } })
    const fresh = await db.stampCard.create({
      data: { accountId, name: `Card #${completed + 1}`, boxes: JSON.stringify(Array(20).fill({ stamped: false })) },
    })
    return NextResponse.json({ card: fresh, completedCards: completed })
  }

  // stamp: find first empty box
  const idx = typeof body.index === 'number' ? body.index : boxes.findIndex((b) => !b.stamped)
  if (idx >= 0 && idx < boxes.length) {
    boxes[idx] = {
      stamped: true,
      stampedAt: new Date().toISOString(),
      processEntryId: body.processEntryId ?? undefined,
    }
  }
  card = await db.stampCard.update({ where: { id: card.id }, data: { boxes: JSON.stringify(boxes) } })
  return NextResponse.json({ card })
}
