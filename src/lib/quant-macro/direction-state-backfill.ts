// Direction-state backfill as a reusable function.
// Wraps the logic from scripts/backfill-direction-states.ts.

import { db } from "@/lib/db";
import { applyReleasesToDirectionStates } from "./direction-state";

export async function runDirectionStateBackfill(): Promise<{
  applied: number;
  changed: number;
  skipped: number;
}> {
  let totalApplied = 0;
  let totalChanged = 0;
  let totalSkipped = 0;

  // Find latest direction state per currency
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

  // Fetch all high-importance proxy events with actuals
  const allEvents = await db.qmEvent.findMany({
    where: {
      surpriseKind: "proxy",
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

  // Per-currency cutoff
  const events = allEvents.filter((ev) => {
    const cutoff = latestByCcy.get(ev.currency)?.getTime() ?? 0;
    return ev.releaseTsUtc.getTime() > cutoff;
  });

  if (events.length === 0) {
    return { applied: 0, changed: 0, skipped: 0 };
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
  for (let i = 0; i < surprises.length; i += BATCH) {
    const batch = surprises.slice(i, i + BATCH);
    const now = new Date();
    const result = await applyReleasesToDirectionStates(batch, now);
    totalApplied += result.applied;
    totalChanged += result.changed;
    totalSkipped += result.skipped;
  }

  return { applied: totalApplied, changed: totalChanged, skipped: totalSkipped };
}
