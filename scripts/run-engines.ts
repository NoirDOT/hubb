// ─── Standalone engine runner ───────────────────────────────────────────────
// Bypasses the Next.js dev server. Runs the ported engines directly via bun
// so we don't fight with Turbopack compile + dev server memory limits.
//
// Usage:  bun run scripts/run-engines.ts [macro|mind|edge|combo|all]

import { runMacroPipeline } from "../src/lib/quant-macro/engine";
import { runFeatureEdgeBacktest } from "../src/lib/quant-macro/backtest-edge";
import { runFeatureComboBacktest } from "../src/lib/quant-macro/backtest-combo";
import { crawlSources, extractAllIdeas, runFullPipeline } from "../src/lib/quant-mind/engine";
import { getAllArticles } from "../src/lib/quant-mind/persist";

const which = process.argv[2] || "all";

async function runMacro() {
  console.log("\n" + "=".repeat(60));
  console.log("  MACRO PIPELINE");
  console.log("=".repeat(60));
  try {
    const r = await runMacroPipeline();
    console.log(`\n✅ Macro OK | regime=${r.payload.regime?.regime_label} | runId=${r.runId}`);
    console.log(`   News: ${r.payload.news?.length ?? 0} | Calendar: ${r.payload.calendar?.length ?? 0}`);
  } catch (e: any) {
    console.error(`\n❌ Macro FAILED: ${e?.message || e}`);
    console.error(e?.stack);
  }
}

async function runMind() {
  console.log("\n" + "=".repeat(60));
  console.log("  QUANT MIND PIPELINE");
  console.log("=".repeat(60));
  try {
    const r = await runFullPipeline();
    console.log(`\n✅ Mind OK | articles=${r.articles.length} | ideas=${r.ideas.length}`);
  } catch (e: any) {
    console.error(`\n❌ Mind FAILED: ${e?.message || e}`);
    console.error(e?.stack);
  }
}

async function runEdge() {
  console.log("\n" + "=".repeat(60));
  console.log("  FEATURE EDGE BACKTEST");
  console.log("=".repeat(60));
  try {
    const r = await runFeatureEdgeBacktest();
    console.log(`\n✅ Edge OK | features=${(r as any)?.results?.length ?? "?"}`);
  } catch (e: any) {
    console.error(`\n❌ Edge FAILED: ${e?.message || e}`);
    console.error(e?.stack);
  }
}

async function runCombo() {
  console.log("\n" + "=".repeat(60));
  console.log("  FEATURE COMBO BACKTEST");
  console.log("=".repeat(60));
  try {
    const r = await runFeatureComboBacktest();
    console.log(`\n✅ Combo OK | combos=${(r as any)?.results?.length ?? "?"}`);
  } catch (e: any) {
    console.error(`\n❌ Combo FAILED: ${e?.message || e}`);
    console.error(e?.stack);
  }
}

(async () => {
  switch (which) {
    case "macro": await runMacro(); break;
    case "mind": await runMind(); break;
    case "edge": await runEdge(); break;
    case "combo": await runCombo(); break;
    case "all":
    default:
      await runMacro();
      await runEdge();
      await runCombo();
      await runMind();
      break;
  }
  process.exit(0);
})();
