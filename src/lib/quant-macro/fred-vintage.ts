// ─── FRED/ALFRED vintage data (free, same API key) ───────────────────────────
//
// Standard backtest lookahead on macro data: aligning signals by FRED
// *observation* dates trades on CPI/GDP values weeks before they were
// published, and on values later revised away. ALFRED (FRED's vintage
// archive, free with the existing FRED_API_KEY) records every value with
// the vintage window in which it was current:
//
//   { date: "2020-01-01", realtime_start: "2020-02-12",
//     realtime_end: "2020-03-10", value: "258.1" }
//
// Two point-in-time views are built here:
//   - firstReleaseSeries: one row per observation date, dated by its FIRST
//     release (realtime_start) with the first-release value. Aligned by
//     release date this removes both publication lookahead and revision
//     lookahead — the standard real-time-data construction.
//   - vintageValueAsOf: the value known for the latest observation as of a
//     given date (latest vintage at or before that date).
//
// fetchFredFirstReleaseSeries pulls all vintages for a series in one call
// (realtime_start=observationStart .. today). The payload is larger than a
// plain series (every revision), so callers should use it for the slow
// monthly/quarterly factors (CPI, GDP, unemployment), not daily yields.
// Missing key / fetch failure returns [] — callers fall back to the plain
// series plus the publication-lag shift in backtest-helpers.

import type { FredSeries } from "./types";

export interface VintageObservation {
  /** Reference-period date (YYYY-MM-DD). */
  date: string;
  /** First vintage date this (date, value) was current. */
  realtimeStart: string;
  /** Last vintage date this (date, value) was current. */
  realtimeEnd: string;
  value: number;
}

export function parseVintageObservations(json: unknown): VintageObservation[] {
  const observations = (json as { observations?: unknown[] })?.observations;
  if (!Array.isArray(observations)) return [];
  const out: VintageObservation[] = [];
  for (const o of observations as Array<Record<string, unknown>>) {
    const value = Number(o.value);
    const date = String(o.date ?? "").slice(0, 10);
    const realtimeStart = String(o.realtime_start ?? "").slice(0, 10);
    const realtimeEnd = String(o.realtime_end ?? "").slice(0, 10);
    if (!date || !realtimeStart || o.value === "." || !Number.isFinite(value)) continue;
    out.push({ date, realtimeStart, realtimeEnd, value });
  }
  return out;
}

/**
 * First-release series: for each observation date, take the row with the
 * earliest realtime_start (tie-break earliest realtime_end) and date the
 * point by that release date. Sorted by release date, then obs date.
 */
export function firstReleaseSeries(rows: VintageObservation[]): FredSeries {
  const best = new Map<string, VintageObservation>();
  for (const r of rows) {
    const cur = best.get(r.date);
    if (
      !cur ||
      r.realtimeStart < cur.realtimeStart ||
      (r.realtimeStart === cur.realtimeStart && r.realtimeEnd < cur.realtimeEnd)
    ) {
      best.set(r.date, r);
    }
  }
  return Array.from(best.values())
    .sort((a, b) =>
      a.realtimeStart === b.realtimeStart
        ? a.date < b.date ? -1 : 1
        : a.realtimeStart < b.realtimeStart ? -1 : 1,
    )
    .map((r) => ({ date: r.realtimeStart, value: r.value }));
}

/** Latest observation value known as of `asOfDate` (YYYY-MM-DD), vintage-aware. */
export function vintageValueAsOf(
  rows: VintageObservation[],
  asOfDate: string,
): { date: string; value: number } | null {
  const byDate = new Map<string, VintageObservation[]>();
  for (const r of rows) {
    const arr = byDate.get(r.date) ?? [];
    arr.push(r);
    byDate.set(r.date, arr);
  }
  const obsDatesDesc = Array.from(byDate.keys()).filter((d) => d <= asOfDate).sort().reverse();
  for (const d of obsDatesDesc) {
    const candidates = (byDate.get(d) ?? []).filter((r) => r.realtimeStart <= asOfDate && r.realtimeEnd >= asOfDate);
    const pool = candidates.length > 0 ? candidates : (byDate.get(d) ?? []).filter((r) => r.realtimeStart <= asOfDate);
    if (pool.length === 0) continue;
    pool.sort((a, b) => (a.realtimeStart < b.realtimeStart ? 1 : -1));
    return { date: d, value: pool[0]!.value };
  }
  return null;
}

const FETCH_TIMEOUT_MS = 30000;

/**
 * Fetch raw vintage rows for one FRED series id. Used by the revision log
 * (first release vs latest value for the same reference date). Returns [] on
 * missing key or any network/HTTP error — never throws.
 */
export async function fetchFredVintageRows(
  seriesId: string,
  observationStart = "2015-01-01"
): Promise<VintageObservation[]> {
  const apiKey = process.env.FRED_API_KEY;
  if (!apiKey) return [];
  const today = new Date().toISOString().slice(0, 10);
  const url =
    `https://api.stlouisfed.org/fred/series/observations?series_id=${encodeURIComponent(seriesId)}` +
    `&observation_start=${encodeURIComponent(observationStart)}` +
    `&realtime_start=${encodeURIComponent(observationStart)}&realtime_end=${encodeURIComponent(today)}` +
    `&api_key=${encodeURIComponent(apiKey)}&file_type=json&limit=100000`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": "Mozilla/5.0 (compatible; MacroBiasBot/1.0)",
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      console.warn(`  [FRED-VINTAGE] ${seriesId} HTTP ${res.status}`);
      return [];
    }
    return parseVintageObservations(await res.json());
  } catch (e: unknown) {
    console.warn(`  [FRED-VINTAGE] ${seriesId} vintage rows failed: ${(e instanceof Error ? e.message : String(e))}`);
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Fetch the first-release series for one FRED series id (all vintages since
 * observationStart). Returns [] when FRED_API_KEY is missing or on any
 * network/HTTP error — never throws.
 */
export async function fetchFredFirstReleaseSeries(
  seriesId: string,
  opts: { observationStart?: string } = {},
): Promise<FredSeries> {
  const apiKey = process.env.FRED_API_KEY;
  if (!apiKey) return [];
  const observationStart = opts.observationStart ?? "2015-01-01";
  const today = new Date().toISOString().slice(0, 10);
  const url =
    `https://api.stlouisfed.org/fred/series/observations?series_id=${encodeURIComponent(seriesId)}` +
    `&observation_start=${encodeURIComponent(observationStart)}` +
    `&realtime_start=${encodeURIComponent(observationStart)}&realtime_end=${encodeURIComponent(today)}` +
    `&api_key=${encodeURIComponent(apiKey)}&file_type=json&limit=100000`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": "Mozilla/5.0 (compatible; MacroBiasBot/1.0)",
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      console.warn(`  [FRED-VINTAGE] ${seriesId} HTTP ${res.status} — falling back to plain series`);
      return [];
    }
    const rows = parseVintageObservations(await res.json());
    const series = firstReleaseSeries(rows);
    console.log(`  [FRED-VINTAGE] ${seriesId} → ${series.length} first-release points (${rows.length} vintage rows)`);
    return series;
  } catch (e: unknown) {
    console.warn(`  [FRED-VINTAGE] ${seriesId} fetch failed: ${(e instanceof Error ? e.message : String(e))} — falling back`);
    return [];
  } finally {
    clearTimeout(timeout);
  }
}
