// ─── World Bank external-balance series (free, no API key) ───────────────────
//
// api.worldbank.org/v2 needs no key. For each G8 currency we pull the latest
// available year of: current account (% of GDP), total reserves (US$),
// reserves in months of imports and real GDP growth (%). (External-debt
// stocks are not reported by advanced economies, so they are not used.)
// These are the slow
// external-balance forces (Study Guide Module 14) that FRED/Yahoo do not
// serve per currency. Annual data, published with lag — context, not signals.

export const WB_COUNTRIES: Array<{ currency: string; iso3: string }> = [
  { currency: "USD", iso3: "USA" },
  { currency: "EUR", iso3: "DEU" },
  { currency: "GBP", iso3: "GBR" },
  { currency: "JPY", iso3: "JPN" },
  { currency: "AUD", iso3: "AUS" },
  { currency: "NZD", iso3: "NZL" },
  { currency: "CAD", iso3: "CAN" },
  { currency: "CHF", iso3: "CHE" },
];

export const WB_INDICATORS = {
  currentAccountPctGdp: "BN.CAB.XOKA.GD.ZS",
  reservesUsd: "FI.RES.TOTL.CD",
  reservesMonthsOfImports: "FI.RES.TOTL.MO",
  gdpGrowthPct: "NY.GDP.MKTP.KD.ZG",
} as const;

export interface WbValue {
  value: number;
  year: number;
}

export interface WorldBankRow {
  currency: string;
  currentAccountPctGdp: WbValue | null;
  reservesUsd: WbValue | null;
  reservesMonthsOfImports: WbValue | null;
  gdpGrowthPct: WbValue | null;
}

interface WbEntry {
  countryiso3code?: string;
  date?: string;
  value?: number | null;
}

/** Pure: pick the latest non-null observation per country from WB payloads. */
export function parseWorldBankResponses(
  responses: unknown[],
  indicatorOrder: Array<keyof typeof WB_INDICATORS>
): WorldBankRow[] {
  const latest = new Map<string, Map<string, WbValue>>();
  // Index-aware: responses[i] is the payload for indicatorOrder[i].
  responses.forEach((r, i) => {
    const key = indicatorOrder[i];
    if (!key || !Array.isArray(r) || !Array.isArray(r[1])) return;
    for (const e of r[1] as WbEntry[]) {
      const iso3 = e?.countryiso3code;
      const year = Number(e?.date);
      if (!iso3 || !Number.isFinite(year) || e?.value == null || !Number.isFinite(e.value)) continue;
      const byInd = latest.get(iso3) ?? new Map<string, WbValue>();
      const prev = byInd.get(key);
      if (!prev || year > prev.year) byInd.set(key, { value: e.value, year });
      latest.set(iso3, byInd);
    }
  });
  return WB_COUNTRIES.map(({ currency, iso3 }) => {
    const m = latest.get(iso3);
    return {
      currency,
      currentAccountPctGdp: m?.get("currentAccountPctGdp") ?? null,
      reservesUsd: m?.get("reservesUsd") ?? null,
      reservesMonthsOfImports: m?.get("reservesMonthsOfImports") ?? null,
      gdpGrowthPct: m?.get("gdpGrowthPct") ?? null,
    };
  });
}

const WB_BASE = "https://api.worldbank.org/v2/country";
const ISO3_LIST = WB_COUNTRIES.map((c) => c.iso3).join(";");

async function fetchIndicator(code: string): Promise<unknown> {
  const url = `${WB_BASE}/${ISO3_LIST}/indicator/${code}?format=json&per_page=200&date=2015:2026`;
  const res = await fetch(url, { signal: AbortSignal.timeout(20000), cache: "no-store" });
  if (!res.ok) throw new Error(`World Bank ${code} HTTP ${res.status}`);
  return res.json();
}

export async function getWorldBankExternalBalance(): Promise<WorldBankRow[]> {
  const keys = Object.keys(WB_INDICATORS) as Array<keyof typeof WB_INDICATORS>;
  const settled = await Promise.allSettled(keys.map((k) => fetchIndicator(WB_INDICATORS[k])));
  const responses = settled.map((s) => (s.status === "fulfilled" ? s.value : null));
  return parseWorldBankResponses(responses, keys);
}
