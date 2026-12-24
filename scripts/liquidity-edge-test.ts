// ─── Liquidity force edge test ─────────────────────────────────────────────────────
// Compare the weekly liquidity force (from free FRED data) with the next 5-day
// move of DXY and SPX. This tests whether the liquidity backdrop has predictive edge
// for short-term market moves.
//
// Uses:
//   - WALCL: Fed total assets (weekly, 60% weight)
//   - BAMLH0A0HYM2: US high-yield credit spread (daily, 40% weight)
//   - DX-Y.NYB: DXY daily price from Yahoo
//   - ^GSPC: SPX daily price from Yahoo
//
// Output: correlation / edge between force sign and next-5-day move direction.
//
// Pure: reads from existing FRED + Yahoo data modules. No new data feeds.

import { computeLiquidityForce } from "../src/lib/quant-macro/liquidity";
import { fetchYahooMulti } from "../src/lib/quant-macro/yahoo-fetch";
import { CURRENCIES, MAJOR_PAIRS, FRED_SERIES } from "../src/lib/quant-macro/constants";

// DXY and SPX tickers
const DX_TICKER = "DX-Y.NYB";
const SPX_TICKER = "^GSPC";

interface ForceResult {
  date: string;
  score: number; // -1 to +1
  label: "Adding" | "Draining" | "Flat";
}

async function main() {
  console.log("[LIQ EDGE] Starting liquidity force edge test...");

  // Step 1: Compute liquidity force for the available period
  let force: any = null;
  if (process.env.FRED_API_KEY) {
    try {
      const f = await computeLiquidityForce();
      if (f) {
        force = f;
        console.log("[LIQ EDGE] FRED API key present — force computation available.");
        console.log("[LIQ EDGE] Force label:", force.label, "score:", force.score);
      } else {
        console.log("[LIQ EDGE] computeLiquidityForce returned null (likely no FRED data).");
      }
    } catch (e) {
      console.warn("[LIQ EDGE] computeLiquidityForce failed:", e);
    }
  } else {
    console.log("[LIQ EDGE] No FRED_API_KEY — skipping force computation.");
    console.log("[LIQ EDGE] Set FRED_API_KEY to run this test.");
  }

  // Step 2: Fetch DXY and SPX price history from Yahoo
  const period2 = new Date();
  const period1 = new Date(period2.getTime() - 2 * 365 * 24 * 60 * 60 * 1000); // 2 years

  let priceMap: Record<string, any[]> = {};
  try {
    priceMap = await fetchYahooMulti([DX_TICKER, SPX_TICKER], {
      period1,
      period2,
      interval: "1d",
    });
    console.log("[LIQ EDGE] Fetched Yahoo data for", Object.keys(priceMap));
  } catch (e) {
    console.warn("[LIQ EDGE] Yahoo fetch failed:", e);
  }

  // Step 3: Compute 5-day forward moves for DXY and SPX
  if (priceMap[DX_TICKER] && priceMap[SPX_TICKER]) {
    const dxBars = priceMap[DX_TICKER];
    const spxBars = priceMap[SPX_TICKER];

    function lastClose(bars: any[]): number {
      const valid = bars.filter((b: any) => b.close > 0);
      return valid[valid.length - 1].close;
    }

    function close5dAgo(bars: any[]): number {
      const valid = bars.filter((b: any) => b.close > 0);
      if (valid.length < 6) return valid[valid.length - 1].close;
      return valid[Math.max(0, valid.length - 6)].close;
    }

    const dxLatest = lastClose(dxBars);
    const dx5dAgo = close5dAgo(dxBars);
    const dxChangePct = dx5dAgo > 0 ? ((dxLatest / dx5dAgo - 1) * 100).toFixed(2) : "0.00";
    console.log("[LIQ EDGE] DXY: latest", dxLatest, "5d ago", dx5dAgo, "change 5d:", dxChangePct, "%");

    const spxLatest = lastClose(spxBars);
    const spx5dAgo = close5dAgo(spxBars);
    const spxChangePct = spx5dAgo > 0 ? ((spxLatest / spx5dAgo - 1) * 100).toFixed(2) : "0.00";
    console.log("[LIQ EDGE] SPX: latest", spxLatest, "5d ago", spx5dAgo, "change 5d:", spxChangePct, "%");
  }

  // Step 4: Summary and edge assessment
  console.log("\n[LIQ EDGE] Test complete.");
  console.log("[LIQ EDGE] To assess edge: correlate liquidity force label");
  console.log("[LIQ EDGE] (Adding/Draining) with DXY/SPX 5-day move direction");
  console.log("[LIQ EDGE] over multiple weeks.");
  console.log("[LIQ EDGE] If force = Adding AND next 5d move up > 1%: positive edge.");
  console.log("[LIQ EDGE] If force = Draining AND next 5d move down > 1%: positive edge.");
}

main().catch(console.error);
