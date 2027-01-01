// ─── Module-level constants — faithful port of macro_engine_v12.py ─────────
//
// All values are ported verbatim from the Python source (lines 85-193).
// Where the Python source uses different keys / column names, we preserve
// them so the engine output matches the existing macro_data.json shape.

import type { FredFactor } from "./types";

// ─── Currency metadata ───────────────────────────────────────────────────
//
//  `type` is one of: SAFE_HAVEN | RISK_FX | COMMODITY_FX
//  `cb`  is the central bank short name (Fed, ECB, BoE, BoJ, RBA, BoC, RBNZ, SNB)

export const CURRENCY_META: Record<
  string,
  { type: "SAFE_HAVEN" | "RISK_FX" | "COMMODITY_FX"; cb: string }
> = {
  USD: { type: "SAFE_HAVEN", cb: "Fed" },
  EUR: { type: "RISK_FX", cb: "ECB" },
  GBP: { type: "RISK_FX", cb: "BoE" },
  JPY: { type: "SAFE_HAVEN", cb: "BoJ" },
  AUD: { type: "COMMODITY_FX", cb: "RBA" },
  CAD: { type: "COMMODITY_FX", cb: "BoC" },
  NZD: { type: "COMMODITY_FX", cb: "RBNZ" },
  CHF: { type: "SAFE_HAVEN", cb: "SNB" },
};

export const CURRENCIES: string[] = Object.keys(CURRENCY_META);

// ─── Known policy rates — display fallback only, never scored ─────────────
//  Update these manually once per quarter if needed.
//  Without FRED_API_KEY, the pipeline shows these hardcoded values and tags
//  them as "fallback" in `data_quality.field_sources`. They do NOT enter the
//  monetary pillar or any pair score (see computeMacroFundamentals).
//  UPDATE QUARTERLY.
export const KNOWN_RATES: Record<string, number> = {
  USD: 4.14,
  EUR: 2.75,
  GBP: 3.99,
  JPY: 1.5,
  AUD: 4.83,
  CAD: 2.75,
  NZD: 3.0,
  CHF: 0.0,
};

// ─── Known next meeting dates ────────────────────────────────────────────
//  Update quarterly.
export const KNOWN_MEETINGS: Record<string, string> = {
  USD: "Oct 29, 2026",
  EUR: "Oct 16, 2026",
  GBP: "Nov 6, 2026",
  JPY: "Oct 31, 2026",
  AUD: "Nov 5, 2026",
  CAD: "Oct 22, 2026",
  NZD: "Nov 5, 2026",
  CHF: "Dec 18, 2026",
};

// ─── Last rate change direction (+1 hike, -1 cut, 0 hold) ────────────────
//  Update quarterly.
export const LAST_MOVE: Record<string, number> = {
  USD: 0,  // Hold
  EUR: -1, // Cut
  GBP: 0,  // Hold
  JPY: 1,  // Hike
  AUD: -1, // Cut
  CAD: -1, // Cut
  NZD: -1, // Cut
  CHF: -1, // Cut
};

// ─── FRED series IDs per currency × factor ──────────────────────────────
//
//  Python source lines 124-133. Note: the Python v13 fix log mentions
//  corrections for AUD/CAD/NZD/CHF rate series — but the actual code still
//  uses the OLD IDs (lines 124-133). We port verbatim what's there.
export const FRED_SERIES: Record<
  string,
  Partial<Record<FredFactor, string>>
> = {
  USD: {
    rate: "DFF",
    cpi: "CPIAUCSL",
    unemp: "UNRATE",
    yield2y: "DGS2",
    yield10y: "DGS10",
    credit_hy: "BAMLH0A0HYM2",
    gdp: "GDP",
  },
  EUR: {
    rate: "ECBDFR",
    cpi: "CP0000EZ19M086NEST",
    // Unemployment comes from Eurostat une_rt_m (official-fundamentals.ts);
    // the old FRED LRHUTTTTEZM156S series stops in 2023.
    // 10Y comes from the ECB AAA spot curve (official-fundamentals.ts); the
    // old FRED IRLTLT01EZM156N series stops in 2026-01.
    gdp: "CLVMNACSCAB1GQEA19",
  },
  // GBP: BOERUKM (Bank Rate) was last updated by FRED in 2017 — stale.
  //       IUDSOIA is the daily SONIA rate, current + correct.
  // CPI for GBP/JPY/AUD/CAD/NZD/CHF comes from OECD SDMX official feeds
  // (see official-fundamentals.ts). The old OECD-MEI CPI series on FRED are
  // stale (2021-2025), so those cpi keys are removed and never fetched.
  GBP: {
    rate: "IUDSOIA",
    unemp: "LRHUTTTTGBM156S",
    yield10y: "IRLTLT01GBM156N",
    gdp: "NGDPRNSAXDCGBQ",
  },
  // JPY: IRSTCB01JPM156N was discontinued. IRSTCI01JPM156N is the immediate
  //      rate (call money), still updated by FRED.
  JPY: {
    rate: "IRSTCI01JPM156N",
    unemp: "LRHUTTTTJPM156S",
    yield10y: "IRLTLT01JPM156N",
    gdp: "JPNRGDPEXP",
  },
  // AUD: IR3TIB01AUM156N was discontinued. IRSTCI01AUM156N is current.
  AUD: {
    rate: "IRSTCI01AUM156N",
    unemp: "LRHUTTTTAUM156S",
    yield10y: "IRLTLT01AUM156N",
    gdp: "NGDPRNSAXDCAUQ",
  },
  // CAD: IRSTCB01CAM156N was discontinued. IRSTCI01CAM156N is current.
  CAD: {
    rate: "IRSTCI01CAM156N",
    unemp: "LRHUTTTTCAM156S",
    yield10y: "IRLTLT01CAM156N",
    gdp: "NGDPSAXDCCAQ",
  },
  // NZD: IR3TIB01NZM156N was discontinued. IRSTCI01NZM156N is current.
  // NZD GDP comes from Stats NZ + FRED NZLGDPRQPSMEI (annual growth) via
  // official-fundamentals.ts; the old NZLGDPNQDSMEI level series stops in 2023.
  NZD: {
    rate: "IRSTCI01NZM156N",
    unemp: "LRHUTTTTNZQ156S",
    yield10y: "IRLTLT01NZM156N",
  },
  // CHF: IR3TIB01CHM156N was discontinued. IRSTCI01CHM156N is current.
  // CHF GDP: CLVMNACSCAB1GQCH is the current OECD real GDP level on FRED
  // (CHEGDPNQDSMEI stopped in 2023-07).
  CHF: {
    rate: "IRSTCI01CHM156N",
    unemp: "LRHUTTTTCHQ156S",
    yield10y: "IRLTLT01CHM156N",
    gdp: "CLVMNACSCAB1GQCH",
  },
};

// ─── CFTC COT contract name mapping ────────────────────────────────────────
export const COT_CONTRACTS: Record<string, string> = {
  EUR: "EURO FX",
  GBP: "BRITISH POUND",
  JPY: "JAPANESE YEN",
  AUD: "AUSTRALIAN DOLLAR",
  CAD: "CANADIAN DOLLAR",
  NZD: "NEW ZEALAND DOLLAR",
  CHF: "SWISS FRANC",
};

// ─── Commodity & momentum tickers ────────────────────────────────────────
export const COMMODITY_TICKERS: Record<
  string,
  { ticker: string; dir: number }
> = {
  AUD: { ticker: "HG=F", dir: 1 },
  CAD: { ticker: "CL=F", dir: 1 },
  NZD: { ticker: "GC=F", dir: 0.5 },
  CHF: { ticker: "GC=F", dir: 1 },
  JPY: { ticker: "GC=F", dir: 1 },
  USD: { ticker: "DX-Y.NYB", dir: 1 },
};

export const MOM_TICKERS: Record<string, string> = {
  USD: "UUP",
  EUR: "FXE",
  GBP: "FXB",
  JPY: "FXY",
  AUD: "FXA",
  CAD: "FXC",
  NZD: "NZDUSD=X",
  CHF: "FXF",
};

// ─── Major pairs list ──────────────────────────────────────────────────────
export const MAJOR_PAIRS: [string, string][] = [
  ["EUR", "USD"],
  ["GBP", "USD"],
  ["AUD", "USD"],
  ["NZD", "USD"],
  ["USD", "JPY"],
  ["USD", "CAD"],
  ["USD", "CHF"],
  ["EUR", "GBP"],
  ["EUR", "JPY"],
  ["GBP", "JPY"],
  ["AUD", "JPY"],
  ["AUD", "CAD"],
  ["AUD", "NZD"],
  ["NZD", "JPY"],
  ["NZD", "CAD"],
  ["CAD", "JPY"],
  ["GBP", "CAD"],
  ["GBP", "AUD"],
  ["GBP", "CHF"],
  ["CHF", "JPY"],
  // Completed to the full 28-cross G8 universe (majors + minors, no exotics).
  // Consumers: relative value, best-pair pool (guided candidates), signal
  // studies. Canonical list lives in fx-universe.ts (FX_PAIRS).
  ["EUR", "AUD"],
  ["EUR", "CAD"],
  ["EUR", "NZD"],
  ["EUR", "CHF"],
  ["GBP", "NZD"],
  ["AUD", "CHF"],
  ["NZD", "CHF"],
  ["CAD", "CHF"],
];

// ─── Intermarket relationships ─────────────────────────────────────────────
//
//  Tuple: [asset_ticker, currency, corr_sign, description]
export const INTERMARKET_MAP: Array<{
  asset_ticker: string;
  ccy: string;
  corr_sign: number;
  note: string;
}> = [
  { asset_ticker: "CL=F", ccy: "CAD", corr_sign: 1, note: "Canada exports ~4.9M bbl/day to US" },
  { asset_ticker: "CL=F", ccy: "NOK", corr_sign: 1, note: "Norway sovereign wealth fund oil-linked" },
  { asset_ticker: "HG=F", ccy: "AUD", corr_sign: 1, note: "Australia world's 2nd largest copper producer" },
  { asset_ticker: "HG=F", ccy: "NZD", corr_sign: 1, note: "NZD tracks AUD and commodity sentiment broadly" },
  { asset_ticker: "^GSPC", ccy: "JPY", corr_sign: -1, note: "JPY safe-haven inversely correlated to equities" },
  { asset_ticker: "NG=F", ccy: "NOK", corr_sign: 1, note: "Norway is Europe's primary LNG/gas supplier" },
  { asset_ticker: "DX-Y.NYB", ccy: "USD", corr_sign: 1, note: "US 10Y yield supports USD via capital flows" },
  { asset_ticker: "GC=F", ccy: "AUD", corr_sign: -1, note: "Gold weakness weighs on AUD commodity sentiment" },
  { asset_ticker: "GC=F", ccy: "CHF", corr_sign: 1, note: "CHF historically backed by gold reserve narrative" },
];

// ─── Pillar weights — four pillars, no liquidity ───────────────────────────
//
//  The old fifth pillar ("liquidity", weight 0.15) was always 0.0: FRED has
//  central-bank balance sheets for USD, EUR and JPY only, so there is no live
//  liquidity number for all 8 currencies. A pillar that is always zero is not
//  a signal. It only capped the composite at 0.85 and made the weights claim
//  more than the model used. It is removed.
//
//  The four remaining weights are rescaled so they sum to 1.0. That raises
//  every composite and every score difference by 1 / 0.85 = 1.176. To keep
//  every decision the same, all thresholds that compare against a composite
//  or a score difference use THRESHOLD_SCALE below. Never hard-code 0.15 or
//  20 again — use BIAS_THRESHOLD / PAIR_*_DIFF.
export const LEGACY_WEIGHT_SUM = 0.85; // 0.28 + 0.22 + 0.20 + 0.15
export const THRESHOLD_SCALE = 1 / LEGACY_WEIGHT_SUM; // 1.1765

export const PILLAR_WEIGHTS: Record<
  "monetary" | "inflation" | "growth" | "sentiment",
  number
> = {
  monetary: 0.28 / LEGACY_WEIGHT_SUM,
  inflation: 0.22 / LEGACY_WEIGHT_SUM,
  growth: 0.2 / LEGACY_WEIGHT_SUM,
  sentiment: 0.15 / LEGACY_WEIGHT_SUM,
};

/** |composite| above this = Bullish / Bearish bias. */
export const BIAS_THRESHOLD = 0.15 * THRESHOLD_SCALE;

/** Pair score-difference thresholds, in points (score_diff units). */
export const PAIR_CONF_HIGH_DIFF = 20 * THRESHOLD_SCALE;
export const PAIR_CONF_MEDIUM_DIFF = 10 * THRESHOLD_SCALE;
export const PAIR_STRONG_DIFF = 25 * THRESHOLD_SCALE;

// ─── RSS feeds ──────────────────────────────────────────────────────────────
//  Expanded from the original 4 free feeds (FXStreet + MarketWatch + ForexLive
//  + Investing.com) to 12 — added WSJ Markets, CNBC Markets, CNBC Economy,
//  BBC Business, Guardian Business, DailyFX, Investing Top, Investing Economy.
//  "Investing Stocks" intentionally omitted — the user trades FX/commodities/
//  oil, not equities, so stock-specific headlines add noise without signal.
export const RSS_FEEDS: Array<{ url: string; source: string }> = [
  // ── Algorithmic trading + strategy ideas ──
  { url: "https://www.mql5.com/en/rss", source: "MQL5 Community" },
  { url: "https://www.tradingview.com/feed/", source: "TradingView Ideas" },
  // ── Macro + general business news ──
  { url: "https://feeds.marketwatch.com/marketwatch/marketpulse/", source: "MarketWatch" },
  { url: "https://feeds.content.dowjones.io/public/rss/RSSMarkets", source: "WSJ Markets" },
  { url: "https://feeds.bbci.co.uk/news/business/rss.xml", source: "BBC Business" },
  { url: "https://www.theguardian.com/business/rss", source: "Guardian Business" },
  { url: "https://feeds.nbcnews.com/nbcnews/public/business", source: "NBC Business" },
  { url: "https://feeds.feedburner.com/zerohedge/feed", source: "ZeroHedge" },
  // ── FX-specific ──
  { url: "https://feeds.feedburner.com/ForexLive", source: "ForexLive" },
  { url: "https://www.fxempire.com/forex/news/article/rss", source: "FXEmpire" },
  { url: "https://www.investing.com/rss/news_1.rss", source: "Investing Forex" },
  // ── Commodities + energy ──
  { url: "https://www.investing.com/rss/news_11.rss", source: "Investing Commodities" },
  { url: "https://www.oilprice.com/rss/main", source: "OilPrice.com" },
  // ── Crypto ──
  { url: "https://www.investing.com/rss/news_301.rss", source: "Investing Crypto" },
  { url: "https://www.coindesk.com/arc/outboundfeeds/rss/", source: "CoinDesk" },
  { url: "https://cointelegraph.com/rss", source: "Cointelegraph" },
  // ── General markets ──
  { url: "https://www.investing.com/rss/news_285.rss", source: "Investing.com" },
  { url: "https://www.investing.com/rss/news_25.rss", source: "Investing Stocks" },
];

// ─── News keyword lists ─────────────────────────────────────────────────────
export const BULLISH_KEYWORDS: string[] = [
  "rate hike",
  "hawkish",
  "beat",
  "surplus",
  "strong",
  "upgrade",
  "rally",
  "gains",
  "higher",
  "optimism",
  "positive",
  "tightening",
];

export const BEARISH_KEYWORDS: string[] = [
  "rate cut",
  "dovish",
  "miss",
  "deficit",
  "weak",
  "downgrade",
  "slump",
  "falls",
  "lower",
  "recession",
  "negative",
  "easing",
  "contraction",
  "inflation surge",
];

export const HIGH_IMPACT_WORDS: string[] = [
  "central bank",
  "rate decision",
  "gdp",
  "cpi",
  "inflation",
  "nfp",
  "payroll",
  "fomc",
  "ecb",
  "boe",
  "boj",
  "rba",
  "rbnz",
  "snb",
  "boc",
  "emergency",
];

// ─── Currency keyword map for `infer_currency` (port of Python lines 218-233) ──
//
//  Python default fallback is "USD" (we keep the same default for parity).
export const CURRENCY_KEYWORDS: Array<{ keyword: string; ccy: string }> = [
  { keyword: "dollar", ccy: "USD" },
  { keyword: "fed ", ccy: "USD" },
  { keyword: "federal reserve", ccy: "USD" },
  { keyword: "treasury", ccy: "USD" },
  { keyword: "euro", ccy: "EUR" },
  { keyword: "ecb", ccy: "EUR" },
  { keyword: "eurozone", ccy: "EUR" },
  { keyword: "pound", ccy: "GBP" },
  { keyword: "sterling", ccy: "GBP" },
  { keyword: "boe", ccy: "GBP" },
  { keyword: "bank of england", ccy: "GBP" },
  { keyword: "yen", ccy: "JPY" },
  { keyword: "boj", ccy: "JPY" },
  { keyword: "bank of japan", ccy: "JPY" },
  { keyword: "japan", ccy: "JPY" },
  { keyword: "aussie", ccy: "AUD" },
  { keyword: "rba", ccy: "AUD" },
  { keyword: "australia", ccy: "AUD" },
  { keyword: "loonie", ccy: "CAD" },
  { keyword: "boc", ccy: "CAD" },
  { keyword: "canada", ccy: "CAD" },
  { keyword: "oil", ccy: "CAD" },
  { keyword: "kiwi", ccy: "NZD" },
  { keyword: "rbnz", ccy: "NZD" },
  { keyword: "new zealand", ccy: "NZD" },
  { keyword: "franc", ccy: "CHF" },
  { keyword: "snb", ccy: "CHF" },
  { keyword: "swiss", ccy: "CHF" },
  // Direct ISO ticker matches (added in v13 fix)
  { keyword: "usd", ccy: "USD" },
  { keyword: "eur", ccy: "EUR" },
  { keyword: "gbp", ccy: "GBP" },
  { keyword: "jpy", ccy: "JPY" },
  { keyword: "aud", ccy: "AUD" },
  { keyword: "nzd", ccy: "NZD" },
  { keyword: "cad", ccy: "CAD" },
  { keyword: "chf", ccy: "CHF" },
  // Extra keyword added in v13 fix (line 33 of FIX 5)
  { keyword: "canadian dollar", ccy: "CAD" },
];

// ─── Asset display name map ──────────────────────────────────────────────────
//
//  Port of Python lines 444-447 (compute_intermarket local ASSET_NAMES dict).
export const ASSET_NAMES: Record<string, string> = {
  "CL=F": "WTI Crude Oil",
  "HG=F": "Copper",
  "GC=F": "Gold",
  "^GSPC": "S&P 500",
  "NG=F": "Natural Gas",
  "DX-Y.NYB": "US Dollar Index",
};
