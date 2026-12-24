// ─── Currency strength table ─────────────────────────────────────────────────
//
// One score per currency: the 1-day and 1-week move against the basket of
// other currencies. The score is the simple average of the pair moves that
// involve that currency. Positive = stronger against the basket.
//
// Pure: no DB read and no network. The caller passes the latest 1-day and 1-week
// price changes (in percent) keyed by pair symbol.
//
// 8 currencies: USD, EUR, JPY, GBP, CHF, CAD, AUD, NZD.
// 28 pairs are tracked; this module uses linkedPairs() from reaction-scores
// to know which pairs belong to each currency.

import { linkedPairs } from "./reaction-scores";

const CURRENCIES = ["USD", "EUR", "JPY", "GBP", "CHF", "CAD", "AUD", "NZD"] as const;

/** Strength score per currency: -1 to +1. Positive = stronger against the basket. */
export interface CurrencyStrength {
  /** Currency code. */
  currency: string;
  /** 1-day change in %, rounded to 2 decimals. */
  change1dPct: number;
  /** 1-week change in %, rounded to 2 decimals. */
  change1wPct: number;
}

/** Compute strength from 1-day and 1-week change maps, keyed by pair symbol.
 * Changes in percent, or null when no data.
 */
export function computeCurrencyStrength(
  changes1d: Map<string, number | null>,
  changes1w: Map<string, number | null>
): CurrencyStrength[] {
  const out: CurrencyStrength[] = [];

  for (const ccy of CURRENCIES) {
    const pairs = linkedPairs(ccy);
    if (pairs.length === 0) {
      out.push({
        currency: ccy,
        change1dPct: 0,
        change1wPct: 0,
      });
      continue;
    }

    let sum1d = 0;
    let n1d = 0;
    let sum1w = 0;
    let n1w = 0;

    for (const pair of pairs) {
      const change1d = changes1d.get(pair);
      const change1w = changes1w.get(pair);

      if (change1d != null && Number.isFinite(change1d)) {
        // The pair move: positive means the pair went up. If our ccy is the base,
        // that means our ccy strengthened. If our ccy is the quote, our ccy weakened.
        // For our pairs: USD is quote in EURUSD/GBPUSD, so EUR/GBP strengthening = USD weakening.
        // AUDCHF: AUD is base, CHF is quote.
        // JP225 is not a currency pair; skip.
        if (pair === "JP225") continue;

        // Determine sign: positive when our ccy strengthened.
        // EURUSD pair: ccy=EUR is base => positive change means EUR strengthened => sign = +1
        // EURUSD pair: ccy=USD is quote => positive change means USD weakened => sign = -1
        // GBPUSD pair: ccy=GBP is base => positive change means GBP strengthened => sign = +1
        // GBPUSD pair: ccy=USD is quote => positive change means USD weakened => sign = -1
        // AUDCHF pair: ccy=AUD is base => positive change means AUD strengthened => sign = +1
        // AUDCHF pair: ccy=CHF is quote => positive change means CHF weakened (AUD strengthened) => sign = +1 for AUD, -1 for CHF
        // CAD: linkedPairs("CAD") returns [] currently, so we won't get here for CAD pairs.

        // For now, the simplest rule: if pair ends with our ccy, it's the quote => sign = -1
        // If pair starts with our ccy, it's the base => sign = +1
        const ccyIsBase = pair.startsWith(ccy);
        const sign = ccyIsBase ? 1 : -1;

        sum1d += sign * change1d;
        n1d++;
      }
      if (change1w != null && Number.isFinite(change1w)) {
        if (pair === "JP225") continue;
        const ccyIsBase = pair.startsWith(ccy);
        const sign = ccyIsBase ? 1 : -1;
        sum1w += sign * change1w;
        n1w++;
      }
    }

    const change1dPct = n1d > 0 ? Math.round((sum1d / n1d) * 100) / 100 : 0;
    const change1wPct = n1w > 0 ? Math.round((sum1w / n1w) * 100) / 100 : 0;

    out.push({
      currency: ccy,
      change1dPct,
      change1wPct,
    });
  }

  return out.sort((a, b) => b.change1wPct - a.change1wPct);
}
