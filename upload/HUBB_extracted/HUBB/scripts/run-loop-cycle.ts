/**
 * CLI entry point for running a single Quant Loop cycle.
 *
 * Usage: bun run loop:run
 *
 * Can also pass options via env vars:
 *   DRY_RUN=1               — run in dry-run mode (no backtest, no DB writes)
 *   REGIME=RISK_ON          — override the regime label
 *   TARGET_FAMILY=momentum  — target a specific mechanism family
 */
import { runCycle } from "../src/lib/quant-loop/orchestrator";
import type { CycleInput } from "../src/lib/quant-loop/types";

async function main() {
  const input: CycleInput = {
    regimeLabel: process.env.REGIME as any || undefined,
    targetArchetype: process.env.TARGET_FAMILY || undefined,
    epochHoldoutActive: process.env.EPOCH_HOLDOUT === "1",
    dryRun: process.env.DRY_RUN === "1",
  };

  console.log("[loop:run] Starting Quant Loop cycle...");
  console.log("[loop:run] Input:", JSON.stringify(input, null, 2));

  try {
    const result = await runCycle(input);
    console.log("[loop:run] Cycle completed successfully:");
    console.log(JSON.stringify(result, null, 2));
  } catch (err: any) {
    console.error("[loop:run] Cycle failed:", err?.message ?? err);
    process.exit(1);
  }
}

main();
