// Check that the week window counts a trade when it was opened OR closed in
// the week, and that an empty week explains itself.
// Run: DATABASE_URL=file:/tmp/wr-window.db npx tsx scripts/check-week-window.ts
import { PrismaClient } from "@prisma/client";
import { getWeekReview, journalSummary, emptyWeekNote, mondayOf } from "../src/lib/edgelog/week-review";

const db = new PrismaClient();

const DAY = 86400000;

async function main() {
  const now = new Date();
  const thisMonday = mondayOf(now);
  const lastMonday = new Date(thisMonday.getTime() - 7 * DAY);

  await db.trade.deleteMany({});
  await db.weekendReview.deleteMany({});

  // A: opened last Friday, closed this Monday 01:00 UTC.
  const aOpen = new Date(lastMonday.getTime() + 4 * DAY + 15 * 3600000);
  const aClose = new Date(thisMonday.getTime() + 3600000);
  await db.trade.create({
    data: {
      ticket: 1001,
      symbol: "EURUSD",
      direction: "buy",
      lots: 0.1,
      openPrice: 1.1,
      closePrice: 1.105,
      status: "closed",
      openTime: aOpen,
      closeTime: aClose,
      rMultiple: 1.5,
      netProfit: 50,
      riskAmount: 50,
    },
  });

  // B: opened and closed two weeks ago. Must stay out of this week.
  const bOpen = new Date(thisMonday.getTime() - 14 * DAY + 3600000);
  await db.trade.create({
    data: {
      ticket: 1002,
      symbol: "GBPUSD",
      direction: "sell",
      lots: 0.1,
      openPrice: 1.3,
      closePrice: 1.29,
      status: "closed",
      openTime: bOpen,
      closeTime: new Date(bOpen.getTime() + 3600000),
      rMultiple: -1,
      netProfit: -50,
      riskAmount: 50,
    },
  });

  const thisWeek = await getWeekReview(now);
  console.log("this week:", thisWeek.from, "to", thisWeek.to);
  console.log("  trades:", thisWeek.trades, "totalR:", thisWeek.totalR, "tickets:", thisWeek.lines.map((l) => l.ticket));

  const lastWeek = await getWeekReview(now, lastMonday);
  console.log("last week:", lastWeek.from, "to", lastWeek.to);
  console.log("  trades:", lastWeek.trades, "tickets:", lastWeek.lines.map((l) => l.ticket));

  const journal = await journalSummary();
  console.log("journal:", journal);
  console.log("empty note for this week:", JSON.stringify(emptyWeekNote(thisWeek, journal)));

  const ok =
    thisWeek.trades === 1 &&
    thisWeek.lines[0]?.ticket === 1001 &&
    thisWeek.totalR === 1.5 &&
    lastWeek.trades === 1 &&
    lastWeek.lines[0]?.ticket === 1001;

  // Empty week: ask for three weeks ago.
  const emptyWeek = await getWeekReview(now, new Date(thisMonday.getTime() - 21 * DAY));
  console.log("empty week trades:", emptyWeek.trades, "note:", JSON.stringify(emptyWeekNote(emptyWeek, journal)));

  console.log(ok && emptyWeek.trades === 0 ? "\nPASS" : "\nFAIL");
  if (!ok) process.exitCode = 1;
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
