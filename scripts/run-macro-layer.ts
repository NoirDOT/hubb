// Run one macro layer job locally against the database in .env.local.
//
// Usage: bun run scripts/run-macro-layer.ts 30m|15m|daily|weekly
// Needs DATABASE_URL / DIRECT_URL and (for most jobs) FRED_API_KEY.

import { runMacroLayerJob, MACRO_LAYER_JOBS, type MacroLayerJob } from "../src/lib/quant-macro/macro-layer";

const arg = (process.argv[2] || "30m") as MacroLayerJob;
if (!MACRO_LAYER_JOBS.includes(arg)) {
  console.error(`Unknown job "${arg}". Use one of: ${MACRO_LAYER_JOBS.join(", ")}`);
  process.exit(1);
}

const result = await runMacroLayerJob(arg);
console.log(JSON.stringify(result, null, 2));
process.exit(0);
