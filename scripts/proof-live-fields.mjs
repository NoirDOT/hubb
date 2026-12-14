// scripts/proof-live-fields.mjs — proof that the bot's reason + auction
// fields and the Daily Routine pre-release fields save and read back on a
// real PostgreSQL database at the current schema.
//
// Run (local Postgres on 127.0.0.1:55433, db proof2):
//   DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55433/proof2 \
//   DIRECT_URL=postgresql://postgres:postgres@127.0.0.1:55433/proof2 \
//   node scripts/proof-live-fields.mjs
//
// Mirrors exactly what src/app/api/edgelog/telegram/route.ts parseTrade
// writes (reason, auctionState, tags create) and what the pre-market POST
// writes (preReleaseJson, checksJson). Read-back through Prisma proves the
// columns exist and hold the values.

import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();
let failures = 0;
function ok(label, got, want) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) console.log(`  pass  ${label}`);
  else { console.log(`  FAIL  ${label}\n        got  ${g}\n        want ${w}`); failures++; }
}

console.log("Bot trade fields (reason + auctionState + tag)");
const ticket = 424242001;
await db.trade.deleteMany({ where: { ticket } });
await db.trade.create({
  data: {
    ticket,
    symbol: "EURUSD",
    direction: "buy",
    lots: 0.5,
    openPrice: 1.1,
    sl: 1.098,
    tp: 1.105,
    status: "open",
    openTime: new Date(),
    reason: "rates down, dollar soft",
    auctionState: "acceptance",
    tags: { create: [{ tag: "acceptance" }] },
  },
});
const saved = await db.trade.findUnique({
  where: { ticket },
  include: { tags: true },
});
ok("reason saved", saved?.reason, "rates down, dollar soft");
ok("auctionState saved", saved?.auctionState, "acceptance");
ok("auction tag saved", saved?.tags.map((t) => t.tag), ["acceptance"]);

// Trade without reason/state (the hold path must still save when forced).
const ticket2 = 424242002;
await db.trade.deleteMany({ where: { ticket: ticket2 } });
await db.trade.create({
  data: {
    ticket: ticket2,
    symbol: "XAUUSD",
    direction: "buy",
    lots: 1,
    openPrice: 2300,
    sl: 2295,
    status: "open",
    openTime: new Date(),
    reason: null,
    auctionState: null,
  },
});
const saved2 = await db.trade.findUnique({ where: { ticket: ticket2 } });
ok("forced trade keeps null reason", saved2?.reason, null);
ok("forced trade keeps null auction", saved2?.auctionState, null);

console.log("Pre-release checklist fields (preReleaseJson + checksJson)");
const dayStart = new Date();
dayStart.setUTCHours(0, 0, 0, 0);
await db.preMarketRoutine.deleteMany({ where: { date: { gte: dayStart } } });
const preRelease = { r0: true, r1: true, r2: false, r3: true, r4: true };
const checks = { m0: true, p0: true, r0: true, r1: true, r3: true, r4: true };
await db.preMarketRoutine.create({
  data: {
    date: new Date(),
    biasJson: JSON.stringify({ EURUSD: "bullish" }),
    preReleaseJson: JSON.stringify(preRelease),
    checksJson: JSON.stringify(checks),
  },
});
const routine = await db.preMarketRoutine.findFirst({
  where: { date: { gte: dayStart } },
  orderBy: { date: "desc" },
});
ok("preReleaseJson round-trips", JSON.parse(routine.preReleaseJson), preRelease);
ok("checksJson round-trips", JSON.parse(routine.checksJson), checks);

await db.$disconnect();
console.log(failures === 0 ? "\nALL PROOF CHECKS PASSED" : `\n${failures} proof check(s) FAILED`);
process.exit(failures === 0 ? 0 : 1);
