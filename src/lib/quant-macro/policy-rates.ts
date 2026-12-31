// ─── Official policy rates (free, direct central-bank / BIS sources) ────────
//
// FRED's IRSTCI01* policy series went stale for several currencies (NZD stopped
// in 2024; CHF/JPY/CAD lagged the real policy rate). This module reads the
// official free endpoints instead:
//
//   USD  FRED DFF (effective fed funds rate, daily)
//   EUR  FRED ECBDFR (ECB deposit facility rate, daily)
//   GBP  FRED IUDSOIA (SONIA, daily — labelled as the market proxy FRED carries)
//   CAD  Bank of Canada Valet V39079 (target for the overnight rate, daily)
//   AUD  Reserve Bank of Australia F1.1 FIRMMCRT (cash rate target, monthly avg)
//   NZD  BIS WS_CBPOL D.NZ (BIS compiles it from the RBNZ; latest end-of-period)
//   CHF  Swiss National Bank data portal, cube snboffzisa, series LZ (monthly)
//   JPY  BIS WS_CBPOL D.JP (BIS compiles it from the BoJ; latest end-of-period)
//
// Every value carries its own observation date and source label so stale data
// stays visible. A failed fetch returns null (never a stale FRED number for the
// five currencies listed above). History is returned where the endpoint gives
// it (needed for the realised 3m policy change). BIS's lightweight metadata
// endpoint returns only the latest point, so NZD/JPY have no 3m history here.
//
// All fetchers have a timeout and never throw out of getPolicyRates().

import { CURRENCIES, FRED_SERIES } from "./constants";
import { fetchFredSeries } from "./fred";

/** Currencies whose rate must come from the official feeds, not FRED. */
export const OFFICIAL_RATE_CCYS = ["CAD", "AUD", "NZD", "CHF", "JPY"] as const;

export interface PolicyRatePoint {
  /** YYYY-MM-DD, or YYYY-MM for monthly-only sources. */
  date: string;
  value: number;
}

export interface OfficialPolicyRate {
  ccy: string;
  value: number | null;
  date: string | null;
  source: string | null;
  sourceKey: "fred" | "boc" | "rba" | "snb" | "bis" | "none";
  note: string | null;
  history: PolicyRatePoint[];
}

export interface PolicyRatesReport {
  asof: string;
  rates: Record<string, OfficialPolicyRate>;
  errors: string[];
}

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36";
const TIMEOUT_MS = 25000;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;

function emptyRow(ccy: string): OfficialPolicyRate {
  return {
    ccy,
    value: null,
    date: null,
    source: null,
    sourceKey: "none",
    note: null,
    history: [],
  };
}

function isoDaysAgo(days: number): string {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

async function fetchText(url: string, accept = "application/json"): Promise<string> {
  const res = await fetch(url, {
    headers: { "User-Agent": UA, Accept: accept },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

// ── CAD — Bank of Canada Valet V39079 ───────────────────────────────────────
async function fetchBocOvernight(): Promise<OfficialPolicyRate> {
  const url =
    `https://www.bankofcanada.ca/valet/observations/V39079/json` +
    `?start_date=${isoDaysAgo(400)}`;
  const json = JSON.parse(await fetchText(url)) as {
    observations?: Array<Record<string, unknown>>;
  };
  const history: PolicyRatePoint[] = [];
  for (const o of json.observations ?? []) {
    const date = typeof o.d === "string" ? o.d.slice(0, 10) : null;
    const cell = o.V39079 as { v?: string | number } | undefined;
    const value = cell && cell.v != null ? Number(cell.v) : NaN;
    if (date && Number.isFinite(value)) history.push({ date, value });
  }
  history.sort((a, b) => a.date.localeCompare(b.date));
  const last = history[history.length - 1] ?? null;
  return {
    ccy: "CAD",
    value: last ? last.value : null,
    date: last ? last.date : null,
    source: "Bank of Canada Valet V39079 (overnight rate target)",
    sourceKey: "boc",
    note: "Target for the overnight rate.",
    history,
  };
}

// ── AUD — RBA table F1.1, column FIRMMCRT ───────────────────────────────────
function parseRbaF11(text: string): PolicyRatePoint[] {
  const lines = text
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);
  const headerIdx = lines.findIndex((l) => l.startsWith("Series ID,"));
  if (headerIdx < 0) return [];
  const ids = lines[headerIdx]!.split(",");
  const col = ids.findIndex((id) => id.trim() === "FIRMMCRT");
  if (col < 0) return [];
  const out: PolicyRatePoint[] = [];
  for (const line of lines.slice(headerIdx + 1)) {
    if (!/^\d{2}\/\d{2}\/\d{4},/.test(line)) continue;
    const cols = line.split(",");
    const dm = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec((cols[0] ?? "").trim());
    if (!dm) continue;
    const date = `${dm[3]}-${dm[2]}-${dm[1]}`;
    const value = Number((cols[col] ?? "").trim());
    if (Number.isFinite(value)) out.push({ date, value });
  }
  return out;
}

async function fetchRbaCashRate(): Promise<OfficialPolicyRate> {
  const url = "https://www.rba.gov.au/statistics/tables/csv/f1.1-data.csv";
  const history = parseRbaF11(await fetchText(url, "text/csv,*/*"));
  const last = history[history.length - 1] ?? null;
  return {
    ccy: "AUD",
    value: last ? last.value : null,
    date: last ? last.date : null,
    source: "Reserve Bank of Australia F1.1 FIRMMCRT (cash rate target)",
    sourceKey: "rba",
    note: "Monthly average of the cash rate target.",
    history,
  };
}

// ── CHF — SNB data portal cube snboffzisa, series LZ ────────────────────────
async function fetchSnbPolicyRate(): Promise<OfficialPolicyRate> {
  const url = "https://data.snb.ch/api/cube/snboffzisa/data/json/en";
  const json = JSON.parse(await fetchText(url)) as {
    timeseries?: Array<{
      header?: Array<{ dimItem?: string }>;
      metadata?: { key?: string };
      values?: Array<{ date: string; value: number }>;
    }>;
  };
  const ts = (json.timeseries ?? []).find(
    (t) => t.metadata?.key === "EPB@SNB.snboffzisa{LZ}",
  );
  const history: PolicyRatePoint[] = [];
  for (const v of ts?.values ?? []) {
    if (v?.date && Number.isFinite(v.value)) {
      history.push({ date: v.date, value: v.value });
    }
  }
  history.sort((a, b) => a.date.localeCompare(b.date));
  const last = history[history.length - 1] ?? null;
  return {
    ccy: "CHF",
    value: last ? last.value : null,
    date: last ? last.date : null,
    source: "Swiss National Bank data portal (policy rate)",
    sourceKey: "snb",
    note: "SNB policy rate, monthly.",
    history,
  };
}

// ── NZD / JPY — BIS WS_CBPOL metadata (latest point only) ───────────────────
async function fetchBisPolicyRate(
  ccy: "NZD" | "JPY",
  area: "NZ" | "JP",
): Promise<OfficialPolicyRate> {
  const url = `https://data.bis.org/api/v0/dataflows/BIS,WS_CBPOL,1.0/timeseries/D.${area}`;
  const json = JSON.parse(await fetchText(url)) as {
    end_value?: string | number | null;
    end_date?: string | null;
    attributes?: Array<{ id?: string; value_name?: string }>;
  };
  const value =
    json.end_value == null || json.end_value === ""
      ? null
      : Number(json.end_value);
  const compiler =
    json.attributes?.find((a) => a.id === "SOURCE_REF")?.value_name ?? null;
  return {
    ccy,
    value: value != null && Number.isFinite(value) ? value : null,
    date: json.end_date ? json.end_date.slice(0, 10) : null,
    source: compiler
      ? `BIS central bank policy rates (source: ${compiler})`
      : "BIS central bank policy rates",
    sourceKey: "bis",
    note: "BIS end-of-period value; the lightweight BIS endpoint gives no history.",
    history: [],
  };
}

// ── USD / EUR / GBP — existing FRED series ──────────────────────────────────
async function fetchFredPolicyRate(ccy: string): Promise<OfficialPolicyRate> {
  const id = FRED_SERIES[ccy]?.rate;
  if (!id) return emptyRow(ccy);
  const series = await fetchFredSeries(id).catch(() => []);
  const history: PolicyRatePoint[] = series
    .filter((p) => Number.isFinite(p.value))
    .map((p) => ({ date: String(p.date).slice(0, 10), value: p.value }))
    .sort((a, b) => a.date.localeCompare(b.date));
  const last = history[history.length - 1] ?? null;
  const labels: Record<string, string> = {
    USD: `FRED ${id} (effective fed funds rate)`,
    EUR: `FRED ${id} (ECB deposit facility rate)`,
    GBP: `FRED ${id} (SONIA — market proxy for Bank Rate)`,
  };
  return {
    ccy,
    value: last ? last.value : null,
    date: last ? last.date : null,
    source: labels[ccy] ?? `FRED ${id}`,
    sourceKey: "fred",
    note: ccy === "GBP" ? "SONIA, not the Bank Rate itself." : null,
    history,
  };
}

let cache: { at: number; value: PolicyRatesReport } | null = null;

/** Official policy rate + date + source + history for all 8 currencies. */
export async function getPolicyRates(opts?: {
  useCache?: boolean;
}): Promise<PolicyRatesReport> {
  const useCache = opts?.useCache !== false;
  if (useCache && cache && Date.now() - cache.at < CACHE_TTL_MS) {
    return cache.value;
  }

  const errors: string[] = [];
  const entries = await Promise.all(
    CURRENCIES.map(async (ccy) => {
      try {
        let row: OfficialPolicyRate;
        if (ccy === "CAD") row = await fetchBocOvernight();
        else if (ccy === "AUD") row = await fetchRbaCashRate();
        else if (ccy === "CHF") row = await fetchSnbPolicyRate();
        else if (ccy === "NZD") row = await fetchBisPolicyRate("NZD", "NZ");
        else if (ccy === "JPY") row = await fetchBisPolicyRate("JPY", "JP");
        else row = await fetchFredPolicyRate(ccy);
        if (row.value == null) errors.push(`${ccy}: no value returned`);
        return row;
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        errors.push(`${ccy}: ${msg}`);
        console.warn(`  [POLICY-RATE] ${ccy} failed: ${msg}`);
        return emptyRow(ccy);
      }
    }),
  );

  const rates: Record<string, OfficialPolicyRate> = {};
  for (const row of entries) rates[row.ccy] = row;
  const value: PolicyRatesReport = {
    asof: new Date().toISOString().slice(0, 10),
    rates,
    errors,
  };
  cache = { at: Date.now(), value };
  return value;
}
