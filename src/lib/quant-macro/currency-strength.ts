// ─── Currency strength from stored daily bars ────────────────────────────────
//
// Strength = average signed move against the other G8 currencies over 1d and
// 1w, from stored QmPriceBar daily closes only (no paid screen). Pairs are the
// 28 G8 crosses in the FinancialJuice-style sense; in practice HUBB stores
// the four traded symbols (EURUSD=X, GBPUSD=X, AUDCHF=X) plus let the builder
// accept any pair map the caller provides. Missing pairs are simply absent
// from the average and reported via coverage — never invented.
//
// Sign convention: + means the currency strengthened versus the basket.
// For a pair BASE/QUOTE with return r (%), base strength contribution = +r,
// quote contribution = −r.

import { getPriceBars, type Bar } from "./price-bars";

export interface CurrencyStrengthRow {
  currency: string;
  /** Average signed move vs basket over 1 trading day (%). */
  change1dPct: number | null;
  /** Average signed move vs basket over 5 trading days (%). */
  change1wPct: number | null;
  /** Pairs that actually contributed. */
  coverage: number;
}

export interface PairMove {
  base: string;
  quote: string;
  /** % change over the window; null when unavailable. */
  pct: number | null;
}

function pctBetween(bars: Bar[], tradingDays: number): number | null {
  if (bars.length < tradingDays + 1) return null;
  const sorted = [...bars].sort((a, b) => a.tsUtc - b.tsUtc);
  const last = sorted[sorted.length - 1]!;
  const prev = sorted[sorted.length - 1 - tradingDays]!;
  if (!(prev.close > 0) || !Number.isFinite(last.close)) return null;
  return Math.round(((last.close / prev.close - 1) * 100) * 100) / 100;
}

/** Pure strength builder from a pair-move map. JP225 (an index) is ignored. */
export function computeCurrencyStrengthFromMoves(
  moves1d: PairMove[],
  moves1w: PairMove[]
): CurrencyStrengthRow[] {
  const currencies = new Set<string>();
  for (const m of [...moves1d, ...moves1w]) {
    currencies.add(m.base.toUpperCase());
    currencies.add(m.quote.toUpperCase());
  }
  const rows: CurrencyStrengthRow[] = [];
  for (const ccy of [...currencies].sort()) {
    const legs = (moves: PairMove[]) =>
      moves
        .filter((m) => (m.base.toUpperCase() === ccy || m.quote.toUpperCase() === ccy) && m.pct != null)
        .map((m) => (m.base.toUpperCase() === ccy ? m.pct! : -m.pct!));
    const d1 = legs(moves1d);
    const w1 = legs(moves1w);
    const avg = (xs: number[]) =>
      xs.length ? Math.round((xs.reduce((s, x) => s + x, 0) / xs.length) * 100) / 100 : null;
    rows.push({
      currency: ccy,
      change1dPct: avg(d1),
      change1wPct: avg(w1),
      coverage: Math.max(d1.length, w1.length),
    });
  }
  return rows.sort((a, b) => (b.change1wPct ?? -Infinity) - (a.change1wPct ?? -Infinity));
}

const STRENGTH_PAIRS: Array<{ base: string; quote: string; symbol: string }> = [
  { base: "EUR", quote: "USD", symbol: "EURUSD=X" },
  { base: "GBP", quote: "USD", symbol: "GBPUSD=X" },
  { base: "AUD", quote: "CHF", symbol: "AUDCHF=X" },
];

/**
 * Strength from stored bars. Coverage is honest: with only the three stored
 * FX symbols, AUD/CHF/EUR/GBP/USD get partial baskets and JPY/NZD/CAD have
 * no stored pair. The daily job syncs only the reaction pairs; extending the
 * symbol list is a deliberate, separate change (see price-bars PRICE_SYMBOLS).
 */
export async function getCurrencyStrengthFromBars(
  now: Date = new Date()
): Promise<CurrencyStrengthRow[]> {
  const from = new Date(now.getTime() - 30 * 86400000);
  const moves1d: PairMove[] = [];
  const moves1w: PairMove[] = [];
  for (const p of STRENGTH_PAIRS) {
    const bars = await getPriceBars(p.symbol, "1d", from, now, 60);
    moves1d.push({ base: p.base, quote: p.quote, pct: pctBetween(bars, 1) });
    moves1w.push({ base: p.base, quote: p.quote, pct: pctBetween(bars, 5) });
  }
  return computeCurrencyStrengthFromMoves(moves1d, moves1w);
}
