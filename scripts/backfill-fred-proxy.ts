// Backfill proxy (rolling-mean) events from FRED first-release data.
// Run: bun run scripts/backfill-fred-proxy.ts
//
// Writes QmEvent rows with surpriseKind="proxy", source="fred-proxy" for
// USD/EUR/GBP/JPY CPI, unemployment, payrolls, core PCE, industrial
// production and jobless claims. Never overwrites consensus rows.
// Requires FRED_API_KEY and DATABASE_URL (or DIRECT_URL) in .env.local.
// The daily macro-layer job also runs this on Saturdays.

import { syncFredProxyEvents } from "../src/lib/quant-macro/fred-proxy-backfill";

async function main() {
  console.log("[FRED-PROXY] Syncing proxy events from FRED first-release series...");
  const result = await syncFredProxyEvents();
  for (const s of result.series) {
    console.log(
      `[FRED-PROXY] ${s.seriesId} ${s.currency} ${s.event}: fetched=${s.fetched} prints=${s.prints} created=${s.created} updated=${s.updated} skippedConsensus=${s.skippedConsensus} errors=${s.errors}`
    );
  }
  console.log(
    `[FRED-PROXY] Done. created=${result.created} updated=${result.updated} skippedConsensus=${result.skippedConsensus} errors=${result.errors}`
  );
  process.exit(0);
}

main().catch((e) => {
  console.error("[FRED-PROXY] Fatal:", e);
  process.exit(1);
});
