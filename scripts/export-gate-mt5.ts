// Export the current advisor gate to a JSON file MT5 EAs can read locally.
// Run: bun run scripts/export-gate-mt5.ts [output-path]
// Path override: GATE_EXPORT_PATH env or argv[2]. Default: ./gate-export.json
// Requires DATABASE_URL (or DIRECT_URL) in .env.local.
// The hourly GitHub workflow (.github/workflows/gate-export.yml) does the
// same against production and commits gate-export.json to the repo.

import { writeGateExportFile } from "../src/lib/quant-macro/gate-export";

async function main() {
  const path = process.argv[2] || undefined;
  const { path: written, export: exp } = await writeGateExportFile(path);
  const windows = exp.event_risk_windows_utc.length;
  console.log(
    `[GATE-EXPORT] Wrote ${written}: market_closed=${exp.market_closed} surprise_kind=${exp.surprise_kind} ` +
      `decisions=${JSON.stringify(exp.decisions)} windows=${windows} pairs=${Object.keys(exp.pair_direction).join(",") || "none"}`
  );
  process.exit(0);
}

main().catch((e) => {
  console.error("[GATE-EXPORT] Fatal:", e);
  process.exit(1);
});
