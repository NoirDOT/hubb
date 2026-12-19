// ─── Implications map — the real "macro brain." ─────────────────────────────
// One short entry per Tier‑1 indicator/event. Covers why markets care, what counts
// as a surprise, transmission by regime, and common traps. This doubles as training
// data for the small model: engine output + map entry → report.
//
// IMPORTANT: dates and event names are ANONYMIZED. Only event_code is retained so the
// base model does not leak 2008/2020/2022 memorisation. Actual release dates are stored
// in the engine's event table (UTC), not in this map.
//
// Structure (one entry per Tier‑1 release):
//   event_code  — machine‑readable key (e.g. US_CPI)
//   currency    — 3‑letter currency code
//   tier        — A / B / C importance
//   why_markets_care — 1‑sentence summary of the transmission channel
//   surprise_threshold — numeric z‑score or % that the engine compares against
//   transmission_by_regime — 3 short strings: tightening, easing, growth_shock
//   common_traps — array of 2‑3 typical mixed‑signal failure modes
//   invalidation — the single data point that would flip the view
//
// The map is deliberately compact: 200‑300 words total. It is NOT a replacement for
// the quant engine; it is the knowledge layer the engine + LLM both read from.
//
// Sources: converted from Module 6 (High‑Impact Data) and Module 12 (Risk Regimes) of
// the study guide, with regime labels derived from the existing HMM / DFF label in
// news‑study.ts / regime.ts. Traps are distilled from the "small models stumble on
// conflicting signals" section of the blueprint.

export interface ImplicationEntry {
  event_code: string;
  currency: string;
  tier: "A" | "B" | "C";
  why_markets_care: string;
  surprise_threshold: string;
  transmission_by_regime: {
    tightening: string;
    easing: string;
    growth_shock: string;
  };
  common_traps: string[];
  invalidation: string;
}

// ── Tier‑1 entries (15 events). One entry per line. ──────────────────────────

export const IMPLICATIONS_MAP: ImplicationEntry[] = [
  {
    event_code: "US_CPI",
    currency: "USD",
    tier: "A",
    why_markets_care:
      "Core CPI drives Fed rate‑hike expectations; real‑rate direction is the single strongest predictor of USD moves.",
    surprise_threshold: "core CPI MoM > 0.2% or YoY > consensus + 0.3pp",
    transmission_by_regime: {
      tightening: "Hot CPI + tightening stance → USD rally 50–100 pips vs G10.",
      easing: "Cold CPI + easing stance → USD drop 50–100 pips vs G10.",
      growth_shock: "Hot CPI in growth‑shock regime → mixed; USD may rally initially then fade as recession fears dominate.",
    },
    common_traps: [
      "Headline beat + core miss → market ignores headline, focuses on core.",
      "Hot CPI + weak jobs → conflicting signals; model must weight by regime.",
      "Shelter component lag → headline can be hot while supercore is cold.",
    ],
    invalidation: "If core CPI beats but 10‑year TIPS yield falls, the real‑rate story breaks — USD may not rally.",
  },
  {
    event_code: "US_NFP",
    currency: "USD",
    tier: "A",
    why_markets_care:
      "Non‑farm payrolls are the monthly labor‑market barometer; headline + wages + participation together set the Fed path.",
    surprise_threshold: "NFP > consensus + 30k OR wage growth surprise > 0.1pp",
    transmission_by_regime: {
      tightening: "Strong NFP + strong wages → USD rally; market prices faster Fed hikes.",
      easing: "Weak NFP + weak wages → USD drop; market prices Fed cuts.",
      growth_shock: "Strong NFP in growth‑shock regime → initially USD up, but equities may rally on growth confidence.",
    },
    common_traps: [
      "Headline beat + prior revisions down → market may have already priced the miss.",
      "NFP + unemployment mixed → e.g. jobs up but participation down → sector‑specific, not economy‑wide.",
      "Friday NFP followed by revised prior months → reaction can reverse next week.",
    ],
    invalidation: "If NFP beats but average hourly earnings miss significantly, the wage‑inflation channel breaks.",
  },
  {
    event_code: "US_PPI",
    currency: "USD",
    tier: "B",
    why_markets_care:
      "Producer prices lead CPI with a lag; a sustained move feeds into headline CPI and rate expectations.",
    surprise_threshold: "PPI MoM > 0.3% or YoY > consensus + 0.5pp",
    transmission_by_regime: {
      tightening: "Hot PPI → feeds CPI → USD rally if real rates rise.",
      easing: "Cold PPI → lowflation concern → USD weak if market expects delayed hikes.",
      growth_shock: "Hot PPI in growth‑shock regime → stagflation risk; USD move uncertain.",
    },
    common_traps: [
      "PPI core vs headline distinction — energy shock can distort headline.",
      "One‑month PPI move rarely persists; market cares about trend, not level.",
    ],
    invalidation: "If PPI beats but crude oil falls, the cost‑push story may be short‑lived.",
  },
  {
    event_code: "US_PCE",
    currency: "USD",
    tier: "B",
    why_markets_care:
      "Fed's preferred inflation gauge; lagging CPI but less volatile, so policy reacts to it.",
    surprise_threshold: "Core PCE YoY > consensus + 0.25pp",
    transmission_by_regime: {
      tightening: "Hot PCE → Fed holds/delays cuts → USD modest rally.",
      easing: "Cold PCE → Fed cuts priced sooner → USD drop.",
      growth_shock: "Hot PCE + slowing growth → stagflation concern; USD move depends on Fed reaction function.",
    },
    common_traps: [
      "PCE weights differ from CPI — shelter and medical have different shares.",
      "One print rarely changes Fed policy; look at the trend over 3–6 months.",
    ],
    invalidation: "If PCE beats but Fed guidance is dovish, the market will price guidance over the number.",
  },
  {
    event_code: "EUR_HICP",
    currency: "EUR",
    tier: "A",
    why_markets_care:
      "ECB's single mandate is price stability; Euro‑zone inflation drives the rate path and EUR moves.",
    surprise_threshold: "HICP core YoY > consensus + 0.3pp",
    transmission_by_regime: {
      tightening: "Hot HICP → ECB hike bias → EUR rally vs USD, GBP.",
      easing: "Cold HICP → ECB cut bias → EUR drop vs USD, GBP.",
      growth_shock: "Hot HICP in growth‑shock regime → EUR may initially rally on hike chance, then fade if growth concerns overwhelm.",
    },
    common_traps: [
      "Euro‑zone data is aggregate; Germany and France can diverge significantly.",
      "Energy prices drive much of the move; strip them to see core signal.",
    ],
    invalidation: "If HICP beats but ECB guidance is explicitly dovish, the market will follow guidance.",
  },
  {
    event_code: "UK_CPI",
    currency: "GBP",
    tier: "A",
    why_markets_care:
      "BoE has a 2% inflation target set by government; CPI is the primary gauge for rate decisions.",
    surprise_threshold: "CPI core YoY > consensus + 0.25pp",
    transmission_by_regime: {
      tightening: "Hot CPI → BoE hike bias → GBP rally vs EUR, USD (if USD weak).",
      easing: "Cold CPI → BoE cut bias → GBP drop.",
      growth_shock: "Hot CPI + weak growth → BoE may stay on hold; GBP move depends on forward guidance.",
    },
    common_traps: [
      "UK data is volatile; one month does not a regime make.",
      "Post‑Brexit trade frictions add noise to the inflation signal.",
    ],
    invalidation: "If CPI beats but BoE minutes are explicitly dovish, the market will follow minutes.",
  },
  {
    event_code: "JPY_CPI",
    currency: "JPY",
    tier: "B",
    why_markets_care:
      "BoJ's YCC policy makes CPI less direct, but persistent inflation eventually pressures policy normalization.",
    surprise_threshold: "CPI YoY > consensus + 0.2pp",
    transmission_by_regime: {
      tightening: "Hot CPI → eventual YCC tweak → JPY rally (carry unwind).",
      easing: "Cold CPI → YCC unchanged → JPY stable or weak on carry trade.",
      growth_shock: "Hot CPI in growth‑shock regime → mixed; JPY may rally as safe haven initially.",
    },
    common_traps: [
      "JPY is a funding currency; surprise moves often unwind carry trades rather than reflect policy.",
      "BoJ policy changes are slow; CPI surprise rarely triggers immediate action.",
    ],
    invalidation: "If CPI beats but BoJ governor explicitly says YCC unchanged, the market accepts the forward guidance.",
  },
  {
    event_code: "FOMC_RATE",
    currency: "USD",
    tier: "A",
    why_markets_care:
      "The rate decision itself sets the policy stance; the SEP/dot plot and statement move markets more.",
    surprise_threshold: "Rate decision delta > 0 (hike / cut vs last meeting) OR dot‑plot median shift > 10bps",
    transmission_by_regime: {
      tightening: "Hawkish hike / dot‑plot shift → USD rally across board.",
      easing: "Dovish cut / dot‑plot shift → USD drop across board.",
      growth_shock: "Hike in growth‑shock regime → USD may rally initially, then risk assets may sell off on growth fears.",
    },
    common_traps: [
      "Rate decision without statement change → market may discount the move.",
      "Dot‑plot is forward‑looking; markets price the median 3‑meeting ahead, not the next meeting.",
    ],
    invalidation: "If the hike is announced but the statement removes the word \"higher rates for longer,\" the view turns dovish.",
  },
  {
    event_code: "ECC_STATEMENT",
    currency: "EUR",
    tier: "A",
    why_markets_care:
      "ECB statement + press conference drive EUR moves; rate decision is often priced in advance.",
    surprise_threshold: "Statement diff summary word count change > 20% vs last meeting OR \"hawkish/dovish\" keyword shift",
    transmission_by_regime: {
      tightening: "Hawkish statement → EUR rally; market prices fewer cuts or earlier hikes.",
      easing: "Dovish statement → EUR drop; market prices more cuts or earlier cuts.",
      growth_shock: "Hawkish statement in growth‑shock regime → EUR may rally initially then fade if growth concerns dominate.",
    },
    common_traps: [
      "Statement language can be \"data dependent\" — market reads this as postponement, not direction.",
      "Press‑conference tone often overrides the written statement.",
    ],
    invalidation: "If the statement is hawkish but the president says \"no rate change expected this year,\" the view turns dovish.",
  },
  {
    event_code: "BOE_STATEMENT",
    currency: "GBP",
    tier: "A",
    why_markets_care:
      "BoE statement + minutes drive GBP moves; similar to ECB but with UK‑specific political noise.",
    surprise_threshold: "Statement diff summary change > 15% vs last meeting OR \"hawkish/dovish\" keyword shift",
    transmission_by_regime: {
      tightening: "Hawkish statement → GBP rally; market prices fewer cuts.",
      easing: "Dovish statement → GBP drop; market prices more cuts.",
      growth_shock: "Hawkish statement in growth‑shock regime → GBP may initially rally then fade if recession fears dominate.",
    },
    common_traps: [
      "UK politics (general election, Brexit negotiations) can override monetary policy signals.",
      "The minutes often contain more nuance than the summary statement.",
    ],
    invalidation: "If the statement is hawkish but minutes show 2‑plus voting doves, the market will side with the minutes.",
  },
  {
    event_code: "BOJ_STATEMENT",
    currency: "JPY",
    tier: "A",
    why_markets_care:
      "BoJ YCC policy and statement drive JPY; the world's largest carry‑funding currency, so moves affect global carry trades.",
    surprise_threshold: "Statement diff summary change > 10% vs last meeting OR YCC tweak (upper bound change)",
    transmission_by_regime: {
      tightening: "YCC upper‑bound hike / tweak → JPY rally; carry trades unwind.",
      easing: "YCC unchanged or lower → JPY weak; carry trades continue.",
      growth_shock: "YCC tweak in growth‑shock regime → JPY may rally on safe‑haven demand, but carry unwind can be disorderly.",
    },
    common_traps: [
      "BoJ is the slowest major central bank; a single statement rarely changes the trend.",
      "YCC changes are often \"forward guidance\" style, not immediate policy action.",
    ],
    invalidation: "If the statement hints at tapering YCC but the governor says \"no timeline,\" the market prices no change.",
  },
  {
    event_code: "US_10Y_TIPs",
    currency: "USD",
    tier: "B",
    why_markets_care:
      "The 10‑year TIPS yield is the best proxy for real interest rates; real rates drive gold, inflation‑linked bonds, and USD real‑value attractiveness.",
    surprise_threshold: "10Y TIPS yield change > 2bps in a single session",
    transmission_by_regime: {
      tightening: "Real rate rise → USD real‑value bid; gold bearish; growth equities under pressure.",
      easing: "Real rate fall → USD real‑value offered; gold bullish; growth equities benefit from lower cost of capital.",
      growth_shock: "Real rate rise in growth‑shock regime → may signal growth concerns; equities can sell off despite higher real rates.",
    },
    common_traps: [
      "Nominal yield rise ≠ real yield rise if inflation expectations also move.",
      "TIPS liquidity can be thin; off‑hours moves may be noisy.",
    ],
    invalidation: "If 10Y TIPS rises but gold also rises, the move is likely demand‑driven (safe haven), not real‑rate‑driven.",
  },
  {
    event_code: "VIX_SPIKE",
    currency: "GLOBAL",
    tier: "B",
    why_markets_care:
      "VIX > 30 signals stress; asset‑class reactions differ: USD, JPY, CHF safe‑haven bid; equities sold; gold bid.",
    surprise_threshold: "VIX daily close > 30 (or +1σ above 20‑day MA)",
    transmission_by_regime: {
      tightening: "VIX spike in tightening regime → USD/JPY safe‑haven bid; carry unwind.",
      easing: "VIX spike in easing regime → equities sold, gold bid, USD mixed.",
      growth_shock: "VIX spike in growth‑shock regime → risk assets sold first, then potential fiscal‑stimulus bid later.",
    },
    common_traps: [
      "VIX spike does not always mean equity sell‑off; low‑vol‑of‑vol regimes can see sharp reversals.",
      "VIX is futures‑based; spot VIX can differ from the close price used for signals.",
    ],
    invalidation: "If VIX spikes but equities rally on the session, the move is likely short‑covering, not regime change.",
  },
];

// ── Helper: find the map entry for a given event code ────────────────────────

export function findImplication(eventCode: string): ImplicationEntry | undefined {
  return IMPLICATIONS_MAP.find((e) => e.event_code === eventCode);
}

// ── Helper: check if a surprise exceeds the threshold ─────────────────────────
// Returns true if the surprise (z‑score) exceeds the absolute threshold.
export function exceedsThreshold(zScore: number, threshold: string): boolean {
  // threshold format examples: "core CPI MoM > 0.2%", "NFP > consensus + 30k", "10Y TIPS yield change > 2bps"
  // Extract the number that follows a comparison operator or a "+", so we do
  // not pick up leading numbers that belong to the event name (e.g. "10Y").
  const m = threshold.match(/[>+]=?\s*([\d.]+)|\+\s*([\d.]+)/);
  const raw = m ? (m[1] ?? m[2] ?? "0") : (threshold.match(/[\d.]+/)?.[0] ?? "0");
  const num = Number(raw);
  if (isNaN(num)) return false;
  return Math.abs(zScore) > num;
}