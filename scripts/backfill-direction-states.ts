// Backfill QmDirectionState from proxy events in QmEvent.
// Run: bun run scripts/backfill-direction-states.ts
//
// Requires DATABASE_URL in .env.local.
//
// Optimized: only processes events after the latest direction state for each
// currency, so re-runs are fast and don't re-process already-applied events.

import { db } from "../src/lib/db";
import { applyReleasesToDirectionStates } from "../src/lib/quant-macro/direction-state";

async function main() {
  console.log("[DIR-STATE] Loading proxy events from QmEvent...");

  // Find the latest direction state date per currency to skip already-processed events
  const latestStates = await db.qmDirectionState.findMany({
    orderBy: { changedAt: "desc" },
    select: { currency: true, changedAt: true },
  });
  const latestByCcy = new Map<string, Date>();
  for (const s of latestStates) {
    if (!latestByCcy.has(s.currency)) {
      latestByCcy.set(s.currency, s.changedAt);
    }
  }
  console.log("[DIR-STATE] Latest states:", Object.fromEntries(latestByCcy));

  // Fetch all high-importance proxy events with actuals, then filter per currency
  // so each currency only processes events after its own latest state date.
  // For currencies with no state yet (EUR, GBP, JPY, etc.), process all events.
  const allEvents = await db.qmEvent.findMany({
    where: {
      surpriseKind: "proxy" as const,
      importance: "high",
      actual: { not: null },
      forecastLast: { not: null },
    },
    orderBy: { releaseTsUtc: "asc" },
    select: {
      currency: true,
      event: true,
      importance: true,
      actual: true,
      releaseTsUtc: true,
    },
  });

  // Per-currency cutoff: only events after each currency's latest state.
  const events = allEvents.filter((ev) => {
    const cutoff = latestByCcy.get(ev.currency)?.getTime() ?? 0;
    return ev.releaseTsUtc.getTime() > cutoff;
  });

  console.log(`[DIR-STATE] Found ${events.length} proxy events after cutoff`);

  if (events.length === 0) {
    console.log("[DIR-STATE] Nothing to process.");
    process.exit(0);
  }

  const surprises = events.map((ev) => ({
    currency: ev.currency,
    event: ev.event,
    importance: ev.importance,
    actual: ev.actual,
    forecast: null,
    release_ts_utc: ev.releaseTsUtc.toISOString(),
    surpriseKind: "proxy" as const,
  }));

  const BATCH = 50;
  let totalApplied = 0;
  let totalChanged = 0;
  let totalSkipped = 0;

  for (let i = 0; i < surprises.length; i += BATCH) {
    const batch = surprises.slice(i, i + BATCH);
    const now = new Date();
    const result = await applyReleasesToDirectionStates(batch, now);
    totalApplied += result.applied;
    totalChanged += result.changed;
    totalSkipped += result.skipped;
    console.log(
      `[DIR-STATE] Batch ${Math.floor(i / BATCH) + 1}/${Math.ceil(surprises.length / BATCH)}: applied=${result.applied}, changed=${result.changed}, skipped=${result.skipped}`
    );
  }

  console.log(
    `[DIR-STATE] Done. applied=${totalApplied}, changed=${totalChanged}, skipped=${totalSkipped}`
  );
  process.exit(0);
}

main().catch((e) => {
  console.error("[DIR-STATE] Fatal:", e);
  process.exit(1);
});
