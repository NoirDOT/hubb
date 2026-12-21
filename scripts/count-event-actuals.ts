// Proof that release actuals are being captured: QmEvent counts by surprise
// kind, how many have actuals, and the most recent actuals with provenance.
// Run: bun run scripts/count-event-actuals.ts
// Requires DATABASE_URL (or DIRECT_URL) in .env.local.
// If consensus actuals stay at 0 across a week with releases, the 15m job /
// calendar feed capture is broken — check the Actions runs and Discord gaps.

import { db } from "../src/lib/db";

async function main() {
  console.log("[ACTUALS] QmEvent counts by surprise kind:");
  for (const kind of ["consensus", "proxy", "none"]) {
    const total = await db.qmEvent.count({ where: { surpriseKind: kind } });
    const withActual = await db.qmEvent.count({
      where: { surpriseKind: kind, actual: { not: null } },
    });
    const latest = await db.qmEvent.findFirst({
      where: { surpriseKind: kind, actual: { not: null } },
      orderBy: { releaseTsUtc: "desc" },
      select: { releaseTsUtc: true },
    });
    console.log(
      `  ${kind}: total=${total} withActual=${withActual}` +
        (latest ? ` latestActualRelease=${latest.releaseTsUtc.toISOString().slice(0, 16)}Z` : "")
    );
  }

  const recent = await db.qmEvent.findMany({
    where: { actual: { not: null } },
    orderBy: { releaseTsUtc: "desc" },
    take: 10,
    select: {
      currency: true,
      event: true,
      releaseTsUtc: true,
      forecastLast: true,
      actual: true,
      surpriseKind: true,
      source: true,
      lastSeenAt: true,
    },
  });
  console.log("[ACTUALS] Most recent events with actuals:");
  if (recent.length === 0) {
    console.log("  (none)");
  }
  for (const r of recent) {
    console.log(
      `  ${r.releaseTsUtc.toISOString().slice(0, 16)}Z ${r.currency} ${r.event} ` +
        `forecast=${r.forecastLast ?? "-"} actual=${r.actual} kind=${r.surpriseKind} source=${r.source}`
    );
  }
  process.exit(0);
}

main().catch((e) => {
  console.error("[ACTUALS] Fatal:", e);
  process.exit(1);
});
