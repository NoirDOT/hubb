// ─── FRED API integration ───────────────────────────────────────────────────
//
// Faithful port of `fetch_fred()` and `load_fred_data()` from
// macro_engine_v12.py (lines 238-271).
//
// Differences vs Python:
//   - Python caches CSVs to disk (python-engine/data/fred/{sid}.csv).
//   - We cache JSON to Prisma `QmFredCache` with a 24h TTL.
//   - Python falls back to a hardcoded demo key — we treat a missing
//     `FRED_API_KEY` as a soft failure: log a warning, return [] so the
//     engine falls back to KNOWN_RATES / LAST_MOVE values.
//   - Concurrency: Python fetches series sequentially. We use Promise.all
//     with a concurrency cap of 5 (matches the implicit yfinance parallelism
//     in the rest of the engine).

import { db } from "@/lib/db";
import { CURRENCIES, FRED_SERIES } from "./constants";
import type { FredDataMap, FredFactor, FredSeries } from "./types";

const FRED_BASE = "https://api.stlouisfed.org/fred/series/observations";
const OBSERVATION_START = "2018-01-01"; // matches Python `&observation_start=2018-01-01`
const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24h
const FETCH_TIMEOUT_MS = 15000;
const DEFAULT_CONCURRENCY = 5;

export interface FetchFredSeriesOpts {
  observationStart?: string;
  useCache?: boolean;
}

/**
 * Fetch a single FRED series.
 *
 * - Checks Prisma `QmFredCache` first (24h TTL).
 * - Falls back to live fetch on miss/stale cache.
 * - Returns `[]` on any error or if `FRED_API_KEY` env var is missing.
 */
export async function fetchFredSeries(
  seriesId: string,
  opts: FetchFredSeriesOpts = {}
): Promise<FredSeries> {
  const { observationStart = OBSERVATION_START, useCache = true } = opts;
  const apiKey = process.env.FRED_API_KEY;

  if (!apiKey) {
    // Don't throw — return [] so the pipeline continues with partial data.
    // FRED-dependent fields will be null (NOT faked). The KeyMissingBanner
    // + the loadFredData warning already tell the user what's missing.
    return [];
  }

  // ── cache lookup ───────────────────────────────────────────────────────
  if (useCache) {
    try {
      const cached = await db.qmFredCache.findUnique({
        where: { seriesId },
      });
      if (cached) {
        const ageMs = Date.now() - cached.fetchedAt.getTime();
        if (ageMs < CACHE_TTL_MS) {
          try {
            const parsed = JSON.parse(cached.payload);
            if (Array.isArray(parsed)) {
              return parsed as FredSeries;
            }
          } catch {
            // fall through to live fetch
          }
        }
      }
    } catch (e: unknown) {
      console.warn(`  [FRED] cache lookup failed for ${seriesId}: ${(e instanceof Error ? e.message : String(e))}`);
    }
  }

  // ── live fetch ──────────────────────────────────────────────────────────
  const url =
    `${FRED_BASE}?series_id=${encodeURIComponent(seriesId)}` +
    `&observation_start=${encodeURIComponent(observationStart)}` +
    `&api_key=${encodeURIComponent(apiKey)}&file_type=json`;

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
      let detail = `HTTP ${res.status}`;
      try { const errBody = await res.json(); detail = errBody?.error_message || detail; } catch {}
      console.warn(
        `⚠️  [FRED] ${seriesId} failed: ${detail}` +
          (res.status === 403 ? ' — Your FRED_API_KEY may be invalid or expired. Check .env' : '')
      );
      return [];
    }

    const json = await res.json();
    const observations: Array<{ date: string; value: string }> =
      json?.observations || [];

    const series: FredSeries = observations
      .filter((o) => o.value != null && o.value !== ".")
      .map((o) => ({
        date: o.date,
        value: Number(o.value),
      }))
      .filter((o) => Number.isFinite(o.value));

    // ── cache write ────────────────────────────────────────────────────
    try {
      await db.qmFredCache.upsert({
        where: { seriesId },
        create: {
          seriesId,
          payload: JSON.stringify(series),
        },
        update: {
          payload: JSON.stringify(series),
          fetchedAt: new Date(),
        },
      });
    } catch (e: unknown) {
      console.warn(`  [FRED] cache write failed for ${seriesId}: ${(e instanceof Error ? e.message : String(e))}`);
    }

    console.log(`  [FRED] ${seriesId} → ${series.length} observations`);
    return series;
  } catch (e: unknown) {
    if ((e instanceof Error && e.name === "AbortError")) {
      console.warn(`⚠️  [FRED] ${seriesId} timed out after ${FETCH_TIMEOUT_MS}ms`);
    } else {
      console.warn(`⚠️  [FRED] ${seriesId} fetch error: ${(e instanceof Error ? e.message : String(e))}`);
    }
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

// ─── loadFredData: fetch all 8 currencies × available factors in parallel ──
//
// If FRED_API_KEY is missing, returns an empty map with a LOUD warning.
// The pipeline continues with partial data (COT, Yahoo, RSS, calendar, regime
// still work). FRED-dependent fields (policy rates, CPI, GDP, unemployment,
// yields) will be null — NOT fake fallback data. The UI shows null clearly.
// The KeyMissingBanner surfaces the missing key.
export async function loadFredData(): Promise<FredDataMap> {
  const apiKey = process.env.FRED_API_KEY;
  if (!apiKey) {
    console.warn(
      "⚠️  [FRED] FRED_API_KEY is NOT SET in .env — policy rates, CPI, GDP, " +
        "unemployment, yields, and HY OAS will be NULL (not faked). " +
        "Get a free key at https://fredaccount.stlouisfed.org/apikeys"
    );
    return {};
  }

  const data: FredDataMap = {};
  for (const c of CURRENCIES) data[c] = {};

  // Flatten (currency, factor, seriesId) tuples so we can parallelize.
  const tasks: Array<{ ccy: string; factor: FredFactor; seriesId: string }> = [];
  for (const ccy of CURRENCIES) {
    const sm = FRED_SERIES[ccy];
    if (!sm) continue;
    for (const [factor, seriesId] of Object.entries(sm)) {
      tasks.push({
        ccy,
        factor: factor as FredFactor,
        seriesId: seriesId as string,
      });
    }
  }

  // Concurrency-limited parallel fetch.
  let cursor = 0;
  async function worker() {
    while (cursor < tasks.length) {
      const i = cursor++;
      const { ccy, factor, seriesId } = tasks[i];
      const series = await fetchFredSeries(seriesId);
      if (series.length > 0) {
        data[ccy]![factor] = series;
      }
    }
  }
  const workers: Promise<void>[] = [];
  const n = Math.min(DEFAULT_CONCURRENCY, tasks.length);
  for (let i = 0; i < n; i++) workers.push(worker());
  await Promise.all(workers);

  return data;
}
