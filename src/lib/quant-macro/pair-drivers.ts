import { getFxPair } from "./fx-universe";

// ─── Pair-specific driver map ────────────────────────────────────────────────
//
// Each pair gets a driver map: which macro forces move it and which symbols to
// watch. This keeps a US CPI reaction from being read as the same signal for
// every pair. AUDCHF is risk and China linked; JP225 depends on USD/JPY, yields
// and risk; EURUSD and GBPUSD share USD exposure.

export type DriverKind =
  | "rate_differential"
  | "risk_sentiment"
  | "commodity_link"
  | "usd"
  | "china"
  | "yield";

export interface PairDriverEntry {
  kind: DriverKind;
  description: string;
  watch: string[];
}

export interface PairDriverMap {
  pair: string;
  yahooSymbol: string;
  drivers: PairDriverEntry[];
}

export const PAIR_DRIVERS: PairDriverMap[] = [
  {
    pair: "EURUSD",
    yahooSymbol: "EURUSD=X",
    drivers: [
      { kind: "usd", description: "Shared USD leg: US data and Fed repricing move both directions.", watch: ["DX-Y.NYB", "US 2Y"] },
      { kind: "rate_differential", description: "EUR-US 2Y spread sets the carry.", watch: ["DE 2Y", "US 2Y"] },
      { kind: "risk_sentiment", description: "Risk-off usually helps USD over EUR.", watch: ["^VIX", "ES=F"] },
    ],
  },
  {
    pair: "GBPUSD",
    yahooSymbol: "GBPUSD=X",
    drivers: [
      { kind: "usd", description: "Shared USD leg with EURUSD: combined USD exposure matters.", watch: ["DX-Y.NYB", "US 2Y"] },
      { kind: "rate_differential", description: "GB-US 2Y spread and BoE path.", watch: ["GB 2Y", "US 2Y"] },
      { kind: "risk_sentiment", description: "Sterling is risk-sensitive in broad selloffs.", watch: ["^VIX", "ES=F"] },
    ],
  },
  {
    pair: "AUDCHF",
    yahooSymbol: "AUDCHF=X",
    drivers: [
      { kind: "risk_sentiment", description: "Classic risk pair: AUD is growth/China-linked, CHF is a haven.", watch: ["^VIX", "ES=F", "DX-Y.NYB"] },
      { kind: "china", description: "China data and trade news move AUD first.", watch: ["CNY", "CL=F"] },
      { kind: "commodity_link", description: "Copper, iron ore and oil matter more than the rate spread.", watch: ["CL=F", "GC=F"] },
    ],
  },
  {
    pair: "JP225",
    yahooSymbol: "^N225",
    drivers: [
      { kind: "rate_differential", description: "USD/JPY and US yields drive exporters.", watch: ["USDJPY", "US 10Y", "^TNX"] },
      { kind: "yield", description: "US 10Y and 2Y yields change the discount rate.", watch: ["^TNX", "US 2Y"] },
      { kind: "risk_sentiment", description: "Global risk and VIX drive the index more than local data.", watch: ["ES=F", "^VIX"] },
    ],
  },
];

/**
 * Generated driver map for G8 crosses without a handcrafted entry. Built
 * from the legs: a USD leg means the shared dollar/rate drivers apply; AUD/
 * NZD legs bring the commodity/China link; JPY/CHF legs bring haven demand.
 */
function generatedPairDrivers(pair: string, base: string, quote: string): PairDriverMap {
  const drivers: PairDriverEntry[] = [];
  if (base === "USD" || quote === "USD") {
    drivers.push({
      kind: "usd",
      description: "Shared USD leg: US data and Fed repricing move this pair directly.",
      watch: ["DX-Y.NYB", "US 2Y"],
    });
  }
  drivers.push({
    kind: "rate_differential",
    description: `${base}-${quote} 2Y spread sets the carry and the policy-divergence repricing.`,
    watch: [`${base} 2Y`, `${quote} 2Y`],
  });
  if (base === "AUD" || quote === "AUD" || base === "NZD" || quote === "NZD") {
    drivers.push({
      kind: "commodity_link",
      description: "AUD/NZD leg: China growth, copper and oil transmit through commodity demand.",
      watch: ["CL=F", "GC=F"],
    });
    drivers.push({
      kind: "risk_sentiment",
      description: "AUD/NZD are risk-sensitive: broad selloffs hit them first.",
      watch: ["^VIX", "ES=F"],
    });
  }
  if (base === "JPY" || quote === "JPY" || base === "CHF" || quote === "CHF") {
    drivers.push({
      kind: "risk_sentiment",
      description: "JPY/CHF leg: haven demand bids it in risk-off, unwinds carry in calm tape.",
      watch: ["^VIX", "ES=F"],
    });
  }
  if (drivers.length === 1) {
    drivers.push({
      kind: "risk_sentiment",
      description: "Broad risk sentiment moves both legs against the dollar bloc.",
      watch: ["^VIX", "ES=F"],
    });
  }
  return { pair, yahooSymbol: `${pair}=X`, drivers };
}

export function getPairDrivers(pair: string): PairDriverMap | null {
  const key = pair.toUpperCase().replace("/", "").replace("_", "");
  const exact = PAIR_DRIVERS.find((p) => p.pair === key);
  if (exact) return exact;
  const def = getFxPair(key);
  return def ? generatedPairDrivers(def.pair, def.base, def.quote) : null;
}
