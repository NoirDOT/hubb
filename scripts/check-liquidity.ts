// ─── Check the free liquidity force ─────────────────────────────────────────
//
// Run:
//   set -a; . ./.env.local; set +a; npx --yes tsx@4 scripts/check-liquidity.ts

import { computeLiquidityForce } from "@/lib/quant-macro/liquidity";

async function main() {
  const lf = await computeLiquidityForce();
  if (!lf) {
    console.log("no liquidity data — check FRED_API_KEY");
    return;
  }
  console.log(JSON.stringify(lf, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
