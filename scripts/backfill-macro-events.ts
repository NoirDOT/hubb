// Backfill QmMacroEvent from QmMacroSnapshotHistory payloads.
// Run: bun run scripts/backfill-macro-events.ts
//
// Requires DATABASE_URL (or DIRECT_URL) in .env.local.

import { backfillMacroEventsFromHistory } from "../src/lib/quant-macro/event-store";

async function main() {
  console.log("[BACKFILL] Starting macro event backfill from QmMacroSnapshotHistory...");
  const result = await backfillMacroEventsFromHistory();
  console.log(
    `[BACKFILL] Done. rows scanned: ${result.rowsScanned}, events processed: ${result.eventsProcessed}, errors: ${result.errors}`
  );
  process.exit(0);
}

main().catch((e) => {
  console.error("[BACKFILL] Fatal:", e);
  process.exit(1);
});