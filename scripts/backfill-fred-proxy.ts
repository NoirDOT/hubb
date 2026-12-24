// Backfill QmEvent with proxy actuals from FRED/ALFRED first-release data.
// Run: bun run scripts/backfill-fred-proxy.ts
//
// Requires DATABASE_URL and FRED_API_KEY in .env.local.
//
// The series list and logic live in src/lib/quant-macro/fred-proxy-backfill.ts,
// the same function the weekly and Saturday jobs call. Each series keeps its
// own release time in UTC.

import { runFredProxyBackfill } from "../src/lib/quant-macro/fred-proxy-backfill";

async function main() {
  console.log("[FRED-PROXY] Starting FRED first-release proxy backfill...");
  const { created } = await runFredProxyBackfill();
  console.log(`[FRED-PROXY] Done. Total created: ${created}`);
  process.exit(0);
}

main().catch((e) => {
  console.error("[FRED-PROXY] Fatal:", e);
  process.exit(1);
});
