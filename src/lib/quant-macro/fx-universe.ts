// ─── FX universe: the 28 G8 crosses (majors + minors, no exotics) ───────────
//
// G8 currencies: USD, EUR, GBP, JPY, AUD, NZD, CAD, CHF. Every unordered pair
// of them is a major (vs USD) or a minor (everything else): 7 + 21 = 28
// crosses. Exotics (USD/TRY, USD/ZAR, USD/MXN, ...) are deliberately excluded:
// thin liquidity, unreliable free data, and not part of the macro model set.
//
// Yahoo carries each cross as `BASEQUOTE=X` (verified live for a sample of
// majors and minors). This module is the single source of truth consumed by
// bar sync, driver attribution, currency strength, event reactions, relative
// value (via constants.MAJOR_PAIRS) and the guided best-pair pool.
//
// The traded core stays EURUSD / GBPUSD / AUDCHF (plus the JP225 index):
// opening the *measurement* universe to 28 crosses does not force entries —
// the gate and journal rules still decide what is tradeable.

export const G8_CURRENCIES = ["USD", "EUR", "GBP", "JPY", "AUD", "NZD", "CAD", "CHF"] as const;

export interface FxPairDef {
  /** Canonical pair code, e.g. "EURUSD", "USDJPY", "AUDCHF". */
  pair: string;
  base: string;
  quote: string;
  /** Yahoo symbol, e.g. "EURUSD=X". */
  symbol: string;
}

const PAIR_CODES: Array<[string, string]> = [
  // Majors (vs USD)
  ["EUR", "USD"], ["GBP", "USD"], ["AUD", "USD"], ["NZD", "USD"],
  ["USD", "JPY"], ["USD", "CAD"], ["USD", "CHF"],
  // Minors
  ["EUR", "GBP"], ["EUR", "AUD"], ["EUR", "CAD"], ["EUR", "NZD"], ["EUR", "CHF"], ["EUR", "JPY"],
  ["GBP", "AUD"], ["GBP", "CAD"], ["GBP", "NZD"], ["GBP", "CHF"], ["GBP", "JPY"],
  ["AUD", "CAD"], ["AUD", "NZD"], ["AUD", "CHF"], ["AUD", "JPY"],
  ["NZD", "CAD"], ["NZD", "CHF"], ["NZD", "JPY"],
  ["CAD", "CHF"], ["CAD", "JPY"],
  ["CHF", "JPY"],
];

export const FX_PAIRS: FxPairDef[] = PAIR_CODES.map(([base, quote]) => ({
  pair: `${base}${quote}`,
  base,
  quote,
  symbol: `${base}${quote}=X`,
}));

export const FX_SYMBOLS: string[] = FX_PAIRS.map((p) => p.symbol);

/** The FX pairs the user actually trades; JP225 (^N225) is an index, not a cross. */
export const CORE_FX_PAIRS = ["EURUSD", "GBPUSD", "AUDCHF"] as const;

const byCode = new Map(FX_PAIRS.map((p) => [p.pair, p]));

export function isFxPair(code: string): boolean {
  return byCode.has(code.toUpperCase().replace("/", ""));
}

export function getFxPair(code: string): FxPairDef | null {
  return byCode.get(code.toUpperCase().replace("/", "")) ?? null;
}

/** Split a canonical pair code into legs; null for non-G8 or malformed codes. */
export function splitPair(code: string): { base: string; quote: string } | null {
  const def = getFxPair(code);
  return def ? { base: def.base, quote: def.quote } : null;
}
