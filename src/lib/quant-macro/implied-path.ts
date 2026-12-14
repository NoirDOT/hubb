// ─── Implied policy-path proxy (free, USD only) ──────────────────────────────
//
// The composite's monetary pillar historically scored the REALISED 3-month
// policy change. Markets trade the EXPECTED path, so this module derives a
// free proxy for the USD front end from CME 3-month SOFR futures settlements
// fetched through the same Yahoo chart endpoint the repo already uses
// (delayed quotes — sufficient for a daily macro bias, not for execution):
//
//   implied rate(contract) = 100 − settlement
//   expected 3m change     = implied(deferred) − implied(front)   (pp)
//
// Honest limits: USD only (SONIA/€STR futures history on Yahoo is sparse),
// front-contract rolls, unofficial endpoint (returns null on any failure —
// the engine then falls back to the realised path and says so). This is a
// labelled PROXY, not an OIS curve; a true OIS feed needs paid market data.

import { fetchYahooCandles } from "./yahoo-fetch";

const CONTRACT_MONTHS: Array<{ month: number; code: string }> = [
  { month: 3, code: "H" },
  { month: 6, code: "M" },
  { month: 9, code: "U" },
  { month: 12, code: "Z" },
];

/**
 * Next `count` CME 3M SOFR contract symbols (e.g. "SR3Z26.CME").
 * A contract is skipped once we are past mid-month in its contract month
 * (expiry is the third Wednesday, approximately).
 */
export function frontSofrContracts(today: Date, count = 3): string[] {
  const out: string[] = [];
  let year = today.getFullYear();
  let idx = CONTRACT_MONTHS.findIndex((c) => c.month >= today.getMonth() + 1);
  if (idx < 0) {
    idx = 0;
    year += 1;
  }
  let guard = 0;
  while (out.length < count && guard++ < 24) {
    const c = CONTRACT_MONTHS[idx]!;
    const isCurrentMonth = year === today.getFullYear() && c.month === today.getMonth() + 1;
    if (!(isCurrentMonth && today.getDate() > 14)) {
      out.push(`SR3${c.code}${String(year).slice(2)}.CME`);
    }
    idx++;
    if (idx >= CONTRACT_MONTHS.length) {
      idx = 0;
      year += 1;
    }
  }
  return out;
}

/** Futures price → implied % rate (settlements are 100 − rate). */
export function impliedRatesFromFutures(settlements: number[]): number[] {
  return settlements
    .filter((p) => Number.isFinite(p))
    .map((p) => Math.round((100 - p) * 1000) / 1000)
    .filter((r) => r > -1 && r < 15);
}

/** Expected policy change over the next ~3 months, deferred minus front (pp). */
export function expectedChange3m(impliedRatesPct: number[]): number | null {
  if (impliedRatesPct.length < 2) return null;
  const front = impliedRatesPct[0]!;
  const deferred = impliedRatesPct[1]!;
  return Math.round((deferred - front) * 1000) / 1000;
}

export interface ImpliedPathProxy {
  source: string;
  contracts: string[];
  implied_rates_pct: number[];
  expected_change_3m_pp: number | null;
  asof: string;
}

export async function fetchImpliedPathProxy(today: Date = new Date()): Promise<ImpliedPathProxy | null> {
  const contracts = frontSofrContracts(today, 3);
  const period1 = new Date(today.getTime() - 10 * 24 * 60 * 60 * 1000);
  const settlements: number[] = [];
  for (const symbol of contracts) {
    try {
      const candles = await fetchYahooCandles(symbol, { period1, period2: today, interval: "1d" });
      const last = candles[candles.length - 1];
      if (last && Number.isFinite(last.close)) {
        settlements.push(last.close);
      } else {
        console.warn(`  [IMPLIED] ${symbol}: no settlement — path proxy unavailable this run`);
        return null;
      }
    } catch {
      return null;
    }
  }
  const rates = impliedRatesFromFutures(settlements);
  const change = expectedChange3m(rates);
  if (change == null) return null;
  return {
    source: "CME 3M SOFR futures settlements via Yahoo (delayed) — proxy, not an OIS curve",
    contracts,
    implied_rates_pct: rates,
    expected_change_3m_pp: change,
    asof: today.toISOString().slice(0, 10),
  };
}
