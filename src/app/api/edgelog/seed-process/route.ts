import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";

// POST /api/edgelog/seed-process — idempotently seeds process-journal sample
// data so the new sections aren't empty. Safe to call repeatedly.
export async function POST() {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  let created = 0;

  // Seed demons (Demon Finder) — Dante's classic execution errors
  const demons = [
    { name: "Moved my stop loss", killSwitchThreshold: 2 },
    { name: "Entered before confirmation", killSwitchThreshold: 3 },
    { name: "Revenge trade after a loss", killSwitchThreshold: 1 },
    { name: "Oversized my position", killSwitchThreshold: 1 },
    { name: "Checked P&L mid-trade", killSwitchThreshold: 4 },
  ];
  for (const d of demons) {
    const ex = await db.demon.findUnique({ where: { name: d.name } });
    if (!ex) {
      await db.demon.create({ data: d });
      created++;
    }
  }

  // Seed sample Process Entries (last 2 days) — including a "good" and a "bad" one
  const now = new Date();
  const samples = [
    {
      offsetH: -3, instrument: "XAUUSD", session: "London", timeframe: "5m",
      thoughts: "Clean sweep of Asia low, displacement into FVG. Bias is long to NY session high. Calm — this matches my A+ playbook.",
      emotionTag: "calm", futureReview: "yes",
      futureReviewReason: "Same chart, same context, I would take this the same way.",
      ifThen: "If price fills the FVG and shows a lower BOS, I exit at break-even.",
      preMortem: "Risk: NY session never extends and ranges through my stop. Mitigation: trail stop after 1R.",
      playbookId: null,
    },
    {
      offsetH: -5, instrument: "EURUSD", session: "London", timeframe: "15m",
      thoughts: "Lost the last one. I want to make it back here. This looks like a setup but it is a bit early.",
      emotionTag: "revenge", futureReview: "no",
      futureReviewReason: "I am forcing this because of the prior loss, not because of the setup.",
      ifThen: "If I am honest, I should not be in this trade.",
      preMortem: "High probability I cut this short out of fear. Better to stand aside.",
      playbookId: null,
    },
    {
      offsetH: -27, instrument: "US30", session: "New York", timeframe: "5m",
      thoughts: "Silver bullet window. Structure shifted, draw on liquidity is up. Sized correctly per my 1% rule.",
      emotionTag: "calm", futureReview: "yes",
      futureReviewReason: "Textbook A+ — would repeat exactly.",
      ifThen: "If we sweep the high without displacement, I move stop to break-even.",
      preMortem: "Risk: news in 20 min could cause a spike. Mitigation: flat before the news.",
      playbookId: null,
    },
  ];
  for (const s of samples) {
    const date = new Date(now.getTime() + s.offsetH * 3600 * 1000);
    const existing = await db.processEntry.findFirst({ where: { instrument: s.instrument, date, thoughts: s.thoughts } });
    if (existing) continue;
    await db.processEntry.create({
      data: {
        date, instrument: s.instrument, session: s.session, timeframe: s.timeframe,
        thoughts: s.thoughts, emotionTag: s.emotionTag, futureReview: s.futureReview,
        futureReviewReason: s.futureReviewReason, ifThen: s.ifThen, preMortem: s.preMortem,
        declarationSigned: true, signature: "DT", signedAt: date, playbookId: s.playbookId,
      },
    });
    created++;
  }

  // Ensure a stamp card exists with one box stamped (so it's not all empty)
  let card = await db.stampCard.findFirst({ where: { isActive: true } });
  if (!card) {
    const boxes = Array(20).fill({ stamped: false });
    boxes[0] = { stamped: true, stampedAt: new Date().toISOString() };
    card = await db.stampCard.create({ data: { boxes: JSON.stringify(boxes) } });
    created++;
  }

  return NextResponse.json({ ok: true, created });
}
