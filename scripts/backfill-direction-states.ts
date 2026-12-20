// Replay stored QmEvent prints into per-currency direction states.
// Run: bun run scripts/backfill-direction-states.ts
//
// Processes consensus and proxy prints under their own surpriseKind,
// per currency, in release order. Incremental: events covered by an
// existing state are not re-applied. Requires DATABASE_URL (or DIRECT_URL).
// The daily macro-layer job runs this on every daily run.

import { backfillDirectionStates } from "../src/lib/quant-macro/direction-state-backfill";

async function main() {
  console.log("[STATE-BACKFILL] Replaying stored prints into direction states...");
  const result = await backfillDirectionStates();
  for (const [ccy, row] of Object.entries(result.byCurrency)) {
    console.log(
      `[STATE-BACKFILL] ${ccy}: applied=${row.applied} changed=${row.changed} skipped=${row.skipped}`
    );
  }
  console.log(
    `[STATE-BACKFILL] Done. scanned=${result.scanned} applied=${result.applied} changed=${result.changed} skipped=${result.skipped}`
  );
  process.exit(0);
}

main().catch((e) => {
  console.error("[STATE-BACKFILL] Fatal:", e);
  process.exit(1);
});
