// ─── Refresh sample JSON snapshots from the latest DB rows ─────────────────
// Called by .github/workflows/engines.yml after a daily engine run.
// Mirrors what the read endpoints return so the deployed app has fresh data
// even before the first DB-backed run.
//
// Usage:  bun run scripts/refresh-snapshots.ts

import { promises as fs } from "fs";
import path from "path";
import { db } from "../src/lib/db";
import { getMacroSnapshot } from "../src/lib/quant-macro/persist";
import {
  getFeatureEdgeResults,
  getFeatureComboResults,
} from "../src/lib/quant-macro/backtest-persist";
import { getAllArticles, getAllIdeas } from "../src/lib/quant-mind/persist";

const DATA_DIR = path.join(process.cwd(), "src", "data");

async function writeJson(name: string, payload: unknown) {
  const filePath = path.join(DATA_DIR, name);
  await fs.writeFile(filePath, JSON.stringify(payload, null, 2), "utf-8");
  console.log(`  ✓ wrote ${name} (${JSON.stringify(payload).length} bytes)`);
}

async function refreshMacroSnapshot() {
  console.log("\n— Macro snapshot —");
  const snap = await getMacroSnapshot();
  if (!snap) {
    console.log("  (no snapshot in DB — skipping)");
    return;
  }
  await writeJson("macro_data.json", snap);
}

async function refreshFeatureEdge() {
  console.log("\n— Feature-edge results —");
  const rows = await getFeatureEdgeResults();
  if (!rows) {
    console.log("  (no edge results in DB — skipping)");
    return;
  }
  await writeJson("feature_edge_results.json", rows);
}

async function refreshFeatureCombo() {
  console.log("\n— Feature-combo results —");
  const rows = await getFeatureComboResults();
  if (!rows) {
    console.log("  (no combo results in DB — skipping)");
    return;
  }
  await writeJson("feature_combo_results.json", rows);
}

async function refreshQuantMindArticles() {
  console.log("\n— Quant Mind articles —");
  const articles = await getAllArticles();
  if (!articles.length) {
    console.log("  (no articles in DB — skipping)");
    return;
  }
  await writeJson("quant_mind_articles.json", articles);
}

async function refreshQuantMindIdeas() {
  console.log("\n— Quant Mind ideas —");
  const ideas = await getAllIdeas();
  if (!ideas.length) {
    console.log("  (no ideas in DB — skipping)");
    return;
  }
  await writeJson("quant_mind_ideas.json", ideas);
}

(async () => {
  console.log("=".repeat(60));
  console.log("  Refresh sample JSON snapshots");
  console.log("=".repeat(60));

  try {
    await refreshMacroSnapshot();
    await refreshFeatureEdge();
    await refreshFeatureCombo();
    await refreshQuantMindArticles();
    await refreshQuantMindIdeas();
    console.log("\n✅ Done.");
  } catch (e: any) {
    console.error(`\n❌ Failed: ${e?.message || e}`);
    console.error(e?.stack);
    process.exitCode = 1;
  } finally {
    await db.$disconnect();
  }
})();
