// Checks for sector-rotation pure helpers.
// Run: bun run scripts/check-sector-rotation.ts

import { pctChange, label, relativeGap } from "../src/lib/quant-macro/sector-rotation";

let failures = 0;
function check(name: string, cond: boolean, detail = "") {
  if (cond) console.log(`ok   ${name}`);
  else { failures++; console.error(`FAIL ${name} ${detail}`); }
}

function main() {
  const bars = Array.from({ length: 300 }, (_, i) => ({ date: `2026-01-${String((i % 28) + 1).padStart(2, "0")}`, close: 100 + i }));
  // pctChange 1D
  const r1 = pctChange(bars, 1);
  check("pctChange 1D positive", r1 != null && r1 > 0, String(r1));
  check("pctChange null on tiny", pctChange([{ date: "a", close: 1 }], 1) === null);
  // label cases
  check("label Leading", label(5, 3) === "Leading");
  check("label Emerging", label(5, -3) === "Emerging");
  check("label Cooling", label(-5, 3) === "Cooling");
  check("label Lagging", label(-5, -3) === "Lagging");
  check("label null -> Lagging", label(null, null) === "Lagging");
  // relativeGap
  check("relativeGap", relativeGap(10, 4) === 6);
  check("relativeGap null", relativeGap(null, 4) === null);

  if (failures > 0) { console.error(`\n${failures} failure(s)`); process.exit(1); }
  else console.log("\nAll sector-rotation checks passed");
}

main();
