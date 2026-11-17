/**
 * scripts/backfill-rmultiple.js
 *
 * One-off backfill for trades that were imported before the fix in
 * src/app/api/edgelog/import/route.ts — that patch made new imports
 * compute rMultiple correctly, but doesn't touch rows already sitting in
 * the database. This does that, once.
 *
 * Same formula as computeRMultiple() in the import route (kept in sync by
 * hand since this is a standalone script, not a shared import):
 *   long:  (close − open) / (open − stop)
 *   short: (open − close) / (stop − open)
 *
 * Usage:
 *   node scripts/backfill-rmultiple.js
 *
 * Safe to run more than once — it only touches rows where rMultiple is
 * still null, so already-backfilled trades are left alone.
 */
const { PrismaClient } = require('@prisma/client');

const db = new PrismaClient();

function computeRMultiple(direction, openPrice, closePrice, sl) {
  if (closePrice === null || closePrice === undefined) return null;
  if (sl === null || sl === undefined) return null;
  const risk = direction === 'buy' ? openPrice - sl : sl - openPrice;
  if (risk <= 0) return null; // stop on the wrong side of entry — not a valid risk distance
  const move = direction === 'buy' ? closePrice - openPrice : openPrice - closePrice;
  return Number((move / risk).toFixed(2));
}

async function main() {
  const trades = await db.trade.findMany({
    where: { rMultiple: null },
    select: { id: true, ticket: true, direction: true, openPrice: true, closePrice: true, sl: true },
  });

  let updated = 0;
  let skippedStillOpen = 0;
  let skippedNoStop = 0;
  let skippedBadStop = 0;

  for (const t of trades) {
    if (t.closePrice === null) {
      skippedStillOpen++;
      continue;
    }
    if (t.sl === null) {
      skippedNoStop++;
      continue;
    }
    const r = computeRMultiple(t.direction, t.openPrice, t.closePrice, t.sl);
    if (r === null) {
      skippedBadStop++;
      continue;
    }
    await db.trade.update({ where: { id: t.id }, data: { rMultiple: r } });
    updated++;
  }

  console.log(`Backfilled rMultiple for ${updated} trade(s).`);
  if (skippedStillOpen) console.log(`  ${skippedStillOpen} skipped — still open (no close price yet).`);
  if (skippedNoStop) console.log(`  ${skippedNoStop} skipped — no stop-loss recorded (no defined risk to divide by).`);
  if (skippedBadStop) console.log(`  ${skippedBadStop} skipped — stop-loss was on the wrong side of entry (worth checking those tickets by hand).`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
