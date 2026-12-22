// ??? Discord FX Notifier ? TypeScript port of discord_fx_notifier.py v2.1 ???
//
// Faithful port of the Python `DiscordFXNotifier`-equivalent module. The Python
// file is ~1350 lines and bundles its own COT fetcher, news impact engine,
// glossary builder, and delta/surprise detector. In our TS port:
//
//   ? COT / news / calendar / intermarket data are NOT re-fetched here ? they
//     come from the macro snapshot produced by the macro engine (persist.ts).
//   ? The `DiscordFXNotifier` class exposes the three public methods named in
//     the spec: `sendFullReport`, `sendAlert`, `sendSummary`.
//   ? Every send is wrapped in `logNotification()` which writes a row to the
//     QmNotificationLog Prisma table.
//   ? Webhook URL comes from `process.env.DISCORD_WEBHOOK_URL`. Missing webhook
//     ? stub `{ ok: false, reason: "no webhook configured" }`.
//   ? HTTP is `fetch()` only ? no axios.

import { db } from "@/lib/db";
import { getDiscordWebhook } from "@/lib/channels-routing";
import { getMacroSnapshot } from "./persist";
import type {
  BestPair,
  CalendarEvent,
  CentralBank,
  IntermarketItem,
  MacroDataPayload,
  NewsItem,
} from "./types";

// ??? Config ????????????????????????????????????????????????????????????????

export interface DiscordNotifierConfig {
  webhookUrl?: string;
  alphaVantageKey?: string;
  tradingEconKey?: string;
  fredKey?: string;
  nasdaqDataKey?: string;
  intervalHours?: number;
}

export interface DiscordEmbed {
  title?: string;
  description?: string;
  color?: number;
  fields?: { name: string; value: string; inline?: boolean }[];
  footer?: { text?: string };
  timestamp?: string;
  author?: { name: string };
  url?: string;
}

export interface SendResult {
  ok: boolean;
  reason?: string;
  error?: string;
  embeds?: number;
  webhook?: string;
}

// ??? Constants ? ported verbatim from Python lines 39-107 ?????????????????

export const INTERVAL_HOURS = 4;

export const MAJOR_PAIRS: string[] = [
  "EUR/USD",
  "GBP/USD",
  "USD/JPY",
  "AUD/USD",
  "USD/CAD",
  "NZD/USD",
  "USD/CHF",
  "GBP/JPY",
];

export const SURPRISE_THRESHOLDS: Record<string, number> = {
  NFP: 50_000,
  CPI: 0.2,
  CORE_CPI: 0.2,
  PCE: 0.15,
  GDP: 0.3,
  RETAIL_SALES: 0.4,
  PMI: 1.5,
  UNEMPLOYMENT: 0.2,
  RATE_DECISION: 0.0,
  DEFAULT: 0.3,
};

export const COLOR: Record<string, number> = {
  green: 0x00c9a7,
  red: 0xff5252,
  amber: 0xffb347,
  blue: 0x5b9eff,
  purple: 0x9b7eff,
  neutral: 0x3e3e5c,
  cyan: 0x00bcd4,
  orange: 0xff6b35,
};

/** Shared macro embed chrome: author, timestamp and scoped footer on every card. */
export function macroEmbedChrome(extraFooter?: string): {
  author: { name: string };
  timestamp: string;
  footer: { text: string };
} {
  return {
    author: { name: "Quant Macro" },
    timestamp: new Date().toISOString(),
  footer: { text: extraFooter ? `Quant Hub \u00B7 Macro - ${extraFooter}` : "Quant Hub \u00B7 Macro" },
  };
}

export const FLAGS: Record<string, string> = {
  USD: "????",
  EUR: "????",
  GBP: "????",
  JPY: "????",
  AUD: "????",
  CAD: "????",
  NZD: "????",
  CHF: "????",
  NOK: "????",
  SEK: "????",
  CNH: "????",
  SGD: "????",
};

export const CURRENCY_PAIR_MAP: Record<string, string[]> = {
  USD: ["EUR/USD", "GBP/USD", "USD/JPY", "AUD/USD", "USD/CAD", "NZD/USD", "USD/CHF"],
  EUR: ["EUR/USD", "EUR/GBP", "EUR/JPY", "EUR/CHF"],
  GBP: ["GBP/USD", "EUR/GBP", "GBP/JPY", "GBP/CHF", "GBP/AUD", "GBP/NZD"],
  JPY: ["USD/JPY", "EUR/JPY", "GBP/JPY", "AUD/JPY", "NZD/JPY", "CHF/JPY"],
  AUD: ["AUD/USD", "AUD/JPY", "AUD/CAD", "AUD/NZD", "GBP/AUD"],
  CAD: ["USD/CAD", "AUD/CAD", "CAD/JPY"],
  NZD: ["NZD/USD", "NZD/JPY", "AUD/NZD", "GBP/NZD"],
  CHF: ["USD/CHF", "EUR/CHF", "GBP/CHF", "CHF/JPY"],
};

export const CB_IMPACT_LOGIC: Record<string, string> = {
  "USD|Bullish":
    "Supports USD strength ? expect SELLING pressure on EUR/USD, GBP/USD, AUD/USD. Bullish USD/JPY.",
  "USD|Bearish":
    "Undermines USD ? expect BUYING pressure on EUR/USD, AUD/USD. Bearish USD/JPY, USD/CAD.",
  "EUR|Bullish":
    "Supports EUR strength ? expect EUR/USD, EUR/GBP rallies. Reduced ECB cut expectations.",
  "EUR|Bearish":
    "Weighs on EUR ? further ECB easing priced in. EUR/USD downside, EUR/JPY weakness.",
  "GBP|Bullish":
    "BoE staying hawkish. GBP/USD and GBP/JPY upside. EUR/GBP falls.",
  "GBP|Bearish":
    "BoE dovish pivot risk. GBP selling across the board. GBP/JPY and GBP/USD downside.",
  "JPY|Bullish":
    "BoJ tightening signals. JPY bid ? USD/JPY, EUR/JPY, GBP/JPY all fall sharply.",
  "JPY|Bearish":
    "BoJ staying dovish. JPY carry intact ? USD/JPY upside, JPY crosses supported.",
  "AUD|Bullish":
    "RBA hawkish surprise. AUD/USD rallies, AUD/JPY extended upside. Short GBP/AUD invalidated.",
  "AUD|Bearish":
    "RBA dovish. AUD/USD selling pressure. Commodity FX underperforms.",
  "CAD|Bullish":
    "BoC hawkish. USD/CAD downside. Oil correlation reinforces CAD strength.",
  "CAD|Bearish":
    "BoC dovish/weak data. USD/CAD upside. Beware oil correlation drag.",
  "NZD|Bullish":
    "RBNZ tightening. NZD/USD and NZD/JPY upside. AUD/NZD fade potential.",
  "NZD|Bearish":
    "RBNZ easing. NZD weakness ? AUD/NZD upside, NZD/USD downside.",
  "CHF|Bullish":
    "SNB hawkish. EUR/CHF falls, USD/CHF downside. CHF safe-haven bid.",
  "CHF|Bearish":
    "SNB cutting. EUR/CHF upside, CHF crosses offered. Safe-haven flows exit.",
};

// CFTC Nasdaq Data Link dataset codes ? ported verbatim for parity.
export const CFTC_DATASET_CODES: Record<string, string> = {
  EUR: "CFTC/099741_F_L_ALL",
  GBP: "CFTC/096742_F_L_ALL",
  JPY: "CFTC/097741_F_L_ALL",
  AUD: "CFTC/232741_F_L_ALL",
  CAD: "CFTC/090741_F_L_ALL",
  NZD: "CFTC/112741_F_L_ALL",
  CHF: "CFTC/092741_F_L_ALL",
  USD: "CFTC/098662_F_L_ALL",
};

// ??? Glossary ? ported verbatim from Python lines 113-175 ??????????????????

export const GLOSSARY: Record<string, string> = {
  // Market Structure / SMC
  FVG: "**Fair Value Gap** ? A 3-candle price imbalance where the middle candle's body leaves unfilled space. Price tends to return to fill it. Used as entry zones.",
  OB: "**Order Block** ? The last up/down candle before a strong impulse move. Represents institutional buy/sell orders. Key entry zone for SMC traders.",
  SMC: "**Smart Money Concepts** ? A trading framework based on how institutions (banks, hedge funds) move markets. Includes OBs, FVGs, BOS, and liquidity concepts.",
  BOS: "**Break of Structure** ? When price closes beyond a previous significant high or low, confirming a trend shift or continuation.",
  CHOCH: "**Change of Character** ? The first BOS in the opposite direction of the current trend. Signals a potential reversal.",
  MSB: "**Market Structure Break** ? Interchangeable with BOS in most SMC frameworks.",
  HTF: "**Higher Time Frame** ? A larger chart (e.g. Daily, Weekly) used to define the overall bias before dropping to lower TFs for execution.",
  LTF: "**Lower Time Frame** ? A smaller chart (e.g. H1, M15) used for precise entry and exit after HTF bias is confirmed.",
  "H4/H1": "**4-Hour / 1-Hour chart** ? The primary execution timeframes in this system. Confirm HTF (D1/W1) bias, then enter on H4 or H1.",
  "D1/W1": "**Daily / Weekly chart** ? The analysis timeframes. Used to identify macro structure, premium/discount zones, and key levels.",
  Premium: "**Premium Zone** ? Price trading above the 50% equilibrium of a recent swing range. Typically a SELL zone in HTF context.",
  Discount: "**Discount Zone** ? Price trading below the 50% equilibrium of a recent swing range. Typically a BUY zone in HTF context.",
  Liquidity: "**Liquidity** ? Clusters of stop-loss orders sitting above swing highs or below swing lows. Institutions sweep these before reversing.",
  Sweep: "**Liquidity Sweep** ? A false breakout above/below a key level that triggers stop orders, then reverses sharply.",

  // Macro Indicators
  VIX: "**CBOE Volatility Index** ? Measures expected S&P 500 volatility over 30 days. VIX < 15 = calm/risk-on. VIX > 25 = fear/risk-off. VIX > 35 = crisis.",
  "HY OAS": "**High Yield Option-Adjusted Spread** ? The yield premium of junk bonds over US Treasuries. Tight spreads (< 3%) = risk-on. Wide spreads (> 5%) = risk-off, credit stress.",
  SPX: "**S&P 500 Index** ? Benchmark US equity index. Rising SPX = risk appetite. Falling SPX = risk aversion. Correlated with AUD, NZD (risk-on FX).",
  NFP: "**Non-Farm Payrolls** ? Monthly US jobs report (first Friday). The most market-moving USD event. Beats = USD bullish. Misses = USD bearish.",
  CPI: "**Consumer Price Index** ? Measures retail inflation. Higher than expected = central bank stays hawkish = currency bullish.",
  PCE: "**Personal Consumption Expenditures** ? The Fed's preferred inflation gauge. Core PCE above 2% keeps the Fed hawkish.",
  GDP: "**Gross Domestic Product** ? Measures economic output. Strong GDP = hawkish bias. Weak GDP = dovish pivot risk.",
  PMI: "**Purchasing Managers' Index** ? Survey of business conditions. Above 50 = expansion. Below 50 = contraction. Flash PMI is a leading indicator.",
  ISM: "**Institute for Supply Management** ? US equivalent of PMI. ISM Manufacturing and Services are key USD movers.",
  HICP: "**Harmonised Index of Consumer Prices** ? The EU's official inflation measure used by the ECB. Equivalent of CPI for the Eurozone.",

  // Central Banks
  Fed: "**Federal Reserve** ? US central bank. Controls the Federal Funds Rate. Hawkish = USD up. Dovish = USD down.",
  ECB: "**European Central Bank** ? Eurozone central bank. Controls the Main Refinancing Rate. Policy drives EUR.",
  BoE: "**Bank of England** ? UK central bank. Controls Bank Rate. Policy drives GBP.",
  BoJ: "**Bank of Japan** ? Japanese central bank. Historically ultra-dovish. Any hawkish signal causes sharp JPY strength (USD/JPY sells off).",
  RBA: "**Reserve Bank of Australia** ? Australian central bank. Drives AUD. Hawkish RBA = AUD strength.",
  BoC: "**Bank of Canada** ? Canadian central bank. Drives CAD. Correlated with oil prices.",
  RBNZ: "**Reserve Bank of New Zealand** ? NZ central bank. Drives NZD.",
  SNB: "**Swiss National Bank** ? Swiss central bank. Controls CHF. Known for surprise interventions.",
  FOMC: "**Federal Open Market Committee** ? The Fed's rate-setting body. 8 scheduled meetings per year. Minutes and dot plots move USD.",
  MPC: "**Monetary Policy Committee** ? The BoE's rate-setting body.",

  // COT / Positioning
  COT: "**Commitment of Traders** ? Weekly CFTC report showing net positions of large speculators (hedge funds) and commercials. Used to gauge institutional bias and crowded trades.",
  CFTC: "**Commodity Futures Trading Commission** ? US regulator that publishes the weekly COT report every Friday (data from prior Tuesday).",
  "Net Long K": "**Net Long (thousands)** ? Speculator long contracts minus short contracts, in thousands. Positive = net bullish institutional bias.",
  Pctl: "**Percentile** ? Where current positioning sits in its 1-year range. 90%+ = extremely crowded long (reversal risk). 10% or below = extremely crowded short.",
  Crowded: "**Crowded Trade** ? Positioning at an extreme percentile (>85% or <15%). Risk of sharp reversal if sentiment shifts.",

  // Intermarket
  Corr: "**Correlation** ? Statistical relationship between two assets (-1 to +1). +0.7 = strong positive. -0.7 = strong inverse. Used to confirm or challenge FX setups.",
  WTI: "**West Texas Intermediate** ? US benchmark crude oil price. Strong positive correlation with CAD (Canada is a major oil exporter).",
  DXY: "**US Dollar Index** ? Measures USD against a basket of 6 currencies (EUR, JPY, GBP, CAD, SEK, CHF). DXY up = most USD pairs move in USD's favour.",
  UST: "**US Treasury** ? US government bonds. 2Y yield drives short-term USD. 10Y yield drives long-term capital flows. 2Y-10Y inversion = recession signal.",

  // Trade / Analysis Terms
  Carry: "**Carry Trade** ? Borrowing in a low-rate currency (JPY, CHF) to buy a high-rate currency (AUD, NZD). Carry ? = interest rate differential ? the daily income or cost.",
  "Score ?": "**Score Delta** ? Proprietary composite score difference between base and quote currency. Higher delta = stronger conviction setup.",
  Regime: "**Macro Regime** ? The overall market environment: RISK_ON (equities and commodity FX favoured), RISK_OFF (safe-havens favoured), or NEUTRAL (choppy/transitioning).",
  Swing: "**Swing Trade** ? A trade held for 1?3 weeks, capturing a meaningful price move rather than scalping intraday noise.",
  Bias: "**Directional Bias** ? The overall expected direction for a currency based on macro, monetary policy, and technicals. Not an entry signal ? a filter.",
  VWAP: "**Volume-Weighted Average Price** ? Average price weighted by volume. Acts as a dynamic support/resistance and is widely watched by institutions.",
  "HTF Bias": "**Higher Time Frame Bias** ? The directional lean from the Daily or Weekly chart. Always trade in alignment with HTF bias when using H4/H1 entries.",
};

// ??? Helpers ??????????????????????????????????????????????????????????????

function safeFloat(v: unknown, fallback = 0): number {
  if (typeof v === "number") return v;
  if (typeof v === "string") {
    const n = parseFloat(v.replace("%", "").replace("bp", ""));
    return Number.isFinite(n) ? n : fallback;
  }
  return fallback;
}

function pctStr(v: unknown): string {
  const n = safeFloat(v, NaN);
  if (!Number.isFinite(n)) return String(v);
  return n >= 0 ? `+${n.toFixed(2)}%` : `${n.toFixed(2)}%`;
}

function scoreBar(score: number, width = 8): string {
  const w = Math.max(0, Math.min(width, Math.round((score / 100) * width)));
  return "?".repeat(w) + "?".repeat(width - w);
}

function biasEmoji(b?: string): string {
  const s = (b || "").toUpperCase();
  if (["HAWKISH", "BULLISH", "BUY", "STRONG BUY"].includes(s)) return "??";
  if (["DOVISH", "BEARISH", "SELL", "STRONG SELL"].includes(s)) return "??";
  return "??";
}

function extractRate(cbs: CentralBank[] | undefined, currency: string): number {
  if (!cbs) return 0;
  for (const cb of cbs) {
    if (cb.currency === currency) return safeFloat(cb.policy_rate, 0);
  }
  return 0;
}

function unavailableBlock(label: string): DiscordEmbed {
  return {
    color: COLOR.neutral,
    title: label,
    description:
      "? **No live data available for this section.**\n_Check your data pipeline / API keys. Stale fallback data will not be displayed._",
  };
}

// ??? Surprise / delta engine ??????????????????????????????????????????????

function eventTypeKey(eventName: string): string {
  const name = eventName.toUpperCase();
  for (const key of Object.keys(SURPRISE_THRESHOLDS)) {
    if (name.includes(key)) return key;
  }
  return "DEFAULT";
}

export interface SurpriseResult {
  event: string;
  currency: string;
  actual: number;
  forecast: number;
  delta: number;
  direction: "BEAT" | "MISS";
  magnitude: "MASSIVE" | "STRONG" | "MODEST";
}

export function computeSurprise(event: {
  event?: string;
  currency?: string;
  cc?: string;
  actual?: string | number;
  forecast?: string | number;
}): SurpriseResult | null {
  const actual = safeFloat(event.actual, NaN);
  const forecast = safeFloat(event.forecast, NaN);
  if (!Number.isFinite(actual) || !Number.isFinite(forecast)) return null;

  const delta = actual - forecast;
  const key = eventTypeKey(event.event || "");
  const threshold = SURPRISE_THRESHOLDS[key] ?? SURPRISE_THRESHOLDS.DEFAULT;
  if (Math.abs(delta) < threshold) return null;

  const direction: "BEAT" | "MISS" = delta > 0 ? "BEAT" : "MISS";
  const absD = Math.abs(delta);
  const magnitude: SurpriseResult["magnitude"] =
    absD > threshold * 3 ? "MASSIVE" : absD > threshold * 1.5 ? "STRONG" : "MODEST";

  return {
    event: event.event || "",
    currency: event.currency || event.cc || "",
    actual,
    forecast,
    delta,
    direction,
    magnitude,
  };
}

export interface NewsPairImpact {
  affected_pairs: string[];
  pair_signals: string[];
  rationale: string;
  sentiment: "Bullish" | "Bearish" | "Neutral";
}

export function getNewsPairImpact(
  currency: string,
  sentiment: string,
  _eventTitle = ""
): NewsPairImpact {
  const sentimentNorm = (sentiment
    ? sentiment.charAt(0).toUpperCase() + sentiment.slice(1).toLowerCase()
    : "Neutral") as NewsPairImpact["sentiment"];
  const pairs = CURRENCY_PAIR_MAP[currency.toUpperCase()] || [];
  const logic = CB_IMPACT_LOGIC[`${currency.toUpperCase()}|${sentimentNorm}`] || "";
  const pairSignals: string[] = [];
  for (const pair of pairs.slice(0, 3)) {
    const [base, quote] = pair.split("/");
    const direction =
      base === currency.toUpperCase()
        ? sentimentNorm === "Bullish"
          ? "?? Long"
          : "?? Short"
        : sentimentNorm === "Bullish"
        ? "?? Short"
        : "?? Long";
    pairSignals.push(`${direction} \`${pair}\``);
  }
  return {
    affected_pairs: pairs.slice(0, 5),
    pair_signals: pairSignals,
    rationale:
      logic ||
      `${currency} ${sentimentNorm} ? monitor ${pairs.slice(0, 3).join(", ")} for reaction.`,
    sentiment: sentimentNorm,
  };
}

// ??? Embed builders (mirror Python build_*) ???????????????????????????????

interface NormalizedData {
  // The Python `load_data()` adds *_available flags + _is_stale + _stale_warning.
  // We replicate by passing a normalized shape built from the macro payload.
  regime?: MacroDataPayload["regime"];
  central_banks?: CentralBank[];
  best_pairs?: BestPair[];
  cot?: MacroDataPayload["cot"];
  cot_available?: boolean;
  news?: NewsItem[];
  calendar?: CalendarEvent[];
  intermarket?: IntermarketItem[];
  pair_analysis?: MacroDataPayload["pair_analysis"];
  regime_available?: boolean;
  central_banks_available?: boolean;
  best_pairs_available?: boolean;
  news_available?: boolean;
  calendar_available?: boolean;
  intermarket_available?: boolean;
  pair_analysis_available?: boolean;
  _is_stale?: boolean;
  _stale_warning?: string;
  timestamp?: string;
}

function normalizePayload(payload: MacroDataPayload): NormalizedData {
  return {
    regime: payload.regime,
    central_banks: payload.central_banks,
    best_pairs: payload.best_pairs,
    cot: payload.cot,
    news: payload.news,
    calendar: payload.calendar,
    intermarket: payload.intermarket,
    pair_analysis: payload.pair_analysis,
    regime_available: Boolean(payload.regime),
    central_banks_available: Boolean(payload.central_banks?.length),
    best_pairs_available: Boolean(payload.best_pairs?.length),
    cot_available: Boolean(payload.cot),
    news_available: Boolean(payload.news?.length),
    calendar_available: Boolean(payload.calendar?.length),
    intermarket_available: Boolean(payload.intermarket?.length),
    pair_analysis_available: Boolean(payload.pair_analysis),
    _is_stale: false,
    _stale_warning: undefined,
    timestamp: payload.timestamp,
  };
}

function buildRegime(data: NormalizedData): DiscordEmbed {
  if (!data.regime_available || !data.regime) {
    return unavailableBlock("?? Macro Regime Status");
  }
  const r = data.regime;
  const regime = r.regime_label || "NEUTRAL";
  const emoji = regime === "RISK_ON" ? "??" : regime === "RISK_OFF" ? "??" : "??";
  const color =
    regime === "RISK_ON" ? COLOR.green : regime === "RISK_OFF" ? COLOR.red : COLOR.amber;
  const plans: Record<string, string> = {
    RISK_ON:
      "Favour Commodity FX (AUD, NZD, CAD) and Equities. Short safe-havens (JPY, CHF).",
    RISK_OFF:
      "Favour Safe-Havens (USD, JPY, CHF). Reduce risk exposure. Short high-beta pairs.",
    NEUTRAL:
      "Chop/Transition environment. Reduce position sizing. Await structural break.",
  };
  const stale = data._is_stale && data._stale_warning ? `\n> ${data._stale_warning}` : "";
  const desc =
    `${emoji} **${regime}** (Macro Engine Confirmed)${stale}\n\n` +
    `**VIX:** \`${r.vix ?? 0}\` | **HY OAS:** \`${r.hy_oas ?? 0}bps\`\n` +
    `**SPX 5D:** \`${(r.spx_chg ?? 0).toFixed(2)}%\` | **Gold 5D:** \`${(r.gold_chg ?? 0).toFixed(
      2
    )}%\`\n\n` +
    `?? **Trading Plan:**\n_${plans[regime] || plans.NEUTRAL}_`;
  return { color, title: "Macro Regime", description: desc, ...macroEmbedChrome() };
}

function buildSetups(data: NormalizedData): DiscordEmbed {
  if (!data.best_pairs_available || !data.best_pairs) {
    return unavailableBlock("?? Top Setups (Macro + Structural)");
  }
  const pairs = data.best_pairs;
  const cbs = data.central_banks || [];
  const lines: string[] = [];
  for (const p of pairs.slice(0, 5)) {
    const pairStr = p.pair || "";
    const clean = pairStr.replace("Long ", "").replace("Short ", "");
    let carry = 0;
    const parts = clean.split("/");
    if (parts.length === 2) {
      const [base, quote] = parts;
      carry =
        pairStr.includes("Long")
          ? extractRate(cbs, base) - extractRate(cbs, quote)
          : extractRate(cbs, quote) - extractRate(cbs, base);
    }
    const icon = pairStr.includes("Long") ? "??" : "??";
    // Ticket: entry / stop / target / size, plus the state and flow read, so
    // the alert can be acted on without opening the app.
    const tk = p.ticket;
    const ticketLine = tk
      ? `\n? ${tk.state} / ${tk.action} ? flows ${tk.flow_score >= 0 ? "+" : ""}${tk.flow_score}` +
        `\n? Entry \`${tk.entry}\` Stop \`${tk.stop}\` Target \`${tk.target}\`` +
        ` ? ${tk.lots >= 0.01 ? `${tk.lots.toFixed(2)} lots` : `${tk.units} units`} ? $${tk.risk_usd.toFixed(0)} risk`
      : "";
    lines.push(
      `${icon} **${pairStr} \`[H4/H1 Execution]\`** | ${p.confidence || "Medium"} Confidence\n` +
        `? Score ?: \`+${p.score_diff ?? 0}\` | Carry ?: \`${carry >= 0 ? "+" : ""}${carry.toFixed(
          2
        )}%\`` +
        ticketLine
    );
  }
  return {
    color: COLOR.green,
    title: "Top Setups \u2014 macro + structure",
    description: lines.join("\n\n") || "_No high-probability setups right now._",
  };
}

function buildCentralBanks(data: NormalizedData): DiscordEmbed {
  if (!data.central_banks_available || !data.central_banks) {
    return unavailableBlock("??? Central Bank Matrix");
  }
  const lines = data.central_banks.map((cb) => {
    const ccy = cb.currency || "USD";
    const current = safeFloat(cb.policy_rate, 0);
    const pathStr = String(cb.rate_change || "0bp")
      .replace("bp", "")
      .replace("+", "");
    const target =
      Number.isFinite(parseFloat(pathStr))
        ? current + parseFloat(pathStr) / 100
        : current;
    return (
      `${FLAGS[ccy] || "???"} **${cb.bank_name || "Bank"}** | ` +
      `Current: \`${current.toFixed(2)}%\` | Target (3M): \`${target.toFixed(
        2
      )}%\` | Bias: ${cb.bias || "NEUTRAL"}`
    );
  });
  return {
    color: COLOR.blue,
    title: "Central Bank Matrix",
    description: lines.join("\n\n") || "_No CB data found._",
  };
}

function buildCentralBankDivergence(data: NormalizedData): DiscordEmbed {
  if (!data.central_banks_available || !data.central_banks) {
    return unavailableBlock("?? Central Bank Divergence (Macro Swing Setups)");
  }
  const cbs = new Map(data.central_banks.map((cb) => [cb.currency, cb]));
  const divs: string[] = [];
  const pairsToCheck: Array<[string, string, string]> = [
    ["GBP", "JPY", "BoE vs BoJ ? carry demand intact"],
    ["GBP", "CHF", "BoE vs SNB ? BoE hawkish, SNB cutting"],
    ["AUD", "JPY", "RBA vs BoJ ? supports AUD carry"],
    ["USD", "JPY", "Fed vs BoJ ? yield differential wide"],
    ["EUR", "JPY", "ECB vs BoJ ? ECB normalising"],
  ];
  for (const [base, quote, note] of pairsToCheck) {
    const bc = cbs.get(base);
    const qc = cbs.get(quote);
    if (!bc || !qc) continue;
    const diff = safeFloat(bc.policy_rate, 0) - safeFloat(qc.policy_rate, 0);
    const bb = String(bc.bias || "NEUTRAL").toUpperCase();
    const qb = String(qc.bias || "NEUTRAL").toUpperCase();
    if (bb === qb && Math.abs(diff) < 1.0) continue;
    let arrow: string;
    if (diff >= 2.0) arrow = "?? Long";
    else if (diff <= -2.0) arrow = "?? Short";
    else if (
      (bb === "HAWKISH" || bb === "NEUTRAL") &&
      (qb === "DOVISH" || qb === "NEUTRAL")
    )
      arrow = "?? Long";
    else arrow = "?? Short";
    const zone = arrow.includes("Long") ? "Discount" : "Premium";
    divs.push(
      `${arrow} **${base}/${quote}** \`${diff >= 0 ? "+" : ""}${diff.toFixed(
        2
      )}%\` rate gap\n` +
        `? _Rationale:_ ${note}\n` +
        `? _Execution:_ \`H4 / H1\` | _Hold Time:_ \`Swing (1-3 Wks)\`\n` +
        `? _Best Entry:_ \`Await H4/H1 FVG/OB in Daily ${zone}\`\n`
    );
  }
  return {
    color: COLOR.purple,
    title: "Central Bank Divergence",
    description: divs.slice(0, 5).join("") || "_No significant divergences._",
  };
}

function buildCotSummary(data: NormalizedData): DiscordEmbed {
  if (!data.cot_available || !data.cot) {
    return unavailableBlock("?? COT Positioning ? Institutional Bias");
  }
  const cot = data.cot;
  const entries = Object.entries(cot)
    .filter(([ccy]) => ccy in FLAGS)
    .sort((a, b) => (b[1].percentile ?? 0.5) - (a[1].percentile ?? 0.5));
  const lines = entries.map(([ccy, d]) => {
    const net = d.net_long_k ?? 0;
    const pct = d.percentile ?? 0.5;
    const bar = scoreBar(Math.round(pct * 100), 6);
    const crowded = d.crowded ? " ?? Crowded" : "";
    return (
      `${FLAGS[ccy] || ""} *${ccy}* Net \`${net >= 0 ? "+" : ""}${net.toFixed(1)}K\` ` +
      `Pctl \`${Math.round(pct * 100)}%\` \`${bar}\`${crowded}`
    );
  });
  return {
    color: COLOR.purple,
    title: "COT Positioning",
    description: lines.join("\n") || "_(No parseable COT data)_",
  };
}

function buildIntermarket(data: NormalizedData): DiscordEmbed {
  if (!data.intermarket_available || !data.intermarket) {
    return unavailableBlock("?? Intermarket Flows");
  }
  const lines = data.intermarket.slice(0, 6).map((r) => {
    const emoji = r.status === "Reinforcing" ? "??" : "??";
    const chg = (r as { chg_1m?: number; chg?: number }).chg_1m ?? (r as { chg?: number }).chg ?? 0;
    return (
      `${emoji} **${r.asset}** ? **${r.ccy}** Corr \`${(r.corr ?? 0).toFixed(2)}\` ` +
      `1M \`${pctStr(chg)}\``
    );
  });
  return {
    color: COLOR.purple,
    title: "Intermarket Flows",
    description: lines.join("\n") || "_No intermarket data_",
  };
}

function buildPairAnalysis(data: NormalizedData): DiscordEmbed {
  if (!data.pair_analysis_available || !data.pair_analysis) {
    return unavailableBlock("?? AI Pair Analysis Overview");
  }
  const pa = data.pair_analysis;
  const lines: string[] = [];
  for (const pair of [
    "EUR/USD",
    "GBP/USD",
    "USD/JPY",
    "AUD/USD",
    "USD/CAD",
    "NZD/USD",
  ]) {
    const info = pa[pair];
    if (!info) continue;
    const score = info.score ?? 50;
    const bar = scoreBar(score, 6);
    const note = (info.note || "").slice(0, 80);
    lines.push(
      `${biasEmoji(info.bias)} **${pair}** \`${score}/100\` ? ${info.label || "Neutral"}\n` +
        `? \`${bar}\` ${note}...`
    );
  }
  return {
    color: COLOR.green,
    title: "Pair Analysis Overview",
    description: lines.join("\n\n") || "_No pair data_",
  };
}

function buildNewsWithImpact(data: NormalizedData): DiscordEmbed[] {
  const embeds: DiscordEmbed[] = [];
  const news = data.news || [];
  if (!news.length) {
    return [
      {
        color: COLOR.amber,
        title: "Live FX Newsfeed",
        description: "? **No live news data. Check your news API source.**",
      },
    ];
  }
  const summaryLines: string[] = [];
  const highImpact: NewsItem[] = [];
  for (const n of news.slice(0, 8)) {
    const imp = String(n.impact || "Low").toUpperCase();
    const sent = n.sentiment || "Neutral";
    const ccy = n.currency || "MACRO";
    const emoji =
      sent === "Bullish" ? "??" : sent === "Bearish" ? "??" : "?";
    const impTag = imp === "HIGH" ? `**[${imp}]**` : `[${imp}]`;
    summaryLines.push(`${impTag} ${emoji} **${ccy}** ${n.title || ""}`);
    if (imp === "HIGH") highImpact.push(n);
  }
  embeds.push({
    color: COLOR.amber,
    title: "Live FX Newsfeed",
    description: summaryLines.join("\n\n"),
  });
  for (const n of highImpact.slice(0, 4)) {
    const ccy = n.currency || "USD";
    const sent = n.sentiment || "Neutral";
    const title = n.title || "";
    const source = n.source || "";
    const reltime = n.relative_time || "";
    const imp = getNewsPairImpact(ccy, String(sent), title);
    const color =
      sent === "Bullish" ? COLOR.green : sent === "Bearish" ? COLOR.red : COLOR.amber;
    const sentEm = sent === "Bullish" ? "??" : sent === "Bearish" ? "??" : "??";
    let desc =
      `${sentEm} **Sentiment:** \`${sent}\` | **Currency:** \`${ccy}\` | ?? \`${reltime}\`\n` +
      `${"?".repeat(40)}\n` +
      `**?? Event:** ${title}\n\n` +
      `**?? Directly Affected Pairs:**\n${imp.pair_signals.join("\n") || "_None identified_"}\n\n` +
      `**?? Market Rationale:**\n_${imp.rationale}_\n\n` +
      `**?? Trade Implication:**\n_Wait for H4/H1 confirmation (FVG, OB, or liquidity sweep) ` +
      `before entry. News is directional bias only ? not an entry signal._`;
    if (source) desc += `\n\n?? _Source: ${source}_`;
    embeds.push({
      color,
      title: `News Impact \u2014 ${ccy}`,
      description: desc,
    });
  }
  return embeds;
}

function buildCalendar(data: NormalizedData): DiscordEmbed {
  const events = data.calendar || [];
  if (!events.length) {
    return {
      color: COLOR.blue,
      title: "Today's Economic Calendar",
      description:
        "? **No calendar data available.** Check Trading Economics API key or data pipeline.",
    };
  }
  const lines = events.slice(0, 8).map((e) => {
    const imp = String(e.importance || "low").toLowerCase();
    const dot = imp === "high" ? "??" : imp === "medium" ? "??" : "?";
    const ccy = e.currency || "?";
    const detail = e.forecast ? ` Fcst \`${e.forecast}\` Prev \`${e.previous || ""}\`` : "";
    const actual = e.actual ? ` ? \`${e.actual}\`` : "";
    const eventText = (e.event || "").slice(0, 40);
    return `${dot} \`${e.time || ""}\` **${ccy}** ? ${eventText}${detail}${actual}`;
  });
  return {
    color: COLOR.blue,
    title: "Today's Economic Calendar",
    description: `${lines.join("\n")}\n\n_Source: data pipeline_`,
  };
}

function buildMonitorSummary(data: NormalizedData): DiscordEmbed {
  const pairs = data.best_pairs_available ? data.best_pairs || [] : [];
  const lines = [
    "**?? Timeframe Matrix:**",
    "? Analysis TF: `Daily (D1) / Weekly (W1)`",
    "? Execution TF: `4-Hour (H4) / 1-Hour (H1)`",
    "???????????????????????????????????",
    "**?? WAIT FOR CONFIRMATION ON:**",
  ];
  if (pairs.length > 0) {
    const top = pairs[0];
    lines.push(
      `? **${top.pair}** ? [${top.confidence || "Low"} confidence]\n` +
        `  ? Confirm with: SMC Order Block / FVG entry on H4/H1 aligning with this HTF bias.`
    );
  }
  if (pairs.length > 1) {
    lines.push(
      `? Also monitor: ${pairs
        .slice(1, 4)
        .map((p) => p.pair)
        .join(", ")}`
    );
  }
  if (pairs.length === 0) {
    lines.push("_No active setups to monitor ? await data refresh._");
  }
  return {
    color: COLOR.amber,
    title: "What to Watch",
    description: lines.join("\n"),
  };
}

function buildGlossary(): DiscordEmbed[] {
  const sections1: Record<string, string[]> = {
    "?? Market Structure / SMC": [
      "FVG",
      "OB",
      "SMC",
      "BOS",
      "CHOCH",
      "MSB",
      "HTF",
      "LTF",
      "H4/H1",
      "D1/W1",
      "Premium",
      "Discount",
      "Liquidity",
      "Sweep",
    ],
    "?? Macro Indicators": [
      "VIX",
      "HY OAS",
      "SPX",
      "NFP",
      "CPI",
      "PCE",
      "GDP",
      "PMI",
      "ISM",
      "HICP",
    ],
    "??? Central Banks": [
      "Fed",
      "ECB",
      "BoE",
      "BoJ",
      "RBA",
      "BoC",
      "RBNZ",
      "SNB",
      "FOMC",
      "MPC",
    ],
  };
  const sections2: Record<string, string[]> = {
    "?? COT / Positioning": ["COT", "CFTC", "Net Long K", "Pctl", "Crowded"],
    "?? Intermarket": ["Corr", "WTI", "DXY", "UST"],
    "?? Trade / Analysis Terms": [
      "Carry",
      "Score ?",
      "Regime",
      "Swing",
      "Bias",
      "VWAP",
      "HTF Bias",
    ],
  };

  function buildSectionText(sectionMap: Record<string, string[]>): string {
    const parts: string[] = [];
    for (const [header, keys] of Object.entries(sectionMap)) {
      const entries: string[] = [];
      for (const k of keys) {
        const defn = GLOSSARY[k] || "";
        if (defn) entries.push(`**\`${k}\`** ? ${defn}`);
      }
      if (entries.length) parts.push(`**${header}**\n${entries.join("\n")}`);
    }
    return parts.join("\n\n");
  }

  return [
    {
      color: COLOR.cyan,
      title: "Glossary \u2014 Market Structure, Macro & Central Banks",
      description: buildSectionText(sections1),
      ...macroEmbedChrome("Glossary 1 of 2"),
    },
    {
      color: COLOR.cyan,
      title: "Glossary \u2014 COT, Intermarket & Trade Terms",
      description: buildSectionText(sections2),
      ...macroEmbedChrome("Glossary 2 of 2"),
    },
  ];
}

function buildDeltaAlerts(data: NormalizedData): DiscordEmbed[] {
  const allEvents = data.calendar || [];
  const out: DiscordEmbed[] = [];
  for (const evt of allEvents) {
    const surprise = computeSurprise(evt);
    if (!surprise) continue;
    const ccy = surprise.currency;
    let sent: "Bullish" | "Bearish" =
      surprise.direction === "BEAT" ? "Bullish" : "Bearish";
    const evtName = surprise.event;
    if (/UNEMPLOYMENT|JOBLESS/.test(evtName.toUpperCase())) {
      sent = surprise.direction === "BEAT" ? "Bearish" : "Bullish";
    }
    const imp = getNewsPairImpact(ccy, sent, evtName);
    const color = sent === "Bullish" ? COLOR.green : COLOR.red;
    const sign = surprise.delta > 0 ? "+" : "";
    const emoji = sent === "Bullish" ? "??" : "??";
    const desc =
      `? **${surprise.magnitude} ${surprise.direction}** ? \`${evtName}\` (${ccy})\n` +
      `${"?".repeat(40)}\n` +
      `?? **Actual:** \`${surprise.actual}\` | **Forecast:** \`${surprise.forecast}\` | ` +
      `**Delta:** \`${sign}${surprise.delta.toFixed(2)}\`\n\n` +
      `**?? Pair Impact:**\n${imp.pair_signals.join("\n") || "_Monitor relevant pairs_"}\n\n` +
      `**?? Rationale:**\n_${imp.rationale}_\n\n` +
      `**?? Execution:**\n_Bias confirmed ? look for H4/H1 FVG or OB entry. ` +
      `Reduce size near key round numbers and VWAP. Respect HTF structure._`;
    out.push({
      color,
      title: `Economic Surprise ? ${emoji} ${ccy} ${sent.toUpperCase()}`,
      description: desc,
    });
  }
  return out;
}

// ??? Notification log helper (shared with telegram notifier) ??????????????

export async function logNotification(args: {
  channel: "discord" | "telegram";
  messageType: "full" | "alert" | "summary";
  payload: unknown;
  status: "ok" | "failed" | "skipped";
  error?: string;
}): Promise<string> {
  try {
    const row = await db.qmNotificationLog.create({
      data: {
        channel: args.channel,
        messageType: args.messageType,
        payload: JSON.stringify(args.payload).slice(0, 65535),
        status: args.status,
        error: args.error || null,
      },
    });
    return row.id;
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error(`[NOTIFY] logNotification failed: ${msg}`);
    return "";
  }
}

// ??? HTTP send helper ?????????????????????????????????????????????????????

async function sendEmbeds(
  webhook: string,
  embeds: DiscordEmbed[]
): Promise<{ ok: boolean; error?: string }> {
  for (let i = 0; i < embeds.length; i += 2) {
    const chunk = embeds.slice(i, i + 2);
    try {
      const resp = await fetch(webhook, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ embeds: chunk }),
        // 10s timeout via AbortController
        signal: AbortSignal.timeout(10_000),
      });
      if (resp.status !== 200 && resp.status !== 204) {
        const text = await resp.text().catch(() => "");
        return { ok: false, error: `Discord returned ${resp.status}: ${text.slice(0, 200)}` };
      }
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      return { ok: false, error: msg };
    }
    // Discord rate-limit: 1s between chunked posts (Python: time.sleep(1.0))
    await new Promise((r) => setTimeout(r, 1000));
  }
  return { ok: true };
}

// ??? DiscordFXNotifier class ??????????????????????????????????????????????

export class DiscordFXNotifier {
  config: Required<DiscordNotifierConfig>;

  constructor(config?: Partial<DiscordNotifierConfig>) {
    this.config = {
      // Primary Discord webhook for AI briefing + macro summary notifications.
      // Falls back to CRAWLER_WEBHOOK_URL (the documented secondary webhook
      // in .env.example) if DISCORD_WEBHOOK_URL is not set ? that way users
      // who only set the crawler webhook still receive notifications.
      webhookUrl:
        config?.webhookUrl ??
        getDiscordWebhook("macro").url ??
        process.env.CRAWLER_WEBHOOK_URL ??
        "",
      alphaVantageKey:
        config?.alphaVantageKey ?? process.env.ALPHA_VANTAGE_KEY ?? "",
      tradingEconKey:
        config?.tradingEconKey ?? process.env.TRADING_ECONOMICS_KEY ?? "",
      fredKey: config?.fredKey ?? process.env.FRED_API_KEY ?? "",
      nasdaqDataKey:
        config?.nasdaqDataKey ?? process.env.NASDAQ_DATA_LINK_KEY ?? "",
      intervalHours: config?.intervalHours ?? INTERVAL_HOURS,
    };
  }

  /** Resolve webhook URL ? returns "" if missing/placeholder. */
  protected resolveWebhook(): string {
    const wh = this.config.webhookUrl;
    if (!wh || wh.includes("YOUR_DISCORD")) return "";
    return wh;
  }

  /**
   * Send the full 4-hour dashboard. Mirrors Python `send_4h_update(delta_only=False)`.
   *
   * If `payload` is omitted, the latest snapshot is read from Prisma.
   */
  async sendFullReport(payload?: MacroDataPayload | null): Promise<SendResult> {
    const data = payload ?? (await getMacroSnapshot());
    if (!data) {
      return { ok: false, reason: "no macro snapshot available" };
    }
    const wh = this.resolveWebhook();
    if (!wh) {
      console.warn("[DISCORD] DISCORD_WEBHOOK_URL not set ? skipping send.");
      const logId = await logNotification({
        channel: "discord",
        messageType: "full",
        payload: { timestamp: data.timestamp, skipped: true },
        status: "skipped",
        error: "no webhook configured",
      });
      return { ok: false, reason: "no webhook configured", webhook: logId };
    }

    const normalized = normalizePayload(data);

    // 1. Economic surprise / delta alerts (sent first, like Python)
    const deltaEmbeds = buildDeltaAlerts(normalized);
    if (deltaEmbeds.length) {
      console.log(`[DISCORD] ? Sending ${deltaEmbeds.length} surprise alert(s)...`);
      await sendEmbeds(wh, deltaEmbeds);
      await new Promise((r) => setTimeout(r, 1500));
    }

    // 2. Build the full dashboard
    const newsEmbeds = buildNewsWithImpact(normalized);
    const glossaryEmbeds = buildGlossary();

    const embeds: DiscordEmbed[] = [];
    embeds.push(buildRegime(normalized));
    embeds.push(buildSetups(normalized));
    embeds.push(buildCentralBanks(normalized));
    embeds.push(buildCentralBankDivergence(normalized));
    embeds.push(buildCotSummary(normalized));
    embeds.push(buildIntermarket(normalized));
    embeds.push(buildPairAnalysis(normalized));
    embeds.push(buildMonitorSummary(normalized));
    embeds.push(...newsEmbeds);
    embeds.push(...glossaryEmbeds);
    // Stamp every macro card with author/timestamp/footer (builders that
    // already set a footer keep theirs). One bundle, one look.
    for (const e of embeds) {
      const chrome = macroEmbedChrome();
      e.author = e.author ?? chrome.author;
      e.timestamp = e.timestamp ?? chrome.timestamp;
      e.footer = e.footer ?? chrome.footer;
    }

    console.log(
      `[DISCORD] Sending ${embeds.length} embeds (${newsEmbeds.length} news, 2 glossary)...`
    );
    const result = await sendEmbeds(wh, embeds);

    const logId = await logNotification({
      channel: "discord",
      messageType: "full",
      payload: { embedCount: embeds.length, timestamp: data.timestamp },
      status: result.ok ? "ok" : "failed",
      error: result.error,
    });

    if (result.ok) {
      console.log("[DISCORD] ? Dashboard delivered successfully.");
      return { ok: true, embeds: embeds.length, webhook: logId };
    }
    return { ok: false, error: result.error, embeds: embeds.length, webhook: logId };
  }

  /**
   * Send only economic surprise / delta alerts. Mirrors Python
   * `send_4h_update(delta_only=True)`.
   */
  async sendAlert(payload?: MacroDataPayload | null): Promise<SendResult> {
    const data = payload ?? (await getMacroSnapshot());
    if (!data) return { ok: false, reason: "no macro snapshot available" };
    const wh = this.resolveWebhook();
    if (!wh) {
      console.warn("[DISCORD] DISCORD_WEBHOOK_URL not set ? skipping alert.");
      const logId = await logNotification({
        channel: "discord",
        messageType: "alert",
        payload: { timestamp: data.timestamp, skipped: true },
        status: "skipped",
        error: "no webhook configured",
      });
      return { ok: false, reason: "no webhook configured", webhook: logId };
    }

    const normalized = normalizePayload(data);
    const deltaEmbeds = buildDeltaAlerts(normalized);
    if (!deltaEmbeds.length) {
      const logId = await logNotification({
        channel: "discord",
        messageType: "alert",
        payload: { timestamp: data.timestamp, noSurprises: true },
        status: "ok",
      });
      return { ok: true, embeds: 0, webhook: logId };
    }

    console.log(`[DISCORD] ? Sending ${deltaEmbeds.length} surprise alert(s)...`);
    const result = await sendEmbeds(wh, deltaEmbeds);
    const logId = await logNotification({
      channel: "discord",
      messageType: "alert",
      payload: { embedCount: deltaEmbeds.length, timestamp: data.timestamp },
      status: result.ok ? "ok" : "failed",
      error: result.error,
    });
    return {
      ok: result.ok,
      embeds: deltaEmbeds.length,
      error: result.error,
      webhook: logId,
    };
  }

  /**
   * Send a lightweight summary ? regime + best pairs + monitor. Useful for
   * quick pings between full dashboard runs.
   */
  async sendSummary(payload?: MacroDataPayload | null): Promise<SendResult> {
    const data = payload ?? (await getMacroSnapshot());
    if (!data) return { ok: false, reason: "no macro snapshot available" };
    const wh = this.resolveWebhook();
    if (!wh) {
      console.warn("[DISCORD] DISCORD_WEBHOOK_URL not set ? skipping summary.");
      const logId = await logNotification({
        channel: "discord",
        messageType: "summary",
        payload: { timestamp: data.timestamp, skipped: true },
        status: "skipped",
        error: "no webhook configured",
      });
      return { ok: false, reason: "no webhook configured", webhook: logId };
    }
    const normalized = normalizePayload(data);
    const embeds: DiscordEmbed[] = [
      buildRegime(normalized),
      buildSetups(normalized),
      buildMonitorSummary(normalized),
    ];

    const result = await sendEmbeds(wh, embeds);
    const logId = await logNotification({
      channel: "discord",
      messageType: "summary",
      payload: { embedCount: embeds.length, timestamp: data.timestamp },
      status: result.ok ? "ok" : "failed",
      error: result.error,
    });
    return {
      ok: result.ok,
      embeds: embeds.length,
      error: result.error,
      webhook: logId,
    };
  }
}

// ??? Convenience singleton + maybeNotifyBoth helper ??????????????????????

let _notifier: DiscordFXNotifier | null = null;
function getNotifier(): DiscordFXNotifier {
  if (!_notifier) _notifier = new DiscordFXNotifier();
  return _notifier;
}

/**
 * Called at the end of `runMacroPipeline()` when
 * `process.env.AUTO_NOTIFY_AFTER_MACRO_RUN === "true"`. Sends both Discord
 * and Telegram notifications with the latest payload, then logs the result.
 *
 * Re-exported here so the macro engine imports a single helper.
 */
export async function maybeNotifyBoth(
  payload?: MacroDataPayload | null
): Promise<{ discord: SendResult; telegram: SendResult; logId: string }> {
  // Lazy import to avoid a hard circular dep on the telegram module at boot.
  const { TelegramNotifier } = await import("./notifier-telegram");

  const discord = getNotifier();
  const telegram = new TelegramNotifier();

  const [discordRes, telegramRes] = await Promise.all([
    discord.sendFullReport(payload),
    telegram.sendMacroReport(payload),
  ]);

  // Best-effort aggregate log row (individual channels already logged).
  const logId = await logNotification({
    channel: "discord",
    messageType: "full",
    payload: {
      discord: discordRes,
      telegram: telegramRes,
      aggregate: true,
    },
    status:
      discordRes.ok && telegramRes.ok
        ? "ok"
        : !discordRes.ok && !telegramRes.ok
        ? "failed"
        : "ok",
    error: discordRes.error || telegramRes.error,
  });

  return { discord: discordRes, telegram: telegramRes, logId };
}

// ??? Re-exports for API routes ?????????????????????????????????????????????

export {
  buildCalendar,
  buildCentralBankDivergence,
  buildCentralBanks,
  buildCotSummary,
  buildDeltaAlerts,
  buildGlossary,
  buildIntermarket,
  buildMonitorSummary,
  buildNewsWithImpact,
  buildPairAnalysis,
  buildRegime,
  buildSetups,
};
