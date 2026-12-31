// ─── G10 2-year yield legs (free sources) ────────────────────────────────────
//
// One 2Y series per G8 currency, from official free endpoints where a 2Y
// exists, and an honest 3-month front-end proxy where no free 2Y exists:
//
//   USD  2Y  FRED DGS2 (US Treasury 2Y, daily)
//   EUR  2Y  ECB Data Portal AAA yield curve, 2Y spot (daily)
//   GBP  2Y  Bank of England nominal gilt spot curve, 2Y (daily)
//   JPY  2Y  Japan MOF JGB interest rates, 2Y column (daily)
//   CAD  2Y  Bank of Canada Valet, 2Y benchmark bond yield (daily)
//   AUD 3M   FRED IR3TIB01AUM156N (3-month interbank — proxy, NOT 2Y)
//   NZD 3M   FRED IR3TIB01NZM156N (proxy)
//   CHF 3M   FRED IR3TIB01CHM156N (proxy)
//
// Every row is labelled with its source and a `proxy` flag so the UI never
// presents a 3M rate as a 2Y yield. All fetchers return [] on failure and are
// cached in memory for 24h (FRED itself also caches in QmFredCache).

import { fetchFredSeries } from "./fred";
import { getBoeNominalDaily } from "./boe-nominal";

export interface RatePt {
  date: string; // YYYY-MM-DD
  value: number; // percent
}

export interface TwoYearSeries {
  ccy: string;
  points: RatePt[];
  source: string;
  proxy: boolean;
}

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const START = "2019-01-01";

function fromFred(series: Array<{ date: string; value: number }>): RatePt[] {
  return series
    .filter((p) => Number.isFinite(p.value))
    .map((p) => ({ date: p.date.slice(0, 10), value: p.value }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

async function fetchEcb2y(): Promise<RatePt[]> {
  const url =
    `https://data-api.ecb.europa.eu/service/data/YC/B.U2.EUR.4F.G_N_A.SV_C_YM.SR_2Y` +
    `?startPeriod=${START}&format=csvdata`;
  const res = await fetch(url, { signal: AbortSignal.timeout(30000), cache: "no-store" });
  if (!res.ok) throw new Error(`ECB YC HTTP ${res.status}`);
  const text = await res.text();
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const header = lines[0]!.split(",");
  const ti = header.indexOf("TIME_PERIOD");
  const vi = header.indexOf("OBS_VALUE");
  if (ti < 0 || vi < 0) return [];
  const out: RatePt[] = [];
  for (const line of lines.slice(1)) {
    const cols = line.split(",");
    const date = cols[ti];
    const val = Number(cols[vi]);
    if (!date || !/^\d{4}-\d{2}-\d{2}/.test(date)) continue;
    if (Number.isFinite(val)) out.push({ date: date.slice(0, 10), value: val });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

async function fetchBoc2y(): Promise<RatePt[]> {
  const key = "BD.CDN.2YR.DQ.YLD";
  const url = `https://www.bankofcanada.ca/valet/observations/${key}/json?start_date=${START}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(30000), cache: "no-store" });
  if (!res.ok) throw new Error(`BoC valet HTTP ${res.status}`);
  const json = (await res.json()) as {
    observations?: Array<Record<string, unknown>>;
  };
  const out: RatePt[] = [];
  for (const o of json.observations ?? []) {
    const d = typeof o.d === "string" ? o.d : null;
    const cell = o[key] as { v?: string | number } | undefined;
    const v = cell && cell.v != null ? Number(cell.v) : NaN;
    if (d && Number.isFinite(v)) out.push({ date: d.slice(0, 10), value: v });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

function parseMofCsv(text: string): RatePt[] {
  const clean = text.replace(/^\uFEFF/, "");
  const lines = clean.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const headerIdx = lines.findIndex((l) => l.startsWith("Date,"));
  if (headerIdx < 0) return [];
  const header = lines[headerIdx]!.split(",").map((h) => h.trim());
  const col2y = header.findIndex((h) => h.toUpperCase() === "2Y");
  if (col2y < 0) return [];
  const out: RatePt[] = [];
  for (const line of lines.slice(headerIdx + 1)) {
    const cols = line.split(",");
    const rawDate = (cols[0] ?? "").trim();
    const m = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(rawDate);
    if (!m) continue;
    const date = `${m[1]}-${m[2]!.padStart(2, "0")}-${m[3]!.padStart(2, "0")}`;
    const val = Number((cols[col2y] ?? "").trim());
    if (Number.isFinite(val)) out.push({ date, value: val });
  }
  return out;
}

async function fetchMof2y(): Promise<RatePt[]> {
  const base = "https://www.mof.go.jp/english/policy/jgbs/reference/interest_rate/";
  const urls = [`${base}historical/jgbcme_all.csv`, `${base}jgbcme.csv`];
  const merged = new Map<string, number>();
  for (const url of urls) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30000), cache: "no-store" });
      if (!res.ok) continue;
      for (const p of parseMofCsv(await res.text())) {
        if (p.date >= START) merged.set(p.date, p.value);
      }
    } catch {
      // try the next file
    }
  }
  return [...merged.entries()]
    .map(([date, value]) => ({ date, value }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

async function fetchBoe2y(): Promise<RatePt[]> {
  const curve = await getBoeNominalDaily();
  if (!curve) return [];
  return curve.rows
    .filter((r) => r.y2 != null && r.date >= START)
    .map((r) => ({ date: r.date, value: r.y2 as number }));
}

async function fetchProxy3m(seriesId: string): Promise<RatePt[]> {
  const s = await fetchFredSeries(seriesId, { observationStart: START }).catch(() => []);
  return fromFred(s as Array<{ date: string; value: number }>);
}

interface LegDef {
  ccy: string;
  source: string;
  proxy: boolean;
  load: () => Promise<RatePt[]>;
}

const LEGS: LegDef[] = [
  {
    ccy: "USD",
    source: "FRED DGS2 (US 2Y Treasury, daily)",
    proxy: false,
    load: async () => fromFred((await fetchFredSeries("DGS2")) as Array<{ date: string; value: number }>),
  },
  {
    ccy: "EUR",
    source: "ECB Data Portal AAA yield curve, 2Y spot (daily)",
    proxy: false,
    load: fetchEcb2y,
  },
  {
    ccy: "GBP",
    source: "Bank of England nominal gilt spot curve, 2Y (daily)",
    proxy: false,
    load: fetchBoe2y,
  },
  {
    ccy: "JPY",
    source: "Japan MOF JGB interest rates, 2Y (daily)",
    proxy: false,
    load: fetchMof2y,
  },
  {
    ccy: "CAD",
    source: "Bank of Canada Valet, 2Y benchmark bond yield (daily)",
    proxy: false,
    load: fetchBoc2y,
  },
  {
    ccy: "AUD",
    source: "FRED IR3TIB01AUM156N (3M interbank — proxy, not 2Y)",
    proxy: true,
    load: () => fetchProxy3m("IR3TIB01AUM156N"),
  },
  {
    ccy: "NZD",
    source: "FRED IR3TIB01NZM156N (3M interbank — proxy, not 2Y)",
    proxy: true,
    load: () => fetchProxy3m("IR3TIB01NZM156N"),
  },
  {
    ccy: "CHF",
    source: "FRED IR3TIB01CHM156N (3M interbank — proxy, not 2Y)",
    proxy: true,
    load: () => fetchProxy3m("IR3TIB01CHM156N"),
  },
];

let cache: { at: number; value: Record<string, TwoYearSeries> } | null = null;

/** All G8 legs (2Y where free, labelled 3M proxy otherwise). Never throws. */
export async function getAllTwoYearSeries(): Promise<Record<string, TwoYearSeries>> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.value;
  const entries = await Promise.all(
    LEGS.map(async (leg) => {
      let points: RatePt[] = [];
      try {
        points = await leg.load();
      } catch (e: unknown) {
        console.warn(
          `  [G10-2Y] ${leg.ccy} failed: ${e instanceof Error ? e.message : String(e)}`
        );
      }
      return [
        leg.ccy,
        { ccy: leg.ccy, points, source: leg.source, proxy: leg.proxy } as TwoYearSeries,
      ] as const;
    })
  );
  const value: Record<string, TwoYearSeries> = {};
  for (const [ccy, series] of entries) value[ccy] = series;
  cache = { at: Date.now(), value };
  return value;
}

/** Latest value for one currency, or null when unavailable. */
export async function latestTwoYearPct(
  ccy: string
): Promise<{ value: number; date: string; source: string; proxy: boolean } | null> {
  const all = await getAllTwoYearSeries();
  const series = all[ccy.toUpperCase()];
  if (!series || series.points.length === 0) return null;
  const last = series.points[series.points.length - 1]!;
  return { ...last, source: series.source, proxy: series.proxy };
}
