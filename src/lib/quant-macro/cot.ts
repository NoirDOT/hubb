// ─── CFTC Commitment of Traders (COT) integration ───────────────────────────
//
// Multi-source COT data fetcher with graceful degradation.
//
// Sources (tried in order):
//   1. CSV file (data/cot-data.csv) — primary, instant, no network
//   2. Apify actor (wiry_kingdom/cftc-cot-report-tracker) — bypasses Cloudflare 403
//   3. CFTC Socrata API (JSON) — sometimes works
//   4. CFTC direct text report scraper — scrapes the CFTC website
//   5. CFTC Socrata API (CSV) — alternative bulk format
//   6. JSON snapshot (data/cot-snapshot.json) — last-resort fallback
//
// Each source gets 2 attempts with exponential backoff (1s, 3s).
// If ALL sources fail, returns [] (computeCotScores degrades to all-zero).
// Cache TTL is 3 days (COT updates weekly; 3 days ensures mid-week refresh).

import * as fs from "node:fs";
import * as path from "node:path";
import { db } from "@/lib/db";
import { COT_CONTRACTS, CURRENCIES } from "./constants";
import type { CotDetail, CotRecord } from "./types";

// ── Configuration ────────────────────────────────────────────────────────
const COT_URL_JSON = "https://publicreporting.cftc.gov/resource/jun7-fc8e.json";
const COT_URL_CSV = "https://publicreporting.cftc.gov/resource/jun7-fc8e.csv";
const COT_WEB_URL = "https://www.cftc.gov/dea/fut/deacmelf.htm";
const CSV_FILE_PATH = path.join(process.cwd(), "data", "cot-data.csv");
const SNAPSHOT_FILE_PATH = path.join(process.cwd(), "data", "cot-snapshot.json");
const CACHE_TTL_MS = 3 * 24 * 60 * 60 * 1000; // 3 days (was 7 days)
const FETCH_TIMEOUT_MS = 30000;
const MAX_RETRIES = 3;
const BACKOFF_DELAYS_MS = [1000, 3000, 5000]; // exponential backoff: 1s, 3s, 5s

/** Identifies which source provided the data */
export type CotSource =
  | "csv-file"
  | "futuresbench"
  | "apify"
  | "cftc-api-json"
  | "cftc-web"
  | "cftc-api-csv"
  | "fred-api"
  | "alpha-vantage"
  | "snapshot"
  | "cache";

/** Extended return type that includes the source */
export interface CotLoadResult {
  records: CotRecord[];
  source: CotSource;
  fromCache: boolean;
}

// ── SoQL `$where` clause ─────────────────────────────────────────────────
const WHERE_CLAUSE = [
  "market_and_exchange_names like '%EURO FX%'",
  "market_and_exchange_names like '%BRITISH POUND%'",
  "market_and_exchange_names like '%JAPANESE YEN%'",
  "market_and_exchange_names like '%AUSTRALIAN DOLLAR%'",
  "market_and_exchange_names like '%CANADIAN DOLLAR%'",
  "market_and_exchange_names like '%NEW ZEALAND DOLLAR%'",
  "market_and_exchange_names like '%SWISS FRANC%'",
  "market_and_exchange_names like '%U.S. DOLLAR INDEX%'",
].join(" OR ");

// ── Contract names we look for in the CFTC text report ──────────────────
const WEB_CONTRACT_NAMES = [
  "EURO FX",
  "BRITISH POUND",
  "JAPANESE YEN",
  "AUSTRALIAN DOLLAR",
  "CANADIAN DOLLAR",
  "NEW ZEALAND DOLLAR",
  "SWISS FRANC",
  "U.S. DOLLAR INDEX",
];

// ── Utility: sleep for backoff ───────────────────────────────────────────
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ── Source 1: CSV file (data/cot-data.csv) ────────────────────────────────
//
// The CSV file is the primary source — instant, no network, no Cloudflare
// 403. The user uploads the latest CFTC historical compressed file via the
// CotUploadPanel on the COT Positioning page (weekly workflow). The file is
// in our format: date,market_name,long_all,short_all,open_interest,net_lev,net_pct
//
// If the file doesn't exist or is empty, this function returns null and lets
// the next source try.
function fetchFromCsvFile(): CotRecord[] | null {
  if (!fs.existsSync(CSV_FILE_PATH)) {
    console.log("  [COT] Source 1: CSV file not found — skipping (next source will try).");
    return null;
  }
  const text = fs.readFileSync(CSV_FILE_PATH, "utf-8");
  if (!text || !text.trim()) {
    console.log("  [COT] Source 1: CSV file is empty — skipping.");
    return null;
  }
  const records = parseOurCsvFormat(text);
  if (records.length === 0) {
    console.log("  [COT] Source 1: CSV file has no records — skipping.");
    return null;
  }
  console.log(`  [COT] Source 1 success: ${records.length} records from CSV file (${CSV_FILE_PATH})`);
  return records;
}

/** Parse the "our format" CSV (date,market_name,long_all,short_all,open_interest,net_lev,net_pct). */
function parseOurCsvFormat(csvText: string): CotRecord[] {
  const trimmed = csvText.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  if (!trimmed) return [];
  const lines = trimmed.split("\n");
  if (lines.length < 2) return [];

  const header = parseCsvLineLocal(lines[0]).map((h) => h.trim().replace(/^"|"$/g, "").toLowerCase());
  const dateIdx = header.indexOf("date");
  const nameIdx = header.indexOf("market_name");
  const longIdx = header.indexOf("long_all");
  const shortIdx = header.indexOf("short_all");
  const oiIdx = header.indexOf("open_interest");
  const netLevIdx = header.indexOf("net_lev");
  const netPctIdx = header.indexOf("net_pct");

  if (dateIdx < 0 || nameIdx < 0) {
    console.warn("  [COT] CSV file header missing date or market_name columns");
    return [];
  }

  const records: CotRecord[] = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    const cols = parseCsvLineLocal(line);
    if (cols.length <= Math.max(dateIdx, nameIdx)) continue;

    const dateStr = cols[dateIdx]?.trim();
    if (!dateStr) continue;

    const marketName = cols[nameIdx]?.trim() ?? "";
    if (!marketName) continue;

    const longAll = longIdx >= 0 ? Number(cols[longIdx] ?? 0) || 0 : 0;
    const shortAll = shortIdx >= 0 ? Number(cols[shortIdx] ?? 0) || 0 : 0;
    const openInterest = oiIdx >= 0 ? Number(cols[oiIdx] ?? 0) || 0 : 0;
    // Prefer the stored net_lev / net_pct columns; fall back to compute.
    const netLev = netLevIdx >= 0 ? Number(cols[netLevIdx] ?? "") || (longAll - shortAll) : (longAll - shortAll);
    let netPct: number;
    if (netPctIdx >= 0 && cols[netPctIdx]) {
      const v = Number(cols[netPctIdx]);
      netPct = Number.isFinite(v) ? v : (openInterest > 0 ? netLev / openInterest : NaN);
    } else {
      netPct = openInterest > 0 ? netLev / openInterest : NaN;
    }

    records.push({
      date: dateStr,
      market_name: marketName,
      long_all: longAll,
      short_all: shortAll,
      open_interest: openInterest,
      net_lev: netLev,
      net_pct: Number.isFinite(netPct) ? netPct : NaN,
    });
  }
  return records;
}

/** Local CSV line parser — respects quoted fields (market_name contains a comma). */
function parseCsvLineLocal(line: string): string[] {
  const result: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ",") {
        result.push(current);
        current = "";
      } else {
        current += ch;
      }
    }
  }
  result.push(current);
  return result;
}

// ── Source 1b: FuturesBench mirror CSVs (free, no key, no upload) ────────
//
// CFTC direct endpoints sit behind Cloudflare and 403 from server/Vercel
// IPs, and Socrata does the same intermittently. FuturesBench republishes
// the CFTC legacy futures-only reports as per-contract CSVs with full
// history and no auth — reachable from serverless IPs. Columns:
// report_date, open_interest, net_noncommercial, net_commercial,
// net_nonreportable, net_*_pct_oi (percent). We keep the latest ~5 years
// (260 weeks) — far more than the scoring window needs.
const FUTURESBENCH_CONTRACTS = [
  { slug: "euro", marketName: "EURO FX - CHICAGO MERCANTILE EXCHANGE" },
  { slug: "british-pound", marketName: "BRITISH POUND - CHICAGO MERCANTILE EXCHANGE" },
  { slug: "japanese-yen", marketName: "JAPANESE YEN - CHICAGO MERCANTILE EXCHANGE" },
  { slug: "australian-dollar", marketName: "AUSTRALIAN DOLLAR - CHICAGO MERCANTILE EXCHANGE" },
  { slug: "canadian-dollar", marketName: "CANADIAN DOLLAR - CHICAGO MERCANTILE EXCHANGE" },
  { slug: "new-zealand-dollar", marketName: "NEW ZEALAND DOLLAR - CHICAGO MERCANTILE EXCHANGE" },
  { slug: "swiss-franc", marketName: "SWISS FRANC - CHICAGO MERCANTILE EXCHANGE" },
  { slug: "dollar-index", marketName: "U.S. DOLLAR INDEX - ICE FUTURES U.S." },
];
const FUTURESBENCH_WEEKS = 260;

async function fetchFromFuturesBench(): Promise<CotRecord[]> {
  console.log("  [COT] Trying FuturesBench mirror CSVs...");
  const allRecords: CotRecord[] = [];
  let okContracts = 0;

  for (const c of FUTURESBENCH_CONTRACTS) {
    try {
      const res = await fetchWithRetry(
        `https://futuresbench.com/data/cot/${c.slug}.csv`,
        {
          headers: {
            Accept: "text/csv",
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
          },
        },
        `FuturesBench ${c.slug}`,
      );
      if (!res.ok) {
        console.warn(`  [COT] FuturesBench ${c.slug}: HTTP ${res.status}`);
        continue;
      }
      const text = await res.text();
      const lines = text.trim().split("\n");
      if (lines.length < 2) continue;
      const header = parseCsvLineLocal(lines[0]).map((h) => h.trim().toLowerCase());
      const iDate = header.indexOf("report_date");
      const iOI = header.indexOf("open_interest");
      const iNet = header.indexOf("net_noncommercial");
      const iPct = header.indexOf("net_noncommercial_pct_oi");
      if (iDate < 0 || iNet < 0) continue;

      const rows = lines.slice(1).filter((l) => l.trim());
      for (const line of rows.slice(-FUTURESBENCH_WEEKS)) {
        const cols = parseCsvLineLocal(line);
        const dateStr = cols[iDate]?.trim();
        const net = Number(cols[iNet]);
        const oi = iOI >= 0 ? Number(cols[iOI]) : 0;
        if (!dateStr || !Number.isFinite(net)) continue;
        const pctRaw = iPct >= 0 ? Number(cols[iPct]) : NaN;
        const netPct = Number.isFinite(pctRaw)
          ? pctRaw / 100 // percent → fraction, matching our convention
          : oi > 0
            ? net / oi
            : NaN;
        allRecords.push({
          date: dateStr,
          market_name: c.marketName,
          long_all: Math.max(0, net),
          short_all: Math.max(0, -net),
          open_interest: Number.isFinite(oi) ? oi : 0,
          net_lev: net,
          net_pct: netPct,
          contract: c.marketName,
        });
      }
      okContracts++;
    } catch (e: unknown) {
      console.warn(
        `  [COT] FuturesBench ${c.slug} failed: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  if (okContracts < 5 || allRecords.length === 0) {
    throw new Error(`only ${okContracts}/8 contracts fetched from FuturesBench`);
  }
  console.log(
    `  [COT] FuturesBench success: ${allRecords.length} records from ${okContracts} contracts`,
  );
  return allRecords;
}

// ── Source 2: Apify actor (COT report tracker) ───────────────────────────
//
// Calls the wiry_kingdom/cftc-cot-report-tracker actor (or bleffoo/cot-report
// fallback) on Apify's REST API. The actor runs on Apify's servers — different
// IP than ours, so it bypasses the Cloudflare 403 that blocks residential IPs
// from publicreporting.cftc.gov.
//
// If APIFY_API_TOKEN is unset, this function returns null and logs a warning
// (does NOT throw — the next source still gets a chance).
async function fetchFromApify(): Promise<CotRecord[] | null> {
  const token = process.env.APIFY_API_TOKEN;
  if (!token) {
    console.warn("  [COT] Source 2: APIFY_API_TOKEN not set — skipping Apify source.");
    return null;
  }
  console.log("  [COT] Source 2: Trying Apify actor (wiry_kingdom/cftc-cot-report-tracker)...");
  try {
    const actorId = "wiry_kingdom~cftc-cot-report-tracker";
    const url =
      `https://api.apify.com/v2/acts/${actorId}/run-sync-get-dataset-items` +
      `?token=${encodeURIComponent(token)}&timeout=60`;
    const res = await fetchWithTimeout(
      url,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          // Common inputs the actor accepts — fetch the latest COT report
          // for the 8 FX contracts we care about. The actor will return
          // what it can; we map whatever comes back into CotRecord[].
          contracts: WEB_CONTRACT_NAMES,
          format: "disaggregated",
          lookback_weeks: 12,
        }),
      },
      55000,
      "Apify COT actor",
    );
    if (!res.ok) {
      console.warn(`  [COT] Source 2: Apify HTTP ${res.status} — skipping.`);
      return null;
    }
    const raw: unknown = await res.json();
    if (!Array.isArray(raw) || raw.length === 0) {
      console.warn("  [COT] Source 2: Apify returned empty/non-array — skipping.");
      return null;
    }
    // The actor's output shape varies — try several common field names.
    const records: CotRecord[] = [];
    for (const item of raw as any[]) {
      const dateStr = item?.date ?? item?.reportDate ?? item?.report_date_as_yyyy_mm_dd;
      const marketName = item?.market_name ?? item?.marketName ?? item?.market_and_exchange_names;
      const longAll = Number(item?.long_all ?? item?.noncomm_positions_long_all ?? item?.longAll ?? 0) || 0;
      const shortAll = Number(item?.short_all ?? item?.noncomm_positions_short_all ?? item?.shortAll ?? 0) || 0;
      const openInterest = Number(item?.open_interest ?? item?.open_interest_all ?? item?.openInterest ?? 0) || 0;
      if (!dateStr || !marketName) continue;
      const netLev = longAll - shortAll;
      const netPct = openInterest > 0 ? netLev / openInterest : NaN;
      records.push({
        date: String(dateStr),
        market_name: String(marketName),
        long_all: longAll,
        short_all: shortAll,
        open_interest: openInterest,
        net_lev: netLev,
        net_pct: Number.isFinite(netPct) ? netPct : NaN,
      });
    }
    if (records.length === 0) {
      console.warn("  [COT] Source 2: Apify returned 0 parseable records — skipping.");
      return null;
    }
    console.log(`  [COT] Source 2 success: ${records.length} records from Apify actor`);
    return records;
  } catch (e: unknown) {
    console.warn(
      `  [COT] Source 2: Apify failed — ${e instanceof Error ? e.message : String(e)} — skipping.`,
    );
    return null;
  }
}

/** Internal helper: fetch with timeout (no retry). */
async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs: number,
  label: string,
): Promise<Response> {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(t);
  }
}

// ── Source 6: JSON snapshot (data/cot-snapshot.json) ─────────────────────
//
// Last-resort fallback. Same data as the CSV file but in JSON format for
// direct code use. Used when the CSV is missing/empty AND the network
// sources fail (Cloudflare 403 from residential IP, etc.).
function fetchFromSnapshot(): CotRecord[] | null {
  if (!fs.existsSync(SNAPSHOT_FILE_PATH)) {
    console.log("  [COT] Source 6 (snapshot): file not found — skipping.");
    return null;
  }
  try {
    const text = fs.readFileSync(SNAPSHOT_FILE_PATH, "utf-8");
    const parsed: unknown = JSON.parse(text);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      console.log("  [COT] Source 6 (snapshot): empty/non-array — skipping.");
      return null;
    }
    const records: CotRecord[] = [];
    for (const item of parsed as any[]) {
      const dateStr = item?.date;
      const marketName = item?.market_name;
      if (!dateStr || !marketName) continue;
      const longAll = Number(item?.long_all ?? 0) || 0;
      const shortAll = Number(item?.short_all ?? 0) || 0;
      const openInterest = Number(item?.open_interest ?? 0) || 0;
      const netLev = Number(item?.net_lev ?? (longAll - shortAll)) || (longAll - shortAll);
      let netPct: number;
      if (typeof item?.net_pct === "number" && Number.isFinite(item.net_pct)) {
        netPct = item.net_pct;
      } else {
        netPct = openInterest > 0 ? netLev / openInterest : NaN;
      }
      records.push({
        date: String(dateStr),
        market_name: String(marketName),
        long_all: longAll,
        short_all: shortAll,
        open_interest: openInterest,
        net_lev: netLev,
        net_pct: Number.isFinite(netPct) ? netPct : NaN,
      });
    }
    if (records.length === 0) {
      console.log("  [COT] Source 6 (snapshot): no parseable records — skipping.");
      return null;
    }
    console.log(`  [COT] Source 6 (snapshot) success: ${records.length} records`);
    return records;
  } catch (e: unknown) {
    console.warn(`  [COT] Source 6 (snapshot) failed: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}

// ── Utility: fetch with timeout and retry ────────────────────────────────
async function fetchWithRetry(
  url: string,
  options: RequestInit = {},
  label: string,
): Promise<Response> {
  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    try {
      const res = await fetch(url, {
        ...options,
        signal: controller.signal,
      });
      clearTimeout(timeout);
      return res;
    } catch (e: unknown) {
      clearTimeout(timeout);
      const isAbort = (e instanceof Error && e.name === "AbortError");
      const errMsg = isAbort
        ? `timed out after ${FETCH_TIMEOUT_MS}ms`
        : (e instanceof Error ? e.message : String(e));

      if (attempt < MAX_RETRIES - 1) {
        const delay = BACKOFF_DELAYS_MS[attempt] ?? 3000;
        console.warn(
          `  [COT] ${label} attempt ${attempt + 1} failed: ${errMsg} — retrying in ${delay}ms`,
        );
        await sleep(delay);
      } else {
        throw new Error(`${label} failed after ${MAX_RETRIES} attempts: ${errMsg}`);
      }
    }
  }
  throw new Error(`${label}: unreachable`);
}

// ── Source 1: CFTC Socrata API (JSON) ────────────────────────────────────
async function fetchFromSocrataJson(): Promise<CotRecord[]> {
  const url =
    `${COT_URL_JSON}?` +
    new URLSearchParams({
      $order: "report_date_as_yyyy_mm_dd DESC",
      $where: WHERE_CLAUSE,
      $limit: "2000",
    }).toString();

  console.log("  [COT] Source 1: Trying CFTC Socrata API (JSON)...");
  const res = await fetchWithRetry(url, {
    headers: {
      Accept: "application/json",
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
    },
  }, "Socrata JSON");

  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }

  const data: any[] = await res.json();
  if (!Array.isArray(data) || data.length === 0) {
    throw new Error("empty response");
  }

  const records = mapSocrataRecords(data);
  console.log(`  [COT] Source 1 success: ${records.length} records from Socrata JSON`);
  return records;
}

// ── Source 2: CFTC direct text report scraper ────────────────────────────
async function fetchFromCftcWeb(): Promise<CotRecord[]> {
  console.log("  [COT] Source 2: Trying CFTC website text report...");
  const res = await fetchWithRetry(COT_WEB_URL, {
    headers: {
      Accept: "text/html,application/xhtml+xml,text/plain",
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    },
  }, "CFTC Web");

  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }

  const html = await res.text();
  const records = parseCftcWebReport(html);

  if (records.length === 0) {
    throw new Error("no records parsed from web report");
  }

  console.log(`  [COT] Source 2 success: ${records.length} records from CFTC web`);
  return records;
}

// ── Source 3: CFTC Socrata API (CSV) ─────────────────────────────────────
async function fetchFromSocrataCsv(): Promise<CotRecord[]> {
  const url =
    `${COT_URL_CSV}?` +
    new URLSearchParams({
      $order: "report_date_as_yyyy_mm_dd DESC",
      $where: WHERE_CLAUSE,
      $limit: "2000",
    }).toString();

  console.log("  [COT] Source 3: Trying CFTC Socrata API (CSV)...");
  const res = await fetchWithRetry(url, {
    headers: {
      Accept: "text/csv",
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
    },
  }, "Socrata CSV");

  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }

  const csvText = await res.text();
  const records = parseCsvRecords(csvText);

  if (records.length === 0) {
    throw new Error("no records parsed from CSV");
  }

  console.log(`  [COT] Source 3 success: ${records.length} records from Socrata CSV`);
  return records;
}

// ── Source 4: FRED API (COT data via FRED series) ────────────────────────
// FRED provides COT data through specific series IDs.
// Currency COT series in FRED:
//   EUR: CFTC/099741FO  GBP: CFTC/096742FO  JPY: CFTC/097741FO
//   AUD: CFTC/232741FO  CAD: CFTC/090741FO  NZD: CFTC/112741FO
//   CHF: CFTC/092741FO  DXY: CFTC/141741FO
const FRED_COT_SERIES: Record<string, { series: string; currency: string }> = {
  "EURO FX":       { series: "CFTC/099741FO", currency: "EUR" },
  "BRITISH POUND": { series: "CFTC/096742FO", currency: "GBP" },
  "JAPANESE YEN":  { series: "CFTC/097741FO", currency: "JPY" },
  "AUSTRALIAN DOLLAR": { series: "CFTC/232741FO", currency: "AUD" },
  "CANADIAN DOLLAR":   { series: "CFTC/090741FO", currency: "CAD" },
  "NEW ZEALAND DOLLAR": { series: "CFTC/112741FO", currency: "NZD" },
  "SWISS FRANC":       { series: "CFTC/092741FO", currency: "CHF" },
  "U.S. DOLLAR INDEX":  { series: "CFTC/141741FO", currency: "USD" },
};

// ── Source 4: FRED API (COT observations) ──────────────────────────────────
async function fetchFromFredApi(): Promise<CotRecord[]> {
  const FRED_KEY = process.env.FRED_API_KEY;
  if (!FRED_KEY) {
    throw new Error("FRED_API_KEY not set");
  }

  console.log("  [COT] Source 4: Trying FRED API...");

  const allRecords: CotRecord[] = [];
  const endDate = new Date();
  const startDate = new Date();
  startDate.setFullYear(startDate.getFullYear() - 2); // 2 years of data

  for (const [contractName, info] of Object.entries(FRED_COT_SERIES)) {
    try {
      const url = `https://api.stlouisfed.org/fred/series/observations?` +
        new URLSearchParams({
          series_id: info.series.replace("CFTC/", ""),
          api_key: FRED_KEY,
          observation_start: startDate.toISOString().split("T")[0],
          observation_end: endDate.toISOString().split("T")[0],
          file_type: "json",
          sort_order: "desc",
          limit: "104", // ~2 years of weekly data
        }).toString();

      const res = await fetchWithRetry(url, {
        headers: { "Accept": "application/json" },
      }, `FRED ${info.currency}`);

      if (!res.ok) continue;

      const data = await res.json();
      const observations = data?.observations;
      if (!Array.isArray(observations) || observations.length === 0) continue;

      // Map FRED observations to CotRecord
      for (const obs of observations) {
        const netVal = parseFloat(obs.value);
        if (!Number.isFinite(netVal)) continue;

        const dateStr = obs.date; // YYYY-MM-DD
        // Canonical CotRecord shape: computeCotScores filters on
        // market_name + finite net_pct (or net_lev fallback), so the old
        // contract/long/short field names scored every currency as zero.
        // FRED series here are net-only (no open interest), so net_pct is
        // NaN and scoring falls back to the net_lev series.
        allRecords.push({
          date: dateStr,
          market_name:
            info.currency === "USD"
              ? "U.S. DOLLAR INDEX - ICE FUTURES U.S."
              : `${contractName} - CHICAGO MERCANTILE EXCHANGE`,
          long_all: Math.max(0, netVal),
          short_all: Math.max(0, -netVal),
          open_interest: 0,
          net_lev: netVal,
          net_pct: NaN,
          contract: contractName,
          currency: info.currency,
        });
      }
    } catch (e: unknown) {
      console.warn(`  [COT] FRED ${info.currency} failed: ${(e instanceof Error ? e.message : String(e))}`);
    }
  }

  if (allRecords.length === 0) {
    throw new Error("no records from FRED API");
  }

  console.log(`  [COT] Source 4 success: ${allRecords.length} records from FRED API`);
  return allRecords;
}

// ── Map Socrata JSON records to CotRecord[] ──────────────────────────────
function mapSocrataRecords(data: any[]): CotRecord[] {
  const records: CotRecord[] = [];
  for (const raw of data) {
    const dateStr = raw?.report_date_as_yyyy_mm_dd;
    if (!dateStr) continue;

    const longAll = Number(raw?.noncomm_positions_long_all ?? 0) || 0;
    const shortAll = Number(raw?.noncomm_positions_short_all ?? 0) || 0;
    const openInterest = Number(raw?.open_interest_all ?? 0) || 0;
    const netLev = longAll - shortAll;
    const netPct = openInterest > 0 ? netLev / openInterest : NaN;

    records.push({
      date: dateStr,
      market_name: raw?.market_and_exchange_names ?? "",
      long_all: longAll,
      short_all: shortAll,
      open_interest: openInterest,
      net_lev: netLev,
      net_pct: Number.isFinite(netPct) ? netPct : NaN,
    });
  }
  return records;
}

// ── Parse CFTC website text report ───────────────────────────────────────
//
// The page at https://www.cftc.gov/dea/fut/deacmelf.htm contains
// pre-formatted text with COT data in a fixed-width layout.
// Each contract section looks like:
//
//   EURO FX - CHICAGO MERCANTILE EXCHANGE        Code-099741
//   Futures and Options Combined:
//     :
//   :Noncommercial:
//   :   Long:     XXXXX     XXXXX     XXXXX     XXXXX     XXXXX
//   :   Short:     XXXXX     XXXXX     XXXXX     XXXXX     XXXXX
//   :Spreading:     XXXXX     XXXXX     XXXXX     XXXXX     XXXXX
//   :
//   :Commercial:
//   :   Long:     XXXXX     XXXXX     XXXXX     XXXXX     XXXXX
//   :   Short:     XXXXX     XXXXX     XXXXX     XXXXX     XXXXX
//   :
//   :Open interest is:     XXXXX     XXXXX     XXXXX     XXXXX     XXXXX
//
// The 5 columns represent the current week and 4 prior weeks.
// We extract the first column (current week) for noncommercial long/short.
function parseCftcWebReport(html: string): CotRecord[] {
  const records: CotRecord[] = [];

  // Strip HTML tags to get raw text content
  const text = html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<pre[^>]*>/gi, "\n")
    .replace(/<\/pre>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">");

  // Try to extract the report date from the header
  // The report typically has a line like "CFTC Commitment of Traders Report"
  // followed by a date line like "01/28/2025" or "January 28, 2025"
  let reportDate = extractReportDate(text);

  const lines = text.split("\n");

  for (const contractName of WEB_CONTRACT_NAMES) {
    // Find the section for this contract
    const sectionStart = findContractSection(lines, contractName);
    if (sectionStart < 0) continue;

    // Parse the noncommercial long/short and open interest from the section
    const parsed = parseContractSection(lines, sectionStart);
    if (!parsed) continue;

    const marketName = contractName.includes("U.S. DOLLAR INDEX")
      ? "U.S. DOLLAR INDEX - ICE FUTURES U.S."
      : `${contractName} - CHICAGO MERCANTILE EXCHANGE`;

    const dateStr = reportDate || new Date().toISOString().slice(0, 10);

    // For each week of data we found (most recent first)
    for (let weekIdx = 0; weekIdx < parsed.longCols.length; weekIdx++) {
      const longAll = parsed.longCols[weekIdx];
      const shortAll = parsed.shortCols[weekIdx];
      const openInterest = parsed.oiCols[weekIdx] ?? 0;
      const netLev = longAll - shortAll;
      const netPct = openInterest > 0 ? netLev / openInterest : NaN;

      // Compute date for this week (most recent = reportDate, prior weeks go back)
      const weekDate = computeWeekDate(dateStr, weekIdx);

      records.push({
        date: weekDate,
        market_name: marketName,
        long_all: longAll,
        short_all: shortAll,
        open_interest: openInterest,
        net_lev: netLev,
        net_pct: Number.isFinite(netPct) ? netPct : NaN,
      });
    }
  }

  return records;
}

/** Extract report date from CFTC text header */
function extractReportDate(text: string): string {
  // Pattern 1: MM/DD/YYYY format
  const mdyMatch = text.match(
    /(\d{2})\/(\d{2})\/(\d{4})/,
  );
  if (mdyMatch) {
    const [, mm, dd, yyyy] = mdyMatch;
    return `${yyyy}-${mm}-${dd}`;
  }

  // Pattern 2: Month DD, YYYY
  const monthNames = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
  ];
  const longMatch = text.match(
    new RegExp(
      `(${monthNames.join("|")})\\s+(\\d{1,2}),?\\s+(\\d{4})`,
    ),
  );
  if (longMatch) {
    const monthIdx = monthNames.indexOf(longMatch[1]);
    const day = parseInt(longMatch[2], 10);
    const year = longMatch[3];
    return `${year}-${String(monthIdx + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  // Pattern 3: YYYY-MM-DD in the text
  const isoMatch = text.match(/(\d{4}-\d{2}-\d{2})/);
  if (isoMatch) return isoMatch[1];

  return "";
}

/** Compute date for a week offset from the report date */
function computeWeekDate(baseDate: string, weekOffset: number): string {
  if (weekOffset === 0) return baseDate;
  try {
    const d = new Date(baseDate);
    d.setDate(d.getDate() - weekOffset * 7);
    return d.toISOString().slice(0, 10);
  } catch {
    return baseDate;
  }
}

/** Find the line index where a contract section starts */
function findContractSection(lines: string[], contractName: string): number {
  const upper = contractName.toUpperCase();
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].toUpperCase().includes(upper)) {
      return i;
    }
  }
  return -1;
}

/** Parse numeric columns from a "Long:" or "Short:" line */
function parseNumberLine(line: string): number[] {
  // Remove the label part (everything before the first number)
  // and extract all numbers
  const nums: number[] = [];
  // Match sequences of digits (possibly with commas)
  const matches = line.matchAll(/[\s:]([\d,]+)/g);
  for (const m of matches) {
    const val = parseInt(m[1].replace(/,/g, ""), 10);
    if (!isNaN(val) && val > 0) nums.push(val);
  }
  return nums;
}

interface ParsedSection {
  longCols: number[];
  shortCols: number[];
  oiCols: number[];
}

/** Parse noncommercial long/short and open interest from a contract section */
function parseContractSection(
  lines: string[],
  startIdx: number,
): ParsedSection | null {
  let longCols: number[] = [];
  let shortCols: number[] = [];
  let oiCols: number[] = [];

  // Look for "Futures and Options Combined" or "Futures Only" subsection
  // We prefer the combined (CFO) section
  let inCombined = false;
  let foundNoncommercialLong = false;
  let foundNoncommercialShort = false;
  let foundOpenInterest = false;

  for (let i = startIdx; i < Math.min(startIdx + 80, lines.length); i++) {
    const line = lines[i];
    const upperLine = line.toUpperCase();

    // Check if we hit the next contract section (stop parsing)
    if (
      i > startIdx &&
      WEB_CONTRACT_NAMES.some((name) => {
        const nameUpper = name.toUpperCase();
        return upperLine.includes(nameUpper) && !upperLine.includes(nameUpper + " -");
      }) === false &&
      WEB_CONTRACT_NAMES.some((name) => upperLine.includes(name.toUpperCase())) &&
      !upperLine.includes(lines[startIdx].toUpperCase().substring(0, 20))
    ) {
      // We've hit another contract header — stop
      break;
    }

    // Detect the combined futures+options section
    if (
      upperLine.includes("COMBINED") ||
      upperLine.includes("FUTURES AND OPTIONS")
    ) {
      inCombined = true;
      continue;
    }

    // Look for noncommercial lines
    if (upperLine.includes("NONCOMMERCIAL") || upperLine.includes("NON-COMMERCIAL")) {
      // The next lines should have Long: and Short:
      continue;
    }

    if (upperLine.includes("LONG") && !foundNoncommercialLong) {
      const nums = parseNumberLine(line);
      if (nums.length > 0) {
        longCols = nums;
        foundNoncommercialLong = true;
      }
    }

    if (upperLine.includes("SHORT") && !foundNoncommercialShort) {
      const nums = parseNumberLine(line);
      if (nums.length > 0) {
        shortCols = nums;
        foundNoncommercialShort = true;
      }
    }

    if (upperLine.includes("OPEN INTEREST") && !foundOpenInterest) {
      const nums = parseNumberLine(line);
      if (nums.length > 0) {
        oiCols = nums;
        foundOpenInterest = true;
      }
    }

    // Once we have all the data we need, stop
    if (
      foundNoncommercialLong &&
      foundNoncommercialShort &&
      foundOpenInterest
    ) {
      // Only take the data if we're in the combined section or if there's no combined section
      break;
    }
  }

  // If we didn't find the combined section data, try again without the combined requirement
  // (some reports use "Futures Only" format)
  if (longCols.length === 0 && shortCols.length === 0) {
    // Try a more aggressive parse: look for the first Long/Short after the contract name
    let foundLong = false;
    let foundShort = false;

    for (let i = startIdx + 1; i < Math.min(startIdx + 60, lines.length); i++) {
      const line = lines[i];
      const upperLine = line.toUpperCase();

      // Stop if we hit another contract
      if (
        WEB_CONTRACT_NAMES.some(
          (name) =>
            i > startIdx + 1 &&
            upperLine.includes(name.toUpperCase()) &&
            !upperLine.includes(lines[startIdx].toUpperCase().substring(0, 20)),
        )
      ) {
        break;
      }

      if (upperLine.includes("LONG") && !foundLong) {
        const nums = parseNumberLine(line);
        if (nums.length > 0) {
          longCols = nums;
          foundLong = true;
        }
      }

      if (upperLine.includes("SHORT") && !foundShort) {
        const nums = parseNumberLine(line);
        if (nums.length > 0) {
          shortCols = nums;
          foundShort = true;
        }
      }

      if (upperLine.includes("OPEN INTEREST") && oiCols.length === 0) {
        const nums = parseNumberLine(line);
        if (nums.length > 0) {
          oiCols = nums;
        }
      }

      if (foundLong && foundShort) break;
    }
  }

  if (longCols.length === 0 || shortCols.length === 0) {
    return null;
  }

  return { longCols, shortCols, oiCols };
}

// ── Parse Socrata CSV records ────────────────────────────────────────────
function parseCsvRecords(csvText: string): CotRecord[] {
  const lines = csvText.trim().split("\n");
  if (lines.length < 2) return [];

  // Parse header to find column indices
  const header = lines[0].split(",").map((h) => h.trim().replace(/"/g, ""));
  const dateIdx = header.indexOf("report_date_as_yyyy_mm_dd");
  const nameIdx = header.indexOf("market_and_exchange_names");
  const longIdx = header.indexOf("noncomm_positions_long_all");
  const shortIdx = header.indexOf("noncomm_positions_short_all");
  const oiIdx = header.indexOf("open_interest_all");

  if (dateIdx < 0 || nameIdx < 0 || longIdx < 0 || shortIdx < 0) {
    console.warn("  [COT] CSV header missing required columns");
    return [];
  }

  const records: CotRecord[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    if (cols.length <= Math.max(dateIdx, nameIdx, longIdx, shortIdx)) continue;

    const dateStr = cols[dateIdx]?.trim();
    if (!dateStr) continue;

    const marketName = cols[nameIdx]?.trim() ?? "";
    // Filter to only our target contracts
    const nameUpper = marketName.toUpperCase();
    const isTarget = WEB_CONTRACT_NAMES.some((c) =>
      nameUpper.includes(c.toUpperCase()),
    );
    if (!isTarget) continue;

    const longAll = Number(cols[longIdx] ?? 0) || 0;
    const shortAll = Number(cols[shortIdx] ?? 0) || 0;
    const openInterest = oiIdx >= 0 ? Number(cols[oiIdx] ?? 0) || 0 : 0;
    const netLev = longAll - shortAll;
    const netPct = openInterest > 0 ? netLev / openInterest : NaN;

    records.push({
      date: dateStr,
      market_name: marketName,
      long_all: longAll,
      short_all: shortAll,
      open_interest: openInterest,
      net_lev: netLev,
      net_pct: Number.isFinite(netPct) ? netPct : NaN,
    });
  }

  return records;
}

/** Parse a CSV line respecting quoted fields */
function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ",") {
        result.push(current);
        current = "";
      } else {
        current += ch;
      }
    }
  }
  result.push(current);
  return result;
}

// ── Source 5: Alpha Vantage COT API ───────────────────────────────────────
//
// Alpha Vantage exposes the same CFTC COT data via its `COT` function group,
// with the advantage of being a more reliable, well-documented REST API
// (no rate-limit flakiness like CFTC Socrata). Free tier = 25 req/day,
// which is more than enough for weekly COT updates (8 contracts × 1 req = 8).
//
// Endpoint: https://www.alphavantage.co/query?function=COT&symbol=EURO+FX
//
// Response shape:
//   {
//     "name": "EURO FX - COMMITMENTS OF TRADERS (NONREPORTABLE POSITIONS)",
//     "data": [
//       { "date": "2024-08-13", "noncomm_long_all": "175000", "noncomm_short_all": "120000", "open_interest_all": "500000" },
//       ...
//     ]
//   }
async function fetchFromAlphaVantage(): Promise<CotRecord[]> {
  const AV_KEY = process.env.ALPHA_VANTAGE_KEY;
  if (!AV_KEY) {
    throw new Error("ALPHA_VANTAGE_KEY not set");
  }

  console.log("  [COT] Source 5: Trying Alpha Vantage COT API...");

  const allRecords: CotRecord[] = [];

  // Use the same WEB_CONTRACT_NAMES as the CFTC scraper - AV accepts the same
  // contract-name format ("EURO FX", "BRITISH POUND", etc.).
  for (const contractName of WEB_CONTRACT_NAMES) {
    try {
      const url = `https://www.alphavantage.co/query?` +
        new URLSearchParams({
          function: "COT",
          symbol: contractName,
          interval: "weekly",
          apikey: AV_KEY,
        }).toString();

      const res = await fetchWithRetry(url, {
        headers: { "Accept": "application/json" },
      }, `AlphaVantage ${contractName}`);

      if (!res.ok) {
        console.warn(`  [COT] AlphaVantage ${contractName}: HTTP ${res.status}`);
        continue;
      }

      const data: any = await res.json();
      const observations = data?.data;
      if (!Array.isArray(observations) || observations.length === 0) {
        // AV returns { Note: "Thank you for using Alpha Vantage!" } when rate-limited.
        // Or { Information: "..." } when the symbol is invalid. Skip either way.
        if (data?.Note || data?.Information) {
          console.warn(`  [COT] AlphaVantage ${contractName}: rate-limited or invalid symbol`);
        }
        continue;
      }

      // Map currency from the COT_CONTRACTS table in constants.ts
      const currency = COT_CONTRACTS[contractName as keyof typeof COT_CONTRACTS] ?? contractName.slice(0, 3).toUpperCase();

      // Keep ~3 years (156 weekly observations): computeCotScores z-scores
      // the latest value against the full window, so an 8-week slice made
      // the percentile meaningless. Newest-first from the API.
      for (const obs of observations.slice(0, 156)) {
        const longAll = Number(obs?.noncomm_positions_long_all ?? obs?.noncomm_long_all ?? 0) || 0;
        const shortAll = Number(obs?.noncomm_positions_short_all ?? obs?.noncomm_short_all ?? 0) || 0;
        const openInterest = Number(obs?.open_interest_all ?? obs?.open_interest ?? 0) || 0;
        const dateStr = obs?.date;
        if (!dateStr) continue;

        const netLev = longAll - shortAll;
        const netPct = openInterest > 0 ? netLev / openInterest : 0;

        allRecords.push({
          date: dateStr,
          market_name: contractName,
          long_all: longAll,
          short_all: shortAll,
          open_interest: openInterest,
          net_lev: netLev,
          net_pct: netPct,
          contract: contractName,
          currency,
        });
      }
    } catch (e: unknown) {
      console.warn(`  [COT] AlphaVantage ${contractName} failed: ${(e instanceof Error ? e.message : String(e))}`);
    }
  }

  if (allRecords.length === 0) {
    throw new Error("no records from Alpha Vantage");
  }

  console.log(`  [COT] Source 5 success: ${allRecords.length} records from Alpha Vantage`);
  return allRecords;
}

// ── Multi-source COT fetcher ─────────────────────────────────────────────
//
// Sources are tried in order. The new CSV-file source (instant, no network)
// is first so we never need to touch the network if the user has uploaded a
// recent CSV. The Apify source is second — it runs on Apify's servers (not
// blocked by Cloudflare). The remaining sources are network-based and may
// return 403 from residential IPs.
//
// Each source's `fetch` returns either `CotRecord[]` (success, possibly
// empty) or `null` (skip this source — try the next one). The CSV and
// Apify sources use the `null` sentinel so a missing file or missing token
// doesn't crash the pipeline; the legacy CFTC sources still throw to
// signal a hard failure (which loadCotWithSource catches and converts to a
// "skip this source" log line).
const SOURCES: Array<{
  name: CotSource;
  fetch: () => Promise<CotRecord[] | null>;
}> = [
  { name: "csv-file", fetch: async () => fetchFromCsvFile() },
  { name: "futuresbench", fetch: fetchFromFuturesBench },
  { name: "apify", fetch: fetchFromApify },
  { name: "cftc-api-json", fetch: fetchFromSocrataJson },
  { name: "cftc-web", fetch: fetchFromCftcWeb },
  { name: "cftc-api-csv", fetch: fetchFromSocrataCsv },
  { name: "fred-api", fetch: fetchFromFredApi },
  { name: "alpha-vantage", fetch: fetchFromAlphaVantage },
  { name: "snapshot", fetch: async () => fetchFromSnapshot() },
];

/** COT is published weekly (Tue data, Fri release). Older than ~2 weeks
 *  means a bundled file/snapshot went stale — prefer live sources. */
const COT_STALE_DAYS = 14;

function latestCotMs(records: CotRecord[]): number {
  let max = 0;
  for (const r of records) {
    const t = new Date(r.date).getTime();
    if (Number.isFinite(t) && t > max) max = t;
  }
  return max;
}

function isStaleCot(records: CotRecord[]): boolean {
  const ms = latestCotMs(records);
  return ms > 0 && Date.now() - ms > COT_STALE_DAYS * 24 * 60 * 60 * 1000;
}

/**
 * Load COT historical positioning data via multi-source fetcher.
 *
 * Tries 9 sources in order:
 *   1. CSV file (data/cot-data.csv) — user-uploaded, instant when fresh
 *   2. FuturesBench mirror CSVs — free, no key, full history (CFTC data
 *      republished; reachable from server IPs that CFTC blocks)
 *   3. Apify actor — bypasses Cloudflare (needs APIFY_API_TOKEN)
 *   4. CFTC Socrata API (JSON) — may 403
 *   5. CFTC website text report scraper — may 403
 *   6. CFTC Socrata API (CSV) — may 403
 *   7. FRED API (COT observations, net-only)
 *   8. Alpha Vantage COT API
 *   9. JSON snapshot (data/cot-snapshot.json) — last resort
 *
 * Data older than COT_STALE_DAYS is never accepted from an early source:
 * it is kept only as a last-resort fallback while fresher sources are tried.
 *
 * Returns `[]` on all-source failure (engine degrades to all-zero COT scores).
 */
export async function loadCot(): Promise<CotRecord[]> {
  const result = await loadCotWithSource();
  return result.records;
}

/**
 * Load COT data with source tracking information.
 */
export async function loadCotWithSource(): Promise<CotLoadResult> {
  // ── cache lookup ───────────────────────────────────────────────────────
  try {
    const cached = await db.qmCotCache.findUnique({
      where: { id: "current" },
    });
    if (cached) {
      const ageMs = Date.now() - cached.fetchedAt.getTime();
      if (ageMs < CACHE_TTL_MS) {
        try {
          const parsed = JSON.parse(cached.payload);
          if (Array.isArray(parsed) && parsed.length > 0) {
            if (isStaleCot(parsed as CotRecord[])) {
              console.warn(
                `  [COT] cache hit but data is stale (latest ${new Date(latestCotMs(parsed as CotRecord[])).toISOString().slice(0, 10)}) — refetching from live sources`,
              );
            } else {
              const cacheSource = (cached.source as CotSource) || "cache";
              console.log(
                `  [COT] cache hit — ${parsed.length} records (age ${Math.round(ageMs / 3600000)}h, source: ${cacheSource})`,
              );
              return {
                records: parsed as CotRecord[],
                source: cacheSource,
                fromCache: true,
              };
            }
          }
        } catch {
          // fall through to live fetch
        }
      }
    }
  } catch (e: unknown) {
    console.warn(`  [COT] cache lookup failed: ${(e instanceof Error ? e.message : String(e))}`);
  }

  // ── Try each source in order ───────────────────────────────────────────
  // Stale bundled data (CSV/snapshot) is kept only as a last-resort
  // fallback: previously the CSV source always won, so months-old bundled
  // COT data silently served forever and live sources were never tried.
  let fallbackStale: { records: CotRecord[]; source: CotSource } | null = null;
  for (const source of SOURCES) {
    try {
      const records = await source.fetch();
      // null = source chose to skip itself (e.g. CSV file not present, no
      // Apify token). The source has already logged a message — try the next
      // one silently (no stack-trace warning).
      if (records === null) {
        continue;
      }
      if (records.length > 0 && isStaleCot(records)) {
        if (!fallbackStale) fallbackStale = { records, source: source.name };
        console.warn(
          `  [COT] Source "${source.name}" data is stale (latest ${new Date(latestCotMs(records)).toISOString().slice(0, 10)}) — trying fresher sources`,
        );
        continue;
      }
      // Guard: don't cache records that produce all-zero scores — this was
      // the root cause of the "0 COT scores" bug. When the CFTC API returned
      // data but the parsing failed (records had no `ccy` field, or the
      // market names didn't match), `computeCotScores` produced all zeros.
      // The all-zero result was cached for 3 days (CACHE_TTL_MS), and the
      // user kept seeing "0 COT scores" even after the CFTC API recovered.
      // Now: verify scores are non-zero before caching. If all zero, skip the
      // cache write so the next request fetches fresh + retries parsing.
      if (records.length > 0) {
        const testScores = computeCotScores(records).scores;
        const allZero = Object.values(testScores).every((v) => v === 0);
        if (allZero) {
          console.warn(
            `  [COT] Source ${source.name} returned ${records.length} records but scores are all 0 — NOT caching (prevents 3-day stale-zero-cache bug). The records may have an unexpected format.`,
          );
          // Still return the records — the pipeline can use them even if
          // scores are 0 (COT is only 7.5% of composite). Don't fall through
          // to the next source; the records are valid, just the scoring failed.
          return {
            records,
            source: source.name,
            fromCache: false,
          };
        }
        // ── cache write (only for non-zero scores) ────────────────────────
        try {
          await db.qmCotCache.upsert({
            where: { id: "current" },
            create: {
              id: "current",
              payload: JSON.stringify(records),
              source: source.name,
            },
            update: {
              payload: JSON.stringify(records),
              source: source.name,
              fetchedAt: new Date(),
            },
          });
        } catch (e: unknown) {
          console.warn(`  [COT] cache write failed: ${(e instanceof Error ? e.message : String(e))}`);
        }

        return {
          records,
          source: source.name,
          fromCache: false,
        };
      }
    } catch (e: unknown) {
      console.warn(
        `  [COT] Source "${source.name}" failed: ${(e instanceof Error ? e.message : String(e))}`,
      );
    }
  }

  // ── All sources failed ─────────────────────────────────────────────────
  if (fallbackStale) {
    console.warn(
      `  [COT] No fresh source available — returning stale fallback from "${fallbackStale.source}" (latest ${new Date(latestCotMs(fallbackStale.records)).toISOString().slice(0, 10)}). Scores will be flagged stale downstream.`,
    );
    return {
      records: fallbackStale.records,
      source: fallbackStale.source,
      fromCache: false,
    };
  }
  console.error(
    "  [COT] ALL SOURCES FAILED — returning empty array. COT scores will be all-zero.",
  );
  return {
    records: [],
    source: "cache", // No source succeeded
    fromCache: false,
  };
}

// ─── helpers ───────────────────────────────────────────────────────────────

function clamp(x: number, lo = -1, hi = 1): number {
  return Math.max(lo, Math.min(hi, x));
}

function safeLast(arr: CotRecord[], field: keyof CotRecord): number {
  for (let i = arr.length - 1; i >= 0; i--) {
    const v = arr[i][field];
    if (typeof v === "number" && Number.isFinite(v)) return v;
  }
  return 0;
}

function safeLastNetPct(arr: CotRecord[]): number {
  for (let i = arr.length - 1; i >= 0; i--) {
    const v = arr[i].net_pct;
    if (Number.isFinite(v)) return v;
  }
  return 0;
}

/**
 * Compute COT scores per currency.
 *
 * Returns `{ scores, details }` mirroring the Python tuple. Empty input →
 * all currencies get the empty_detail (BUG 7 fix).
 *
 * Score is a clamped z-score (`(x - mean) / std / 2.5`, clamped [-1, 1]).
 */
export function computeCotScores(cotRecords: CotRecord[]): {
  scores: Record<string, number>;
  details: Record<string, CotDetail>;
} {
  const scores: Record<string, number> = {};
  const details: Record<string, CotDetail> = {};

  const emptyDetail: CotDetail = {
    net_long_k: 0,
    net_pct: 0,
    cot_score: 0,
    percentile: 0.5,
    crowded: false,
    lev_l: 0,
    lev_s: 0,
  };

  if (cotRecords.length === 0) {
    for (const c of CURRENCIES) {
      scores[c] = 0;
      details[c] = { ...emptyDetail };
    }
    return { scores, details };
  }

  for (const [ccy, kw] of Object.entries(COT_CONTRACTS)) {
    const kwUpper = kw.toUpperCase();
    // Filter rows containing the contract name (case-insensitive contains).
    const matched = cotRecords
      .filter((r) => r.market_name && r.market_name.toUpperCase().includes(kwUpper))
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    // Prefer net as % of open interest; net-only sources (FRED) have no OI,
    // so fall back to scoring the net_lev series itself.
    const subPct = matched.filter((r) => Number.isFinite(r.net_pct));
    const useLev = subPct.length < 5;
    const sub = useLev
      ? matched.filter((r) => Number.isFinite(r.net_lev))
      : subPct;

    if (sub.length < 5) {
      scores[ccy] = 0;
      details[ccy] = { ...emptyDetail };
      continue;
    }

    // Compute z-score of last value vs full window.
    const values = sub.map((r) => (useLev ? r.net_lev : r.net_pct));
    const n = values.length;
    const mean = values.reduce((a, b) => a + b, 0) / n;
    const variance =
      values.reduce((a, b) => a + (b - mean) ** 2, 0) / n;
    const std = Math.sqrt(variance);
    const lastVal = values[n - 1];

    const z = std > 0 ? clamp((lastVal - mean) / std / 2.5) : 0;

    // Percentile rank of the last value
    let below = 0;
    for (const v of values) if (v <= lastVal) below++;
    const pct = below / n;

    scores[ccy] = Math.round(z * 1000) / 1000;
    details[ccy] = {
      net_long_k: Math.round((safeLast(sub, "net_lev") / 1000) * 10) / 10,
      lev_l: Math.round((safeLast(sub, "long_all") / 1000) * 10) / 10,
      lev_s: Math.round((safeLast(sub, "short_all") / 1000) * 10) / 10,
      net_pct: Math.round(safeLastNetPct(sub) * 100 * 10) / 10,
      cot_score: Math.round(z * 1000) / 1000,
      percentile: Math.round(pct * 100) / 100,
      crowded: pct > 0.9 || pct < 0.1,
    };
  }

  // USD has no direct CFTC contract — derive from DXY index data if
  // available, otherwise default to zeros.
  if (scores["USD"] === undefined) {
    // Try to compute from U.S. DOLLAR INDEX contract data
    const dxyKeyword = "U.S. DOLLAR INDEX";
    const dxyMatched = cotRecords
      .filter((r) => r.market_name && r.market_name.toUpperCase().includes(dxyKeyword))
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const dxyPct = dxyMatched.filter((r) => Number.isFinite(r.net_pct));
    const dxyUseLev = dxyPct.length < 5;
    const dxySub = dxyUseLev
      ? dxyMatched.filter((r) => Number.isFinite(r.net_lev))
      : dxyPct;

    if (dxySub.length >= 5) {
      const values = dxySub.map((r) => (dxyUseLev ? r.net_lev : r.net_pct));
      const n = values.length;
      const mean = values.reduce((a, b) => a + b, 0) / n;
      const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / n;
      const std = Math.sqrt(variance);
      const lastVal = values[n - 1];
      const z = std > 0 ? clamp((lastVal - mean) / std / 2.5) : 0;
      let below = 0;
      for (const v of values) if (v <= lastVal) below++;
      const pct = below / n;

      scores["USD"] = Math.round(z * 1000) / 1000;
      details["USD"] = {
        net_long_k: Math.round((safeLast(dxySub, "net_lev") / 1000) * 10) / 10,
        lev_l: Math.round((safeLast(dxySub, "long_all") / 1000) * 10) / 10,
        lev_s: Math.round((safeLast(dxySub, "short_all") / 1000) * 10) / 10,
        net_pct: Math.round(safeLastNetPct(dxySub) * 100 * 10) / 10,
        cot_score: Math.round(z * 1000) / 1000,
        percentile: Math.round(pct * 100) / 100,
        crowded: pct > 0.9 || pct < 0.1,
      };
    } else {
      scores["USD"] = 0;
      details["USD"] = { ...emptyDetail };
    }
  }

  return { scores, details };
}


// MACROSYNERGY: Crowding Z-Score (crowded-trades-and-consequences)
export interface CrowdingScore { zScore: number; herdingRate: number; crowdingScore: number; isCrowded: boolean; label: "CROWDED_LONG" | "CROWDED_SHORT" | "NOT_CROWDED"; }
export function computeCrowdingScore(params: { percentile?: number | null; netLev?: number | null; previousNetLev?: number | null; historicalNet?: number[]; }): CrowdingScore {
  let zScore = 0;
  if (params.historicalNet && params.historicalNet.length >= 10) { const m = params.historicalNet.reduce((s, x) => s + x, 0) / params.historicalNet.length; const sd = Math.sqrt(params.historicalNet.reduce((s, x) => s + (x - m) ** 2, 0) / (params.historicalNet.length - 1)); zScore = sd > 0 && params.netLev != null ? (params.netLev - m) / sd : 0; }
  else if (params.percentile != null) zScore = (params.percentile - 0.5) * 2;
  let herdingRate = 0;
  if (params.netLev != null && params.previousNetLev != null && params.previousNetLev !== 0) herdingRate = (params.netLev - params.previousNetLev) / Math.abs(params.previousNetLev);
  const cs = 0.6 * Math.abs(zScore) + 0.4 * Math.abs(herdingRate); const crowded = cs > 1.0;
  const label = crowded ? (zScore > 0 ? "CROWDED_LONG" : "CROWDED_SHORT") : "NOT_CROWDED";
  return { zScore, herdingRate, crowdingScore: cs, isCrowded: crowded, label };
}
