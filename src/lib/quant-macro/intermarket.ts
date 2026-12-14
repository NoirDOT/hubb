// ─── Intermarket correlation table — REAL Pearson correlations ─────────────
//
// Replaces the old fabricated formula
//   corr = corr_sign * (0.60 + |chg_1m| * 0.005)
// which was not a correlation at all: its magnitude grew with how far the
// asset had moved, regardless of whether the currency followed.
//
// Now, for each INTERMARKET_MAP entry:
//   - fetch ~60 trading days of daily closes for the asset and for a
//     currency-strength proxy (see CCY_PROXY below),
//   - build date-aligned daily log-returns for both series,
//   - corr = Pearson(asset returns, currency-strength returns),
//   - chg_1m = the asset's 20-session % change (unchanged definition),
//   - status = "Reinforcing" when the actual correlation has the expected
//     sign (corr_sign) and |corr| >= 0.20, "Weakening" when it has the
//     opposite sign, "Unclear" when |corr| < 0.20 or data is insufficient.
//
// Currency-strength proxies are spot FX rates shaped so "up = currency
// stronger": USDJPY/USDCAD/USDCHF/USDNOK are inverted.

import { ASSET_NAMES, INTERMARKET_MAP } from "./constants";
import { pearsonCorrelation } from "./intermarket-correlation";
import { fetchYahooMulti } from "./yahoo-fetch";
import type { MarketCandle } from "./yahoo-fetch";
import type { IntermarketRow } from "./types";

const FETCH_PERIOD_DAYS = 60;
const MIN_ALIGNED_PAIRS = 15;

/** Spot proxy per currency, shaped so a rise means that currency strengthened. */
export const CCY_PROXY: Record<string, { ticker: string; invert: boolean }> = {
  USD: { ticker: "DX-Y.NYB", invert: false },
  EUR: { ticker: "EURUSD=X", invert: false },
  GBP: { ticker: "GBPUSD=X", invert: false },
  JPY: { ticker: "USDJPY=X", invert: true },
  AUD: { ticker: "AUDUSD=X", invert: false },
  CAD: { ticker: "USDCAD=X", invert: true },
  NZD: { ticker: "NZDUSD=X", invert: false },
  CHF: { ticker: "USDCHF=X", invert: true },
  NOK: { ticker: "USDNOK=X", invert: true },
};

function dateKey(unixSec: number): string {
  return new Date(unixSec * 1000).toISOString().slice(0, 10);
}

/** Daily log-returns keyed by the date of the later close. */
export function returnsByDate(candles: MarketCandle[]): Map<string, number> {
  const out = new Map<string, number>();
  for (let i = 1; i < candles.length; i++) {
    const prev = candles[i - 1].close;
    const curr = candles[i].close;
    if (prev > 0 && curr > 0 && Number.isFinite(prev) && Number.isFinite(curr)) {
      out.set(dateKey(candles[i].timestamp), Math.log(curr / prev));
    }
  }
  return out;
}

/**
 * Real Pearson correlation of two return series aligned on common dates.
 * Returns { corr, n } with corr = 0 when fewer than MIN_ALIGNED_PAIRS overlap.
 * Exported for tests (scripts/check-quant-macro-v2.ts).
 */
export function alignedCorrelation(
  a: Map<string, number>,
  b: Map<string, number>,
): { corr: number; n: number } {
  const dates = Array.from(a.keys()).filter((d) => b.has(d)).sort();
  if (dates.length < MIN_ALIGNED_PAIRS) return { corr: 0, n: dates.length };
  const av = dates.map((d) => a.get(d) as number);
  const bv = dates.map((d) => b.get(d) as number);
  return { corr: pearsonCorrelation(av, bv), n: dates.length };
}

export async function computeIntermarket(): Promise<IntermarketRow[]> {
  const tickerSet = new Set<string>();
  for (const e of INTERMARKET_MAP) {
    tickerSet.add(e.asset_ticker);
    const proxy = CCY_PROXY[e.ccy];
    if (proxy) tickerSet.add(proxy.ticker);
  }
  const tickers = [...tickerSet];

  const period2 = new Date();
  const period1 = new Date(period2.getTime() - FETCH_PERIOD_DAYS * 24 * 60 * 60 * 1000);

  let prices: Record<string, MarketCandle[]> = {};
  try {
    prices = await fetchYahooMulti(tickers, {
      period1,
      period2,
      interval: "1d",
    });
  } catch (e: unknown) {
    console.warn(`  [INTER] fetch failed: ${(e instanceof Error ? e.message : String(e))}`);
  }

  const returnsCache = new Map<string, Map<string, number>>();
  const returnsFor = (ticker: string): Map<string, number> => {
    let r = returnsCache.get(ticker);
    if (!r) {
      r = returnsByDate(prices[ticker] ?? []);
      returnsCache.set(ticker, r);
    }
    return r;
  };

  return INTERMARKET_MAP.map(({ asset_ticker, ccy, corr_sign, note }) => {
    const candles = prices[asset_ticker] ?? [];
    let chg1m = 0;
    if (candles.length >= 20) {
      const last = candles[candles.length - 1].close;
      const back = candles[candles.length - 20].close;
      if (back && back !== 0 && Number.isFinite(last) && Number.isFinite(back)) {
        chg1m = Math.round((last / back - 1) * 10000) / 100;
      }
    }

    const proxy = CCY_PROXY[ccy];
    let corr = 0;
    let n = 0;
    if (proxy) {
      const assetReturns = returnsFor(asset_ticker);
      const proxyReturnsRaw = returnsFor(proxy.ticker);
      const ccyStrength = new Map<string, number>();
      for (const [d, v] of proxyReturnsRaw) {
        ccyStrength.set(d, proxy.invert ? -v : v);
      }
      const aligned = alignedCorrelation(assetReturns, ccyStrength);
      corr = aligned.corr;
      n = aligned.n;
    }

    const status =
      n < MIN_ALIGNED_PAIRS || Math.abs(corr) < 0.2
        ? "Unclear"
        : Math.sign(corr) === Math.sign(corr_sign)
          ? "Reinforcing"
          : "Weakening";

    return {
      asset: ASSET_NAMES[asset_ticker] ?? asset_ticker,
      ccy,
      corr: Math.round(corr * 100) / 100,
      chg_1m: chg1m,
      status,
      note: n < MIN_ALIGNED_PAIRS ? `${note} (only ${n} overlapping sessions — correlation not scored)` : note,
    };
  });
}
