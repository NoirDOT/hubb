import { NextResponse } from 'next/server'
import { db } from '@/lib/db'

// POST /api/edgelog/seed — idempotently seeds the account, playbooks,
// stamp card, sample process entries + trades so the mobile preview
// isn't empty. Safe to call repeatedly (upserts by unique keys).
export async function POST() {
  const accountId = 'default'

  const account = await db.account.upsert({
    where: { id: accountId },
    update: {},
    create: {
      id: accountId,
      name: 'Primary Book',
      mode: 'live',
      startingBalance: 10000,
      riskPerTradePct: 1.0,
      currency: 'USD',
      balanceBlackout: false,
      active: true,
    },
  })

  const playbooks = [
    { name: 'London Killzone Sweep', category: 'ICT', color: '#10b981',
      description: 'Buy-side / sell-side liquidity sweep in London KZ, then displacement.',
      rules: '- HTF bias aligned (D1/4h)\n- Wait for sweep of Asia range high/low\n- Displacement + FVG on 5m\n- Entry on FVG, SL beyond sweep, TP at opposing liquidity' },
    { name: 'NY Silver Bullet', category: 'ICT', color: '#f59e0b',
      description: '10:00–11:00 EST Silver Bullet setup on indices.',
      rules: '- HTF draw on liquidity set\n- 1h/15m market structure shift\n- Enter 5m BOS, SL beyond, TP at liquidity' },
    { name: 'Premium / Discount Fade', category: 'SMC', color: '#ef4444',
      description: 'Mean reversion from premium/discount deal ranges.',
      rules: '- Price in premium deal range (above 50%)\n- Draw on liquidity to the downside\n- Sell on lower-timeframe confirmation' },
    { name: 'Gold Judas Swing', category: 'ICT', color: '#a855f7',
      description: 'False move in London open, reversal into true direction.',
      rules: '- Mark Asia range\n- Wait for Judas move below Asia low\n- Reversal + MSS on 5m\n- Enter long, TP at Asia high' },
  ]
  for (const p of playbooks) {
    const existing = await db.playbook.findFirst({ where: { name: p.name } })
    if (!existing) await db.playbook.create({ data: p })
  }

  // Stamp card
  let card = await db.stampCard.findFirst({ where: { accountId, isActive: true } })
  if (!card) {
    card = await db.stampCard.create({
      data: { accountId, name: 'Process Adherence Card', boxes: JSON.stringify(Array(20).fill({ stamped: false })) },
    })
  }

  // Demons (Dante's Demon Finder)
  const demonSeed = [
    { name: 'Moved my stop', killSwitchThreshold: 2 },
    { name: 'Entered before confirmation', killSwitchThreshold: 3 },
    { name: 'Revenge trade after a loss', killSwitchThreshold: 1 },
    { name: 'Oversized my position', killSwitchThreshold: 1 },
    { name: 'Checked P&L mid-trade', killSwitchThreshold: 4 },
  ]
  for (const d of demonSeed) {
    const ex = await db.demon.findFirst({ where: { name: d.name } })
    if (!ex) await db.demon.create({ data: { accountId, ...d, count: 0 } })
  }

  // Sample process entries (last 3 days)
  const now = new Date()
  const samples = [
    {
      offsetDays: 0, instrument: 'XAUUSD', session: 'London', timeframe: '5m',
      thoughts: 'Clean sweep of Asia low, displacement into FVG. Bias is long to NY session high. I feel calm — this matches my A+ playbook.',
      emotionTag: 'calm', futureReview: 'yes',
      futureReviewReason: 'Same chart, same context, I would take this the same way.',
      ifThen: 'If price fills the FVG and shows a lower BOS, I exit at break-even.',
      preMortem: 'Risk: NY session never extends and ranges through my stop. Mitigation: trail stop after 1R.',
    },
    {
      offsetDays: 0, instrument: 'EURUSD', session: 'London', timeframe: '15m',
      thoughts: 'Lost the last one. I want to make it back here. This looks like a setup but it is a bit early.',
      emotionTag: 'revenge', futureReview: 'no',
      futureReviewReason: 'I am forcing this because of the prior loss, not because of the setup.',
      ifThen: 'If I am honest, I should not be in this trade.',
      preMortem: 'High probability I cut this short out of fear. Better to stand aside.',
    },
    {
      offsetDays: 1, instrument: 'US30', session: 'New York', timeframe: '5m',
      thoughts: 'Silver bullet window. Structure shifted, draw on liquidity is up. Sized correctly per my 1% rule.',
      emotionTag: 'calm', futureReview: 'yes',
      futureReviewReason: 'Textbook A+ — would repeat exactly.',
      ifThen: 'If we sweep the high without displacement, I move stop to break-even.',
      preMortem: 'Risk: news in 20 min could cause a spike. Mitigation: flat before the news.',
    },
  ]
  for (const s of samples) {
    const date = new Date(now); date.setUTCDate(date.getUTCDate() - s.offsetDays); date.setUTCHours(8, 30, 0, 0)
    const existing = await db.processEntry.findFirst({ where: { instrument: s.instrument, date, thoughts: s.thoughts } })
    if (existing) continue
    const pe = await db.processEntry.create({
      data: { accountId, date, instrument: s.instrument, session: s.session, timeframe: s.timeframe,
        thoughts: s.thoughts, emotionTag: s.emotionTag, futureReview: s.futureReview,
        futureReviewReason: s.futureReviewReason, ifThen: s.ifThen, preMortem: s.preMortem,
        declarationSigned: true, signature: 'T', signedAt: date },
    })

    // link a closed trade to most entries (auto-computed server-side)
    const meta = s.instrument === 'XAUUSD' ? { entry: 2310.5, sl: 2308.0, exit: 2315.5 }
      : s.instrument === 'EURUSD' ? { entry: 1.0825, sl: 1.0840, exit: 1.0812 }
      : { entry: 38500, sl: 38420, exit: 38680 }
    const dir = s.instrument === 'EURUSD' ? 'sell' : 'buy'
    const lots = s.instrument === 'XAUUSD' ? 0.3 : s.instrument === 'EURUSD' ? 0.5 : 0.2
    const openTime = new Date(date); openTime.setUTCMinutes(35)
    const closeTime = new Date(openTime); closeTime.setUTCHours(closeTime.getUTCHours() + 2)
    await db.trade.create({
      data: { accountId, ticket: `S-${pe.id.slice(0, 6)}`, symbol: s.instrument, direction: dir,
        session: s.session, lots, entry: meta.entry, sl: meta.sl, tp: null, exit: meta.exit,
        commission: 0, swap: 0, status: 'closed', openTime, closeTime,
        processEntryId: pe.id, setup: s.instrument,
        executedAsWritten: s.futureReview === 'yes',
        deviations: s.futureReview === 'no' ? 'Entered on emotion, not on rules.' : null,
        fixForNext: s.futureReview === 'no' ? 'Stand aside when the prior loss is still in my head.' : null,
      },
    }).catch(() => null)
  }

  return NextResponse.json({ ok: true, account, playbooks: playbooks.length, card })
}
