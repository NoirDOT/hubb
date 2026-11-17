import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'

// GET /api/edgelog/dash?accountId=default
// Returns everything the mobile home screen needs in one round-trip:
// active stamp card, today's process entries, recent trades, KPIs,
// top demons, current account, playbooks.
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url)
  const accountId = searchParams.get('accountId') ?? 'default'

  const [account, stampCard, playbooks, demons] = await Promise.all([
    db.account.findFirst({ where: { id: accountId } }),
    db.stampCard.findFirst({ where: { accountId, isActive: true }, orderBy: { createdAt: 'desc' } }),
    db.playbook.findMany({ where: { isActive: true }, orderBy: { createdAt: 'asc' }, take: 50 }),
    db.demon.findMany({ where: { accountId }, orderBy: { count: 'desc' }, take: 8 }),
  ])

  const startOfDay = new Date(); startOfDay.setUTCHours(0, 0, 0, 0)
  const todayEntries = await db.processEntry.findMany({
    where: { accountId, date: { gte: startOfDay } },
    orderBy: { date: 'desc' },
  })

  const trades = await db.trade.findMany({
    where: { accountId },
    orderBy: { openTime: 'desc' },
    take: 100,
  })

  const closed = trades.filter((t) => t.status === 'closed')
  const wins = closed.filter((t) => (t.netProfit ?? 0) > 0)
  const losses = closed.filter((t) => (t.netProfit ?? 0) < 0)
  const totalR = closed.reduce((s, t) => s + (t.rMultiple ?? 0), 0)
  const netPnl = closed.reduce((s, t) => s + (t.netProfit ?? 0), 0)
  const winRate = closed.length ? Math.round((wins.length / closed.length) * 100) : 0
  const avgWin = wins.length ? wins.reduce((s, t) => s + (t.netProfit ?? 0), 0) / wins.length : 0
  const avgLoss = losses.length ? losses.reduce((s, t) => s + (t.netProfit ?? 0), 0) / losses.length : 0
  const expectancy = closed.length ? netPnl / closed.length : 0
  const adherence = closed.length
    ? Math.round((closed.filter((t) => t.executedAsWritten).length / closed.length) * 100)
    : 0

  // equity curve
  let run = account?.startingBalance ?? 10000
  const equityCurve = closed
    .slice()
    .reverse()
    .map((t) => {
      run += t.netProfit ?? 0
      return { t: t.closeTime ?? t.openTime, equity: Math.round(run * 100) / 100 }
    })

  const boxes: { stamped: boolean }[] = stampCard ? JSON.parse(stampCard.boxes || '[]') : []
  const stamped = boxes.filter((b) => b.stamped).length

  return NextResponse.json({
    account: account ?? null,
    playbooks,
    stampCard: stampCard
      ? { ...stampCard, stampedCount: stamped, totalCount: boxes.length, completedCards: stampCard.completedCards }
      : null,
    todayEntries,
    recentTrades: trades.slice(0, 8),
    kpis: {
      closedCount: closed.length,
      openCount: trades.filter((t) => t.status === 'open').length,
      winRate,
      totalR: Math.round(totalR * 100) / 100,
      netPnl: Math.round(netPnl * 100) / 100,
      avgWin: Math.round(avgWin * 100) / 100,
      avgLoss: Math.round(avgLoss * 100) / 100,
      expectancy: Math.round(expectancy * 100) / 100,
      adherence,
    },
    equityCurve,
    demons: demons.map((d) => ({ ...d, killSwitch: d.count >= d.killSwitchThreshold })),
  })
}
