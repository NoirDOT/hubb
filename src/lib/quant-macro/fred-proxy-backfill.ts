// ─── FRED proxy events (rolling-mean expectation, honestly labelled) ────────
//
// True consensus history cannot be bought back for free: the ForexFactory
// feed only carries the current week. Until the live consensus ledger has
// years of prints, the reaction study needs a bridge: a "proxy surprise"
// measured against a naive expectation — the rolling mean of the previous
// W prints of the same series, first-release values only.
//
// Rules (never broken):
//   - forecast for print t uses ONLY prints strictly before t (pastValues),
//     first-release (ALFRED) values, never the current or revised print.
//   - rows are written with surpriseKind = "proxy" and source = "fred-proxy".
//   - a row that already holds a real consensus forecast is NEVER overwritten
//     by a proxy row (skippedConsensus counter).
//   - re-runs are idempotent (upsert on currency+event+release_ts_utc).
//
// Prints are the published change, not the index level: CPI/PCE/HICP are
// month-on-month %, payrolls are the monthly change in thousands,
// unemployment is the rate level %, claims are the weekly level (thousands).
//
// Release timestamps: FRED first-release dates carry no time of day, so each
// series maps to its usual release time in UTC (DST-aware for US/EU/UK).
// Japan prints 08:30 JST = 23:30 UTC the previous day.

import { db } from "@/lib/db";
import { fetchFredFirstReleaseSeries } from "./fred-vintage";
import { eventCodeFor } from "./event-store";
import type { FredSeries } from "./types";

export type ProxyTransform = "index-mom-pct" | "level-diff" | "level";
type DstRegion = "us" | "eu" | "uk" | "none";

export interface ProxySeriesDef {
  seriesId: string;
  currency: string;
  event: string;
  transform: ProxyTransform;
  /** Rolling window of past prints used as the naive expectation. */
  window: number;
  decimals: number;
  importance: "high" | "medium";
  /** Usual release time in UTC (standard time; DST shifts it one hour earlier). */
  hourUtc: number;
  minuteUtc: number;
  /** Whole days to add to the FRED release date (Japan: -1 at 23:30 UTC). */
  dayOffset: number;
  dst: DstRegion;
}

export const PROXY_SERIES: ProxySeriesDef[] = [
  // USD — direction setters first
  { seriesId: "CPIAUCSL", currency: "USD", event: "Consumer Price Index", transform: "index-mom-pct", window: 12, decimals: 2, importance: "high", hourUtc: 13, minuteUtc: 30, dayOffset: 0, dst: "us" },
  { seriesId: "PCEPILFE", currency: "USD", event: "Core PCE Price Index", transform: "index-mom-pct", window: 12, decimals: 2, importance: "high", hourUtc: 13, minuteUtc: 30, dayOffset: 0, dst: "us" },
  { seriesId: "PAYEMS", currency: "USD", event: "Non-Farm Employment Change", transform: "level-diff", window: 12, decimals: 0, importance: "high", hourUtc: 13, minuteUtc: 30, dayOffset: 0, dst: "us" },
  { seriesId: "UNRATE", currency: "USD", event: "Unemployment Rate", transform: "level", window: 12, decimals: 1, importance: "high", hourUtc: 13, minuteUtc: 30, dayOffset: 0, dst: "us" },
  { seriesId: "INDPRO", currency: "USD", event: "Industrial Production", transform: "index-mom-pct", window: 12, decimals: 2, importance: "medium", hourUtc: 14, minuteUtc: 15, dayOffset: 0, dst: "us" },
  { seriesId: "ICSA", currency: "USD", event: "Jobless Claims", transform: "level", window: 26, decimals: 0, importance: "medium", hourUtc: 13, minuteUtc: 30, dayOffset: 0, dst: "us" },
  // EUR
  { seriesId: "CP0000EZ19M086NEST", currency: "EUR", event: "Harmonized Index of Consumer Prices", transform: "index-mom-pct", window: 12, decimals: 2, importance: "high", hourUtc: 10, minuteUtc: 0, dayOffset: 0, dst: "eu" },
  { seriesId: "LRHUTTTTEZM156S", currency: "EUR", event: "Unemployment Rate", transform: "level", window: 12, decimals: 1, importance: "high", hourUtc: 10, minuteUtc: 0, dayOffset: 0, dst: "eu" },
  // GBP (ONS publishes 07:00 local)
  { seriesId: "GBRCPIALLMINMEI", currency: "GBP", event: "Consumer Price Index", transform: "index-mom-pct", window: 12, decimals: 2, importance: "high", hourUtc: 7, minuteUtc: 0, dayOffset: 0, dst: "uk" },
  { seriesId: "LRHUTTTTGBM156S", currency: "GBP", event: "Unemployment Rate", transform: "level", window: 12, decimals: 1, importance: "high", hourUtc: 7, minuteUtc: 0, dayOffset: 0, dst: "uk" },
  // JPY (08:30 JST on release day = 23:30 UTC previous day)
  { seriesId: "CPALCY01JPM661N", currency: "JPY", event: "Consumer Price Index", transform: "index-mom-pct", window: 12, decimals: 2, importance: "high", hourUtc: 23, minuteUtc: 30, dayOffset: -1, dst: "none" },
  { seriesId: "LRHUTTTTJPM156S", currency: "JPY", event: "Unemployment Rate", transform: "level", window: 12, decimals: 1, importance: "high", hourUtc: 23, minuteUtc: 30, dayOffset: -1, dst: "none" },
];

// ─── Release instant (FRED release date + usual local time, DST-aware) ──────

function nthSunday(year: number, monthIdx: number, n: number): Date {
  const d = new Date(Date.UTC(year, monthIdx, 1));
  const dow = d.getUTCDay();
  const firstSunday = 1 + ((7 - dow) % 7);
  return new Date(Date.UTC(year, monthIdx, firstSunday + (n - 1) * 7));
}

function lastSunday(year: number, monthIdx: number): Date {
  const last = new Date(Date.UTC(year, monthIdx + 1, 0));
  return new Date(Date.UTC(year, monthIdx, last.getUTCDate() - last.getUTCDay()));
}

function dstActive(region: DstRegion, dateUtc: Date): boolean {
  const y = dateUtc.getUTCFullYear();
  if (region === "us") {
    // Second Sunday in March 07:00 UTC → first Sunday in November 06:00 UTC.
    const start = new Date(nthSunday(y, 2, 2).getTime() + 7 * 3600000);
    const end = new Date(nthSunday(y, 10, 1).getTime() + 6 * 3600000);
    return dateUtc >= start && dateUtc < end;
  }
  if (region === "eu" || region === "uk") {
    // Last Sunday in March 01:00 UTC → last Sunday in October 01:00 UTC.
    const start = new Date(lastSunday(y, 2).getTime() + 3600000);
    const end = new Date(lastSunday(y, 9).getTime() + 3600000);
    return dateUtc >= start && dateUtc < end;
  }
  return false;
}

/** UTC instant for a FRED first-release date (YYYY-MM-DD) under a series def. */
export function proxyReleaseInstantUtc(def: ProxySeriesDef, releaseDate: string): Date {
  const [y, m, d] = releaseDate.split("-").map(Number);
  const base = Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1);
  let ms = base + def.dayOffset * 86400000 + def.hourUtc * 3600000 + def.minuteUtc * 60000;
  if (dstActive(def.dst, new Date(ms))) ms -= 3600000;
  return new Date(ms);
}

// ─── Prints ───────────────────────────────────────────────────────────────────

export interface ProxyPrint {
  releaseDate: string;
  value: number;
}

/** Published-change prints from a first-release series, in release order. */
export function printsFromFirstRelease(points: FredSeries, transform: ProxyTransform): ProxyPrint[] {
  const out: ProxyPrint[] = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    if (transform === "level") {
      out.push({ releaseDate: p.date, value: p.value });
    } else if (transform === "level-diff") {
      if (i === 0) continue;
      out.push({ releaseDate: p.date, value: p.value - points[i - 1]!.value });
    } else {
      // index-mom-pct
      if (i === 0) continue;
      const prev = points[i - 1]!.value;
      if (!(prev > 0)) continue;
      out.push({ releaseDate: p.date, value: 100 * (p.value / prev - 1) });
    }
  }
  return out;
}

function meanAbs(xs: number[]): number {
  return xs.reduce((s, x) => s + x, 0) / xs.length;
}

// ─── Sync ─────────────────────────────────────────────────────────────────────

export interface ProxySeriesResult {
  seriesId: string;
  currency: string;
  event: string;
  fetched: number;
  prints: number;
  created: number;
  updated: number;
  skippedConsensus: number;
  errors: number;
}

export interface FredProxySyncResult {
  series: ProxySeriesResult[];
  created: number;
  updated: number;
  skippedConsensus: number;
  errors: number;
}

/**
 * Fetch every configured series (first-release), build proxy prints, and
 * upsert QmEvent rows tagged surpriseKind="proxy", source="fred-proxy".
 * Idempotent; never overwrites a consensus row. Never throws per-series.
 */
export async function syncFredProxyEvents(
  opts: { observationStart?: string; seriesIds?: string[] } = {}
): Promise<FredProxySyncResult> {
  const observationStart = opts.observationStart ?? "2010-01-01";
  const defs = opts.seriesIds
    ? PROXY_SERIES.filter((d) => opts.seriesIds!.includes(d.seriesId))
    : PROXY_SERIES;
  const result: FredProxySyncResult = { series: [], created: 0, updated: 0, skippedConsensus: 0, errors: 0 };

  for (const def of defs) {
    const sr: ProxySeriesResult = {
      seriesId: def.seriesId, currency: def.currency, event: def.event,
      fetched: 0, prints: 0, created: 0, updated: 0, skippedConsensus: 0, errors: 0,
    };
    try {
      const points = await fetchFredFirstReleaseSeries(def.seriesId, { observationStart });
      sr.fetched = points.length;
      const prints = printsFromFirstRelease(points, def.transform);
      sr.prints = prints.length;
      const eventCode = eventCodeFor(def.currency, def.event);

      // Rolling-mean expectation from PAST prints only — the current print is
      // pushed onto pastValues only after its own forecast is written.
      const pastValues: number[] = [];
      for (const print of prints) {
        if (pastValues.length >= def.window) {
          const forecast = meanAbs(pastValues.slice(-def.window));
          const releaseTsUtc = proxyReleaseInstantUtc(def, print.releaseDate);
          const forecastStr = forecast.toFixed(def.decimals);
          const actualStr = print.value.toFixed(def.decimals);
          try {
            const existing = await db.qmEvent.findUnique({
              where: {
                currency_event_releaseTsUtc: {
                  currency: def.currency,
                  event: def.event,
                  releaseTsUtc,
                },
              },
              select: { id: true, surpriseKind: true },
            });
            if (existing && existing.surpriseKind === "consensus") {
              sr.skippedConsensus++;
            } else if (existing) {
              await db.qmEvent.update({
                where: { id: existing.id },
                data: {
                  eventCode,
                  forecastLast: forecastStr,
                  actual: actualStr,
                  surpriseKind: "proxy",
                  source: "fred-proxy",
                  importance: def.importance,
                  lastSeenAt: new Date(),
                },
              });
              sr.updated++;
            } else {
              await db.qmEvent.create({
                data: {
                  currency: def.currency,
                  event: def.event,
                  eventCode,
                  releaseTsUtc,
                  importance: def.importance,
                  forecastFirst: forecastStr,
                  forecastLast: forecastStr,
                  actual: actualStr,
                  surpriseKind: "proxy",
                  source: "fred-proxy",
                },
              });
              sr.created++;
            }
          } catch (e: unknown) {
            sr.errors++;
            console.warn(
              `  [FRED-PROXY] ${def.seriesId} ${print.releaseDate} write failed: ${e instanceof Error ? e.message : String(e)}`
            );
          }
        }
        pastValues.push(print.value);
      }
    } catch (e: unknown) {
      sr.errors++;
      console.warn(
        `  [FRED-PROXY] ${def.seriesId} failed: ${e instanceof Error ? e.message : String(e)}`
      );
    }
    result.series.push(sr);
    result.created += sr.created;
    result.updated += sr.updated;
    result.skippedConsensus += sr.skippedConsensus;
    result.errors += sr.errors;
  }

  return result;
}
