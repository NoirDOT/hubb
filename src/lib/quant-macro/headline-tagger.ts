// ─── Headline tagger: rules first ────────────────────────────────────────────
//
// Each headline gets:
//   assets  — currency codes and instruments it points at
//   themes  — monetary_policy, inflation, labour, growth, geopolitics, energy, trade, politics
//   impact  — high | medium | low
//
// No model here. A small LLM is only for ambiguous or high-impact items later;
// the rules below cover the common cases and are cheap to run every 30 minutes.

export type HeadlineImpact = "high" | "medium" | "low";

export interface HeadlineTags {
  assets: string[];
  themes: string[];
  impact: HeadlineImpact;
}

const ASSET_RULES: Array<{ asset: string; words: string[] }> = [
  { asset: "USD", words: ["dollar", "usd", "fed", "fomc", "powell", "u.s.", "us ", "treasury", "waller", "williams"] },
  { asset: "EUR", words: ["euro", "eur", "ecb", "lagarde", "eurozone", "euro area", "germany"] },
  { asset: "GBP", words: ["pound", "sterling", "gbp", "boe", "bailey", "uk ", "britain", "england"] },
  { asset: "JPY", words: ["yen", "jpy", "boj", "ueda", "japan"] },
  { asset: "AUD", words: ["aussie", "aud", "rba", "australia"] },
  { asset: "NZD", words: ["kiwi", "nzd", "rbnz", "zealand"] },
  { asset: "CHF", words: ["franc", "chf", "snb", "swiss"] },
  { asset: "CAD", words: ["loonie", "cad", "boc", "canada"] },
  { asset: "CNY", words: ["yuan", "renminbi", "cny", "china", "chinese", "pboc"] },
  { asset: "OIL", words: ["oil", "crude", "brent", "wti", "opec"] },
  { asset: "GOLD", words: ["gold", "bullion"] },
];

const THEME_RULES: Array<{ theme: string; words: string[] }> = [
  { theme: "monetary_policy", words: ["rate decision", "rate cut", "rate hike", "interest rate", "fomc", "federal reserve", "ecb", "boe", "boj", "rba", "snb", "policy", "hawkish", "dovish", "minutes", "statement", "press conference"] },
  { theme: "inflation", words: ["cpi", "inflation", "pce", "ppi", "price index", "disinflation"] },
  { theme: "labour", words: ["nonfarm", "non-farm", "payrolls", "jobs", "unemployment", "jobless", "claims", "wages", "labour", "labor"] },
  { theme: "growth", words: ["gdp", "pmi", "retail sales", "industrial production", "recession", "growth", "confidence", "sentiment", "durable goods"] },
  { theme: "geopolitics", words: ["war", "attack", "missile", "strike", "sanctions", "invasion", "military", "ceasefire", "blockade", "tension", "conflict"] },
  { theme: "energy", words: ["oil", "crude", "gas", "opec", "shipping", "refinery", "pipeline", "strait of hormuz"] },
  { theme: "trade", words: ["tariff", "trade war", "trade deal", "export", "import", "quota"] },
  { theme: "politics", words: ["election", "vote", "budget", "shutdown", "parliament", "impeach", "coalition"] },
];

const HIGH_IMPACT_WORDS = [
  "rate decision",
  "rate cut",
  "rate hike",
  "fomc",
  "cpi",
  "inflation data",
  "nonfarm",
  "non-farm",
  "payrolls",
  "gdp",
  "war",
  "invasion",
  "attack",
  "missile",
  "sanctions",
  "tariff",
  "emergency",
  "default",
  "election",
];

export function tagHeadline(title: string): HeadlineTags {
  const t = ` ${title.toLowerCase()} `;
  const assets: string[] = [];
  const themes: string[] = [];

  for (const { asset, words } of ASSET_RULES) {
    if (words.some((w) => t.includes(w))) assets.push(asset);
  }
  for (const { theme, words } of THEME_RULES) {
    if (words.some((w) => t.includes(w))) themes.push(theme);
  }

  const high = HIGH_IMPACT_WORDS.some((w) => t.includes(w));
  const impact: HeadlineImpact = high
    ? "high"
    : themes.length > 0 || assets.length > 0
      ? "medium"
      : "low";

  return { assets, themes, impact };
}
