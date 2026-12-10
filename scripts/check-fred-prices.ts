// ─── Check the free FRED price backup ───────────────────────────────────────
//
// Prints, for every ticker the engine asks Yahoo for, how many daily closes
// the free backup can give. Run:
//   set -a; . ./.env.local; set +a; npx --yes tsx@4 scripts/check-fred-prices.ts

import { fetchFredCandles, FRED_PRICE_PROXY } from "@/lib/quant-macro/fred-prices";
import { fetchYahooCandles } from "@/lib/quant-macro/yahoo-fetch";

async function main() {
  const end = new Date();
  const start = new Date(end.getTime() - 130 * 86400_000);

  console.log("ticker      days  last close   series");
  for (const ticker of Object.keys(FRED_PRICE_PROXY)) {
    const c = await fetchFredCandles(ticker, start, end);
    const last = c.length ? c[c.length - 1].close.toFixed(4) : "-";
    console.log(
      `${ticker.padEnd(11)} ${String(c.length).padStart(4)}  ${last.padStart(10)}   ${FRED_PRICE_PROXY[ticker].series}`
    );
  }

  // End-to-end: the engine's own call path, so the Yahoo → FRED fallback runs.
  const mom = await fetchYahooCandles("FXE", { period1: start, period2: end, interval: "1d" });
  console.log(`\nend-to-end FXE: ${mom.length} candles`);
  if (mom.length > 61) {
    const last = mom[mom.length - 1].close;
    const r20 = last / mom[mom.length - 21].close - 1;
    const r60 = last / mom[mom.length - 61].close - 1;
    const score = Math.max(-1, Math.min(1, (r20 * 0.5 + r60 * 0.5) / 0.03));
    console.log(
      `momentum from free data: r20=${(r20 * 100).toFixed(2)}% r60=${(r60 * 100).toFixed(2)}% score=${score.toFixed(3)}`
    );
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
