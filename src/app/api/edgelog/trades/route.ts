import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { riskAmount, rMultiple, pctReturn, pipsBetween, sessionFor } from '@/lib/edgelog/compute'

// GET /api/edgelog/trades?accountId=...&status=open|closed
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url)
  const accountId = searchParams.get('accountId') ?? 'default'
  const status = searchParams.get('status')
  const trades = await db.trade.findMany({
    where: { accountId, ...(status ? { status } : {}) },
    orderBy: { openTime: 'desc' },
    take: 200,
  })
  return NextResponse.json({ trades })
}

// POST — auto-computes R, pips, % on save (JeaFx requirement).
export async function POST(req: NextRequest) {
  try {
    const body = await req.json()
    const accountId = body.accountId ?? 'default'

    const symbol: string = body.symbol ?? ''
    const direction: string = body.direction ?? 'buy'
    const lots = Number(body.lots) || 0
    const entry = Number(body.entry)
    const sl = body.sl != null && body.sl !== '' ? Number(body.sl) : null
    const tp = body.tp != null && body.tp !== '' ? Number(body.tp) : null
    const exit = body.exit != null && body.exit !== '' ? Number(body.exit) : null
    const commission = Number(body.commission) || 0
    const swap = Number(body.swap) || 0
    const openTime = body.openTime ? new Date(body.openTime) : new Date()
    const closeTime = body.closeTime ? new Date(body.closeTime) : null
    const session = body.session ?? sessionFor(openTime)

    let netProfit: number | null = null
    let grossProfit: number | null = null
    let pips: number | null = null
    if (exit != null && isFinite(exit)) {
      const dir = direction === 'sell' ? -1 : 1
      const meta = detect(symbol)
      const priceDiff = (exit - entry) * dir
      grossProfit = meta.kind === 'metal'
        ? Math.round(priceDiff * 100 * lots * 100) / 100
        : Math.round((priceDiff / meta.pipSize) * pipVal(symbol) * lots * 100) / 100
      netProfit = Math.round((grossProfit - commission - swap) * 100) / 100
      pips = Math.round(pipsBetween(symbol, entry, exit) * dir * 100) / 100
    }

    const risk = riskAmount(symbol, entry, sl, lots)
    const r = rMultiple(netProfit, risk)
    const equity = body.equity ?? null
    const pct = pctReturn(netProfit, equity)

    const trade = await db.trade.create({
      data: {
        accountId,
        ticket: body.ticket ?? `T-${Date.now()}`,
        symbol,
        direction,
        session,
        lots,
        entry,
        sl,
        tp,
        exit,
        commission,
        swap,
        grossProfit,
        netProfit,
        riskAmount: risk,
        rMultiple: r,
        pips,
        pctReturn: pct,
        openTime,
        closeTime,
        status: exit != null ? 'closed' : 'open',
        processEntryId: body.processEntryId ?? null,
        playbookId: body.playbookId ?? null,
        setup: body.setup ?? null,
        executedAsWritten: body.executedAsWritten ?? null,
        deviations: body.deviations ?? null,
        fixForNext: body.fixForNext ?? null,
        mistakes: body.mistakes ?? null,
        rating: body.rating ?? null,
        tags: body.tags ?? null,
      },
    })
    return NextResponse.json({ trade })
  } catch (e: any) {
    return NextResponse.json({ error: e?.message ?? 'failed' }, { status: 400 })
  }
}

function detect(symbol: string) {
  const s = symbol.toUpperCase().replace('/', '').replace('-', '')
  if (/JPY$/.test(s)) return { kind: 'jpy', pipSize: 0.01 }
  if (s.length === 6 && /^[A-Z]{6}$/.test(s)) return { kind: 'forex', pipSize: 0.0001 }
  if (/^(XAU|XAG|XPT|XPD)/.test(s) || /GOLD|SILVER/.test(s)) return { kind: 'metal', pipSize: 0.1 }
  if (/(USD|US500|US100|US30|GER30|UK100|JP225|NAS|SPX|DJ)/.test(s)) return { kind: 'index', pipSize: 1 }
  if (/^(BTC|ETH|SOL|XRP|ADA)/.test(s)) return { kind: 'crypto', pipSize: 1 }
  return { kind: 'stock', pipSize: 0.01 }
}
function pipVal(symbol: string) {
  const m = detect(symbol)
  if (m.kind === 'forex') return 10
  if (m.kind === 'jpy') return 9.1
  return 1
}
