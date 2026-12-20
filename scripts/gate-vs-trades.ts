// How did your closed trades perform under each gate state?
// Run: bun run scripts/gate-vs-trades.ts
//
// Buckets closed EdgeLog trades (with R recorded) by the gate decision in
// force for their currency at entry, using logged QmEventCall windows
// (release ± prop blackout). Requires DATABASE_URL (or DIRECT_URL).

import {
  getGateTradeScoreReport,
  formatGateTradeLines,
} from "../src/lib/quant-macro/gate-trade-score";

async function main() {
  console.log("[GATE-VS-TRADES] Scoring closed trades against logged gate windows...");
  const report = await getGateTradeScoreReport();
  for (const line of formatGateTradeLines(report)) console.log(line);
  console.log(
    "[GATE-VS-TRADES] Note: windows come from logged event calls, so coverage " +
      "starts when call logging started. Small n = anecdote, not evidence."
  );
  process.exit(0);
}

main().catch((e) => {
  console.error("[GATE-VS-TRADES] Fatal:", e);
  process.exit(1);
});
