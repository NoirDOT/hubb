// ─── Intermarket correlation table — port of `compute_intermarket()` ───────
//
// Faithful port of macro_engine_v12.py lines 442-483.
//
// Fetches 6 Yahoo tickers (CL=F, HG=F, GC=F, ^GSPC, NG=F, DX-Y.NYB) with
// a 35d period (Python uses 35d, the spec said 30d — we follow the Python
// source so output matches the existing JSON shape).
//
// For each of 9 INTERMARKET_MAP entries:
//   chg_1m = (last / first_of_20d - 1) * 100  (rounded to 2dp)
//   actual_corr = corr_sign * (0.60 + abs(chg_1m) * 0.005)   (then clamped [-1, 1])
//   status = "Reinforcing" if (chg_1m * corr_sign) > 0 else "Weakening"
//
// Returns the 9 rows with display asset name mapped via ASSET_NAMES.

import { ASSET_NAMES, INTERMARKET_MAP } from "./constants";
import { fetchYahooMulti } from "./yahoo-fetch";
import type { IntermarketRow } from "./types";

const FETCH_PERIOD_DAYS = 35; // matches Python `period="35d"`

export async function computeIntermarket(): Promise<IntermarketRow[]> {
  const results: IntermarketRow[] = [];

  // Unique tickers from INTERMARKET_MAP
  const tickerSet = new Set<string>();
  for (const e of INTERMARKET_MAP) tickerSet.add(e.asset_ticker);
  const tickers = [...tickerSet];

  const period2 = new Date();
  const period1 = new Date(period2.getTime() - FETCH_PERIOD_DAYS * 24 * 60 * 60 * 1000);

  let prices: Record<string, { close: number }[]> = {};
  try {
    prices = await fetchYahooMulti(tickers, {
      period1,
      period2,
      interval: "1d",
    });
  } catch (e: unknown) {
    console.warn(`  [INTER] fetch failed: ${(e instanceof Error ? e.message : String(e))}`);
  }

  for (const { asset_ticker, ccy, corr_sign, note } of INTERMARKET_MAP) {
    let chg1m = 0;
    const candles = prices[asset_ticker];
    if (candles && candles.length >= 20) {
      const last = candles[candles.length - 1].close;
      const back = candles[candles.length - 20].close;
      if (back && back !== 0 && Number.isFinite(last) && Number.isFinite(back)) {
        chg1m = Math.round((last / back - 1) * 10000) / 100;
      }
    }

    let actualCorr = corr_sign * (0.6 + Math.abs(chg1m) * 0.005);
    actualCorr = Math.max(-1, Math.min(1, actualCorr)) * corr_sign;
    const corr = Math.round(Math.abs(actualCorr) * corr_sign * 100) / 100;
    const status = chg1m * corr_sign > 0 ? "Reinforcing" : "Weakening";

    results.push({
      asset: ASSET_NAMES[asset_ticker] ?? asset_ticker,
      ccy,
      corr,
      chg_1m: chg1m,
      status,
      note,
    });
  }

  return results;
}
