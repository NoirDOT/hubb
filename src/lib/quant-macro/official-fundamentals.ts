// ─── Official macro fundamentals (free, current, direct sources) ─────────────
//
// Replaces the stale FRED / OECD-MEI series for:
//   CPI YoY      GBP, JPY, AUD, CAD, NZD, CHF  → OECD SDMX national CPI index
//   Unemployment EUR                            → Eurostat une_rt_m (EA21, SA)
//   GDP YoY      NZD                            → OECD SDMX QNA (Stats NZ data)
//   10Y yield    EUR                            → ECB AAA euro-area spot curve
//                                                 (10Y). This is a government
//                                                 spot PROXY, not the euro-area
//                                                 benchmark 10Y yield.
//
// USD and EUR CPI still come from FRED (they are current). CHF GDP comes from
// FRED CLVMNACSCAB1GQCH (current). Nothing here falls back to a stale series:
// if a fetch fails, the field stays missing and the engine reports it.
//
// All fetchers have a timeout and never throw out of getOfficialFundamentals().

import http from "node:http";
import https from "node:https";
import { CURRENCIES } from "./constants";
import { parseCsvLine } from "./policy-rates";

export type OfficialFrequency = "D" | "M" | "Q";
export type OfficialSeriesKind = "level" | "yoy";

export interface OfficialPoint {
  /** YYYY-MM-DD; quarterly periods use the quarter's first month. */
  date: string;
  value: number;
}

export interface OfficialSeries {
  points: OfficialPoint[];
  source: string;
  note: string | null;
  frequency: OfficialFrequency;
  /** "level" (index / rate) or "yoy" (already a year-on-year % change). */
  kind: OfficialSeriesKind;
}

export interface OfficialFundamentalRow {
  cpi?: OfficialSeries;
  unemp?: OfficialSeries;
  gdp?: OfficialSeries;
  yield10y?: OfficialSeries;
}

export interface OfficialFundamentalsReport {
  asof: string;
  byCcy: Record<string, OfficialFundamentalRow>;
  errors: string[];
}

/** Currencies whose CPI comes from the OECD SDMX feeds (not FRED). */
export const OFFICIAL_CPI_CCYS = ["GBP", "JPY", "AUD", "CAD", "NZD", "CHF"] as const;

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36";
const TIMEOUT_MS = 30000;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;

const OECD_CPI_OLD_URL =
  "https://sdmx.oecd.org/public/rest/v1/data/OECD.SDD.TPS,DSD_PRICES@DF_PRICES_ALL,1.0/GBR+AUS+NZL..N.CPI.IX._T.N._Z?startPeriod=2018-01&format=csvfilewithlabels";
const OECD_CPI_NEW_URL =
  "https://sdmx.oecd.org/public/rest/v1/data/OECD.SDD.TPS,DSD_PRICES_COICOP2018@DF_PRICES_C2018_ALL,1.0/JPN+CAN+CHE..N.CPI.IX._T.N._Z?startPeriod=2018-01&format=csvfilewithlabels";
const EUROSTAT_UNEMP_URL =
  "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/une_rt_m?format=JSON&lang=EN&geo=EA21&s_adj=SA&unit=PC_ACT&age=TOTAL&sex=T&lastTimePeriod=36";
const OECD_NZ_GDP_URL =
  "https://sdmx.oecd.org/public/rest/data/OECD.SDD.NAD,DSD_NAMAIN1@DF_QNA_EXPENDITURE_GROWTH_OECD,/Q..NZL...B1GQ......GY.?startPeriod=2018-Q1&dimensionAtObservation=AllDimensions&format=csvfilewithlabels";
const ECB_EUR_10Y_URL =
  "https://data-api.ecb.europa.eu/service/data/YC/B.U2.EUR.4F.G_N_A.SV_C_YM.SR_10Y?startPeriod=2019-01-01&format=csvdata";

function httpsGetOnce(
  url: string,
  accept: string,
  timeoutMs: number,
): Promise<{ status: number; body: string; location: string | null }> {
  return new Promise((resolve, reject) => {
    const lib = url.startsWith("http:") ? http : https;
    const req = lib.get(
      url,
      { headers: { "User-Agent": UA, Accept: accept } },
      (res) => {
        const status = res.statusCode ?? 0;
        const loc = res.headers.location;
        const location = Array.isArray(loc) ? loc[0] ?? null : loc ?? null;
        if (status >= 300 && status < 400 && location) {
          res.resume();
          resolve({ status, body: "", location });
          return;
        }
        const chunks: Buffer[] = [];
        res.on("data", (d) => chunks.push(Buffer.isBuffer(d) ? d : Buffer.from(d)));
        res.on("end", () =>
          resolve({ status, body: Buffer.concat(chunks).toString("utf8"), location: null }),
        );
        res.on("error", reject);
      },
    );
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`timeout after ${timeoutMs}ms`)));
    req.on("error", reject);
  });
}

// The OECD SDMX endpoints return HTTP 500 to Node's built-in fetch (undici)
// but answer normal HTTPS clients (curl, node:https, bun) correctly. Use
// node:https directly and retry transient 5xx/429 responses.
async function fetchText(url: string, accept = "application/json"): Promise<string> {
  let lastErr: unknown = new Error("fetch failed");
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      let current = url;
      let status = 0;
      let body = "";
      let location: string | null = null;
      for (let hop = 0; hop < 4; hop++) {
        const res = await httpsGetOnce(current, accept, TIMEOUT_MS);
        status = res.status;
        body = res.body;
        location = res.location;
        if (status >= 300 && status < 400 && location) {
          current = new URL(location, current).toString();
          continue;
        }
        break;
      }
      if (status >= 200 && status < 300) return body;
      lastErr = new Error(`HTTP ${status}`);
      // Retry only transient server/rate-limit errors.
      if (status < 500 && status !== 429) break;
    } catch (e) {
      lastErr = e;
    }
    if (attempt < 2) {
      await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** YYYY-MM or YYYY-Qn → YYYY-MM-DD (quarter mapped to its first month). */
function periodToIso(period: string): string | null {
  if (/^\d{4}-\d{2}$/.test(period)) return `${period}-01`;
  const qm = /^(\d{4})-Q([1-4])$/.exec(period);
  if (qm) {
    const month = (Number(qm[2]) - 1) * 3 + 1;
    return `${qm[1]}-${String(month).padStart(2, "0")}-01`;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(period)) return period;
  return null;
}

/** Parse an OECD SDMX CSV returned with `format=csvfilewithlabels`. */
function parseOecdCpiCsv(
  text: string,
  areas: string[],
  sourceLabel: string,
): Record<string, OfficialSeries> {
  const lines = text
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);
  if (lines.length < 2) throw new Error("empty CSV");
  const header = parseCsvLine(lines[0]!).map((h) => h.trim());
  const idx = (name: string) => header.findIndex((h) => h === name);
  const iArea = idx("REF_AREA");
  const iFreq = idx("FREQ");
  const iTime = idx("TIME_PERIOD");
  const iVal = idx("OBS_VALUE");
  if (iArea < 0 || iFreq < 0 || iTime < 0 || iVal < 0) {
    throw new Error("unexpected CSV header");
  }

  const groups: Record<string, Record<string, OfficialPoint[]>> = {};
  for (const line of lines.slice(1)) {
    const row = parseCsvLine(line);
    const area = (row[iArea] ?? "").trim();
    if (!areas.includes(area)) continue;
    const freq = (row[iFreq] ?? "").trim();
    if (freq !== "M" && freq !== "Q") continue;
    const date = periodToIso((row[iTime] ?? "").trim());
    const raw = (row[iVal] ?? "").trim();
    if (!date || !raw || raw === ".") continue;
    const value = Number(raw);
    if (!Number.isFinite(value)) continue;
    const byFreq = (groups[area] ??= {});
    const list = (byFreq[freq] ??= []);
    list.push({ date, value });
  }

  const out: Record<string, OfficialSeries> = {};
  for (const area of areas) {
    const byFreq = groups[area];
    if (!byFreq) continue;
    const clean = (pts: OfficialPoint[]): OfficialPoint[] => {
      const sorted = [...pts].sort((a, b) => a.date.localeCompare(b.date));
      const dedup: OfficialPoint[] = [];
      for (const p of sorted) {
        if (dedup.length && dedup[dedup.length - 1]!.date === p.date) {
          dedup[dedup.length - 1] = p;
        } else {
          dedup.push(p);
        }
      }
      return dedup;
    };
    const monthly = byFreq.M && byFreq.M.length >= 13 ? clean(byFreq.M) : null;
    const quarterly = byFreq.Q && byFreq.Q.length > 0 ? clean(byFreq.Q) : null;
    const choice = monthly
      ? { points: monthly, frequency: "M" as const }
      : quarterly
        ? { points: quarterly, frequency: "Q" as const }
        : null;
    if (!choice) continue;
    out[area] = {
      points: choice.points,
      source: sourceLabel,
      note: "National CPI, all items, index. Year-on-year change is computed from the index.",
      frequency: choice.frequency,
      kind: "level",
    };
  }
  return out;
}

async function fetchOecdCpi(
  url: string,
  areas: string[],
  sourceLabel: string,
): Promise<Record<string, OfficialSeries>> {
  const text = await fetchText(url, "text/csv,*/*");
  const out = parseOecdCpiCsv(text, areas, sourceLabel);
  if (Object.keys(out).length === 0) throw new Error("no CPI rows returned");
  return out;
}

async function fetchEurostatUnemployment(): Promise<OfficialSeries> {
  const json = JSON.parse(await fetchText(EUROSTAT_UNEMP_URL)) as {
    updated?: string;
    value?: Record<string, number>;
    dimension?: { time?: { category?: { index?: Record<string, number> } } };
  };
  const timeIndex = json.dimension?.time?.category?.index ?? {};
  const values = json.value ?? {};
  const points: OfficialPoint[] = [];
  for (const [period, i] of Object.entries(timeIndex)) {
    const date = periodToIso(period);
    const value = Number(values[String(i)]);
    if (date && Number.isFinite(value)) points.push({ date, value });
  }
  points.sort((a, b) => a.date.localeCompare(b.date));
  if (!points.length) throw new Error("no EA21 unemployment observations");
  return {
    points,
    source: "Eurostat une_rt_m (EA21, seasonally adjusted)",
    note: `Monthly unemployment rate, % of the labour force. Eurostat update: ${json.updated ?? "n/a"}.`,
    frequency: "M",
    kind: "level",
  };
}

/** Parse the ECB YC CSV (daily AAA spot curve) into a 10Y series. */
export function parseEcb10yCsv(text: string): OfficialPoint[] {
  const lines = text
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const header = parseCsvLine(lines[0]!).map((h) => h.trim());
  const ti = header.indexOf("TIME_PERIOD");
  const vi = header.indexOf("OBS_VALUE");
  if (ti < 0 || vi < 0) return [];
  const byDate = new Map<string, number>();
  for (const line of lines.slice(1)) {
    const row = parseCsvLine(line);
    const date = (row[ti] ?? "").trim();
    const raw = (row[vi] ?? "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !raw || raw === ".") continue;
    const value = Number(raw);
    if (Number.isFinite(value)) byDate.set(date, value);
  }
  return [...byDate.entries()]
    .map(([date, value]) => ({ date, value }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

async function fetchEcbEur10y(): Promise<OfficialSeries> {
  const points = parseEcb10yCsv(await fetchText(ECB_EUR_10Y_URL, "text/csv,*/*"));
  if (!points.length) throw new Error("no ECB AAA 10Y observations");
  return {
    points,
    source: "ECB Data Portal AAA euro-area spot curve, 10Y (daily) — government spot proxy, not the euro-area benchmark 10Y yield",
    note: "Euro-area AAA-rated central-government nominal spot rate, 10Y, continuous compounding. This is a proxy for the euro-area 10Y yield, not the benchmark yield itself.",
    frequency: "D",
    kind: "level",
  };
}

async function fetchNzGdp(): Promise<OfficialSeries> {
  const text = await fetchText(OECD_NZ_GDP_URL, "text/csv,*/*");
  const lines = text
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);
  if (lines.length < 2) throw new Error("empty CSV");
  const header = parseCsvLine(lines[0]!).map((h) => h.trim());
  const idx = (name: string) => header.findIndex((h) => h === name);
  const iTime = idx("TIME_PERIOD");
  const iVal = idx("OBS_VALUE");
  if (iTime < 0 || iVal < 0) throw new Error("unexpected CSV header");
  const points: OfficialPoint[] = [];
  for (const line of lines.slice(1)) {
    const row = parseCsvLine(line);
    const date = periodToIso((row[iTime] ?? "").trim());
    const raw = (row[iVal] ?? "").trim();
    if (!date || !raw || raw === ".") continue;
    const value = Number(raw);
    if (Number.isFinite(value)) points.push({ date, value });
  }
  points.sort((a, b) => a.date.localeCompare(b.date));
  if (!points.length) throw new Error("no NZ GDP observations");
  return {
    points,
    source: "OECD SDMX quarterly real GDP growth (NZL — Stats NZ data)",
    note: "Annual real GDP growth, %; chain-linked volume, calendar and seasonally adjusted. Source: Stats NZ via OECD SDMX QNA.",
    frequency: "Q",
    kind: "yoy",
  };
}

async function settle<T>(
  label: string,
  p: Promise<T>,
  errors: string[],
): Promise<T | null> {
  try {
    return await p;
  } catch (e) {
    errors.push(`${label}: ${errorMessage(e)}`);
    console.warn(`  [OFFICIAL] ${label} failed: ${errorMessage(e)}`);
    return null;
  }
}

let cache: { at: number; value: OfficialFundamentalsReport } | null = null;

/** Official CPI (six ccys), EUR unemployment and NZD GDP, cached 6h. */
export async function getOfficialFundamentals(opts?: {
  useCache?: boolean;
}): Promise<OfficialFundamentalsReport> {
  const useCache = opts?.useCache !== false;
  if (useCache && cache && Date.now() - cache.at < CACHE_TTL_MS) {
    return cache.value;
  }

  const errors: string[] = [];
  const byCcy: Record<string, OfficialFundamentalRow> = {};
  for (const ccy of CURRENCIES) byCcy[ccy] = {};

  const [oldCpi, newCpi, unemp, nzGdp, eur10y] = await Promise.all([
    settle(
      "OECD CPI (DF_PRICES_ALL)",
      fetchOecdCpi(OECD_CPI_OLD_URL, ["GBR", "AUS", "NZL"], "OECD SDMX national CPI (DF_PRICES_ALL)"),
      errors,
    ),
    settle(
      "OECD CPI (DF_PRICES_C2018_ALL)",
      fetchOecdCpi(
        OECD_CPI_NEW_URL,
        ["JPN", "CAN", "CHE"],
        "OECD SDMX national CPI (DF_PRICES_C2018_ALL)",
      ),
      errors,
    ),
    settle("Eurostat EUR unemployment", fetchEurostatUnemployment(), errors),
    settle("NZD GDP", fetchNzGdp(), errors),
    settle("ECB EUR 10Y", fetchEcbEur10y(), errors),
  ]);

  const areaToCcy: Record<string, string> = {
    GBR: "GBP",
    AUS: "AUD",
    NZL: "NZD",
    JPN: "JPY",
    CAN: "CAD",
    CHE: "CHF",
  };
  for (const batch of [oldCpi, newCpi]) {
    if (!batch) continue;
    for (const [area, series] of Object.entries(batch)) {
      const ccy = areaToCcy[area];
      if (ccy) byCcy[ccy]!.cpi = series;
    }
  }
  if (unemp) byCcy.EUR!.unemp = unemp;
  if (nzGdp) byCcy.NZD!.gdp = nzGdp;
  if (eur10y) byCcy.EUR!.yield10y = eur10y;

  const value: OfficialFundamentalsReport = {
    asof: new Date().toISOString().slice(0, 10),
    byCcy,
    errors,
  };
  cache = { at: Date.now(), value };
  return value;
}
