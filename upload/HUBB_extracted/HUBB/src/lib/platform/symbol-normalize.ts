// ─────────────────────────────────────────────────────────────────────────────
// symbol-normalize.ts — canonical symbol normalization across data sources.
//
// The Hub's Confluence Engine joins signals from 3 independent sources that
// each use different ticker conventions:
//   • ICT scanner    → Yahoo tickers: "EURUSD=X", "BTC-USD", "GC=F", "^GSPC"
//   • Macro best_pairs → "LONG USD/JPY", "SHORT XAU/USD" (bias-prefixed pair)
//   • Market quotes   → friendly keys: "EURUSD", "XAUUSD", "BTCUSD", "US500"
//
// This module normalizes every variation to a single canonical key like
// "EURUSD", "XAUUSD", "BTCUSD", "US500", plus an asset-class tag so the
// confluence engine can also match at the asset-class level (QM ideas are
// thematic — they carry asset_classes, not specific symbols).
// ─────────────────────────────────────────────────────────────────────────────

export type AssetClass = "forex" | "index" | "metal" | "commodity" | "crypto";

export interface NormalizedSymbol {
  canonical: string; // e.g. "EURUSD", "XAUUSD", "BTCUSD", "US500"
  display: string; // e.g. "EUR/USD", "Gold", "BTC/USD", "S&P 500"
  assetClass: AssetClass;
  /** Base currency (for regime-alignment checks). Null for non-FX. */
  baseCcy: string | null; // e.g. "EUR" for EURUSD
  /** Quote currency (for regime-alignment checks). Null for non-FX. */
  quoteCcy: string | null; // e.g. "USD" for EURUSD
}

// ── Master catalogue ────────────────────────────────────────────────────────
// Every instrument we know how to normalize. The `aliases` array lists every
// form this symbol can appear as across the 3 sources (Yahoo ticker, pair
// form, friendly key, etc.). Order matters only for display preference.

interface CatalogEntry {
  canonical: string;
  display: string;
  assetClass: AssetClass;
  baseCcy: string | null;
  quoteCcy: string | null;
  aliases: string[]; // lowercase — matched case-insensitively
}

const CATALOG: CatalogEntry[] = [
  // ── Forex majors ──
  { canonical: "EURUSD", display: "EUR/USD", assetClass: "forex", baseCcy: "EUR", quoteCcy: "USD", aliases: ["eurusd", "eurusd=x", "eur/usd", "eur"] },
  { canonical: "GBPUSD", display: "GBP/USD", assetClass: "forex", baseCcy: "GBP", quoteCcy: "USD", aliases: ["gbpusd", "gbpusd=x", "gbp/usd", "gbp"] },
  { canonical: "USDJPY", display: "USD/JPY", assetClass: "forex", baseCcy: "USD", quoteCcy: "JPY", aliases: ["usdjpy", "jpy=x", "usd/jpy", "jpy"] },
  { canonical: "AUDUSD", display: "AUD/USD", assetClass: "forex", baseCcy: "AUD", quoteCcy: "USD", aliases: ["audusd", "audusd=x", "aud/usd", "aud"] },
  { canonical: "USDCAD", display: "USD/CAD", assetClass: "forex", baseCcy: "USD", quoteCcy: "CAD", aliases: ["usdcad", "cad=x", "usd/cad", "cad"] },
  { canonical: "USDCHF", display: "USD/CHF", assetClass: "forex", baseCcy: "USD", quoteCcy: "CHF", aliases: ["usdchf", "chf=x", "usd/chf", "chf"] },
  { canonical: "NZDUSD", display: "NZD/USD", assetClass: "forex", baseCcy: "NZD", quoteCcy: "USD", aliases: ["nzdusd", "nzdusd=x", "nzd/usd", "nzd"] },

  // ── Indices ──
  { canonical: "US500", display: "S&P 500", assetClass: "index", baseCcy: null, quoteCcy: null, aliases: ["us500", "^gspc", "spx", "s&p 500", "spx500"] },
  { canonical: "US30", display: "Dow 30", assetClass: "index", baseCcy: null, quoteCcy: null, aliases: ["us30", "^dji", "dji", "dow 30", "ym"] },
  { canonical: "US100", display: "NASDAQ 100", assetClass: "index", baseCcy: null, quoteCcy: null, aliases: ["us100", "^ixic", "ndx", "nasdaq 100", "nq"] },
  { canonical: "GER40", display: "DAX 40", assetClass: "index", baseCcy: null, quoteCcy: null, aliases: ["ger40", "^gdaxi", "dax", "dax 40"] },
  { canonical: "JAP225", display: "Nikkei 225", assetClass: "index", baseCcy: null, quoteCcy: null, aliases: ["jap225", "^n225", "nikkei", "nikkei 225"] },

  // ── Metals ──
  { canonical: "XAUUSD", display: "Gold", assetClass: "metal", baseCcy: null, quoteCcy: null, aliases: ["xauusd", "xau/usd", "gc=f", "gold", "xau"] },
  { canonical: "XAGUSD", display: "Silver", assetClass: "metal", baseCcy: null, quoteCcy: null, aliases: ["xagusd", "xag/usd", "si=f", "silver", "xag"] },

  // ── Commodities ──
  { canonical: "WTI", display: "WTI Crude", assetClass: "commodity", baseCcy: null, quoteCcy: null, aliases: ["wti", "cl=f", "crude", "wti crude"] },
  { canonical: "BRENT", display: "Brent Crude", assetClass: "commodity", baseCcy: null, quoteCcy: null, aliases: ["brent", "bz=f", "brent crude"] },
  { canonical: "NGAS", display: "Natural Gas", assetClass: "commodity", baseCcy: null, quoteCcy: null, aliases: ["ngas", "ng=f", "nat gas", "natural gas"] },

  // ── Crypto ──
  { canonical: "BTCUSD", display: "BTC/USD", assetClass: "crypto", baseCcy: null, quoteCcy: null, aliases: ["btcusd", "btc-usd", "btc/usd", "btc"] },
  { canonical: "ETHUSD", display: "ETH/USD", assetClass: "crypto", baseCcy: null, quoteCcy: null, aliases: ["ethusd", "eth-usd", "eth/usd", "eth"] },
];

// ── Lookup index ────────────────────────────────────────────────────────────
// Build a Map from every alias (lowercase) → catalog entry. O(1) lookup.
const ALIAS_INDEX: Map<string, CatalogEntry> = new Map();
for (const entry of CATALOG) {
  // Always include the canonical form itself as an alias.
  ALIAS_INDEX.set(entry.canonical.toLowerCase(), entry);
  for (const a of entry.aliases) {
    ALIAS_INDEX.set(a, entry);
  }
}

/**
 * Normalize a symbol from any source to a canonical NormalizedSymbol.
 * Returns null if the symbol isn't in our catalogue (we don't try to guess —
 * unknown symbols are silently dropped from the confluence engine rather than
 * risk a false join).
 *
 * Handles:
 *   "EURUSD"           → EURUSD
 *   "EURUSD=X"         → EURUSD
 *   "EUR/USD"          → EURUSD
 *   "LONG USD/JPY"     → USDJPY (strips the bias prefix first)
 *   "GC=F"             → XAUUSD
 *   "^GSPC"            → US500
 *   "BTC-USD"          → BTCUSD
 */
export function normalizeSymbol(raw: string): NormalizedSymbol | null {
  if (!raw || typeof raw !== "string") return null;

  // Strip a leading "LONG "/"SHORT "/"BUY "/"SELL " bias prefix (macro
  // best_pairs convention).
  let s = raw.trim();
  s = s.replace(/^(long|short|buy|sell)\s+/i, "");

  // Also strip surrounding quotes / whitespace.
  s = s.replace(/^["'`]|["'`]$/g, "").trim();
  if (!s) return null;

  const key = s.toLowerCase();
  const entry = ALIAS_INDEX.get(key);
  if (!entry) return null;

  return {
    canonical: entry.canonical,
    display: entry.display,
    assetClass: entry.assetClass,
    baseCcy: entry.baseCcy,
    quoteCcy: entry.quoteCcy,
  };
}

/**
 * Map an ICT scanner asset-class-ish string or a QM idea asset_classes entry
 * to our canonical AssetClass. QM ideas use values like "forex", "equities",
 * "crypto", "commodities", "metals" — we normalize those to our taxonomy.
 */
export function normalizeAssetClass(raw: string): AssetClass | null {
  if (!raw || typeof raw !== "string") return null;
  const s = raw.toLowerCase().trim();
  if (["forex", "fx", "currency", "currencies"].includes(s)) return "forex";
  if (["equities", "equity", "stocks", "stock", "index", "indices"].includes(s)) return "index";
  if (["metals", "metal", "precious"].includes(s)) return "metal";
  if (["commodities", "commodity", "energy"].includes(s)) return "commodity";
  if (["crypto", "cryptocurrency", "digital"].includes(s)) return "crypto";
  return null;
}
