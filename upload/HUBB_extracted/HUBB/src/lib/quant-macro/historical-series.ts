// ─── Historical time-series fetcher for the Quant Macro "Key Macro Indicators"
//    6-month history cards and sparkline widgets.
//
// Fetches daily observations from FRED for 8 headline macro series, trims to
// the last 180 days, computes a % change vs 30 days ago, and caches the full
// bundle in-memory for 15 minutes (per the route's revalidate window).
//
// Unlike `fred.ts` (which is a 24h-TTL Prisma cache used by the macro engine),
// this module uses a lightweight in-memory cache only — historical context is
// a UI concern and 15-minute staleness is acceptable for sparkline rendering.
// We deliberately do NOT touch `QmFredCache` so we never poison the engine's
// longer-TTL cache with shorter windows.

const FRED_BASE = "https://api.stlouisfed.org/fred/series/observations";
const FETCH_TIMEOUT_MS = 15000;
const HISTORY_DAYS = 180; // keep the last 180 days of observations
const CHANGE_LOOKBACK_DAYS = 30; // % change vs 30 days ago
const CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes

export interface HistoricalPoint {
  date: string; // YYYY-MM-DD
  value: number | null;
}

export interface HistoricalSeries {
  series_id: string;
  label: string;
  unit: string;
  history: HistoricalPoint[]; // last 180 days
  latest: number | null;
  change_pct: number | null; // % change vs 30 days ago (null if insufficient data)
}

// ─── Series catalog ───────────────────────────────────────────────────────
// Matches the 8 "headline" macro indicators surfaced in the audit findings
// (AUDIT-QM-BACKEND §3): VIX, HY OAS, Dollar Index, Gold, 10Y, 2Y, Breakeven,
// WTI. The `label` and `unit` strings are what the UI cards display.
interface SeriesMeta {
  label: string;
  unit: string;
}

export const KEY_MACRO_SERIES: Record<string, SeriesMeta> = {
  VIXCLS: { label: "VIX Index", unit: "" },
  BAMLH0A0HYM2: { label: "ICE BofA US High Yield OAS", unit: "%" },
  DTWEXBGS: { label: "Trade Weighted Dollar Index", unit: "" },
  GOLDAMGBD228NLBM: { label: "Gold Fixing Price (London)", unit: "$" },
  DGS10: { label: "10-Year Treasury", unit: "%" },
  DGS2: { label: "2-Year Treasury", unit: "%" },
  T10YIE: { label: "10-Year Breakeven Inflation", unit: "%" },
  DCOILWTICO: { label: "WTI Crude Oil", unit: "$" },
};

// ─── In-memory cache ──────────────────────────────────────────────────────
interface CacheEntry {
  fetchedAt: number;
  series: HistoricalSeries;
}

const memoryCache = new Map<string, CacheEntry>();

function isFresh(entry: CacheEntry | undefined): boolean {
  if (!entry) return false;
  return Date.now() - entry.fetchedAt < CACHE_TTL_MS;
}

function formatDate(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/**
 * Compute the start date for the FRED observation window — 6 months before
 * today (UTC). We fetch ~6 months so that after trimming to the last 180
 * calendar days we always have a comfortable buffer for weekends/holidays
 * where FRED has no observation row.
 */
function observationStart(): string {
  const now = new Date();
  const start = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth() - 6,
      now.getUTCDate()
    )
  );
  return formatDate(start);
}

/**
 * Fetch a single FRED series and shape it into a {@link HistoricalSeries}.
 *
 * - Reads `FRED_API_KEY` from the environment.
 * - Returns an empty-history placeholder (latest = null) on missing key,
 *   HTTP error, or empty payload — never throws.
 * - Cached per-series in-memory for 15 minutes.
 */
export async function fetchHistoricalSeries(
  seriesId: string
): Promise<HistoricalSeries> {
  const meta = KEY_MACRO_SERIES[seriesId] ?? {
    label: seriesId,
    unit: "",
  };

  // ── cache hit ──────────────────────────────────────────────────────────
  const cached = memoryCache.get(seriesId);
  if (isFresh(cached)) {
    return cached!.series;
  }

  const apiKey = process.env.FRED_API_KEY;
  const empty: HistoricalSeries = {
    series_id: seriesId,
    label: meta.label,
    unit: meta.unit,
    history: [],
    latest: null,
    change_pct: null,
  };

  if (!apiKey) {
    console.warn(
      `  [HIST] FRED_API_KEY env var not set — returning empty series for ${seriesId}`
    );
    return empty;
  }

  const url =
    `${FRED_BASE}?series_id=${encodeURIComponent(seriesId)}` +
    `&observation_start=${encodeURIComponent(observationStart())}` +
    `&api_key=${encodeURIComponent(apiKey)}&file_type=json`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  let rawObs: Array<{ date: string; value: string }> = [];
  try {
    const res = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": "Mozilla/5.0 (compatible; MacroBiasBot/1.0)",
      },
      signal: controller.signal,
    });

    if (!res.ok) {
      console.warn(
        `  [HIST] ${seriesId} HTTP ${res.status} — returning empty`
      );
      return empty;
    }

    const json = await res.json();
    rawObs = json?.observations || [];
  } catch (e: unknown) {
    if ((e instanceof Error && e.name === "AbortError")) {
      console.warn(
        `  [HIST] ${seriesId} timed out after ${FETCH_TIMEOUT_MS}ms`
      );
    } else {
      console.warn(`  [HIST] ${seriesId} fetch error: ${(e instanceof Error ? e.message : String(e))}`);
    }
    return empty;
  } finally {
    clearTimeout(timeout);
  }

  // ── shape observations: keep (date, value|null) pairs ───────────────────
  // FRED uses "." for missing values — we map those to null so the sparkline
  // can break the line cleanly instead of treating them as zeros.
  const allPoints: HistoricalPoint[] = rawObs.map((o) => {
    const v =
      o.value == null || o.value === "." ? null : Number(o.value);
    return {
      date: o.date,
      value: v != null && Number.isFinite(v) ? v : null,
    };
  });

  // ── trim to the last HISTORY_DAYS calendar days ────────────────────────
  // Use the latest observation date as the anchor (more robust than "today"
  // because FRED series can lag by a day or two).
  if (allPoints.length === 0) {
    memoryCache.set(seriesId, { fetchedAt: Date.now(), series: empty });
    return empty;
  }

  const lastDateStr = allPoints[allPoints.length - 1]!.date;
  const lastTs = Date.parse(lastDateStr);
  const cutoffTs = lastTs - HISTORY_DAYS * 24 * 60 * 60 * 1000;

  const history = allPoints.filter(
    (p) => Date.parse(p.date) >= cutoffTs
  );

  // ── latest value (last non-null in the trimmed window) ─────────────────
  let latest: number | null = null;
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i]!.value != null) {
      latest = history[i]!.value;
      break;
    }
  }

  // ── % change vs CHANGE_LOOKBACK_DAYS days ago ───────────────────────────
  // Find the most recent non-null value at or before the lookback cutoff.
  let changePct: number | null = null;
  if (latest != null) {
    const lookbackTs = lastTs - CHANGE_LOOKBACK_DAYS * 24 * 60 * 60 * 1000;
    let baseline: number | null = null;
    for (const p of allPoints) {
      const ts = Date.parse(p.date);
      if (ts > lookbackTs) break;
      if (p.value != null) baseline = p.value;
    }
    if (baseline != null && baseline !== 0) {
      changePct = ((latest - baseline) / Math.abs(baseline)) * 100;
    }
  }

  const series: HistoricalSeries = {
    series_id: seriesId,
    label: meta.label,
    unit: meta.unit,
    history,
    latest,
    change_pct: changePct,
  };

  memoryCache.set(seriesId, { fetchedAt: Date.now(), series });
  console.log(
    `  [HIST] ${seriesId} → ${history.length} pts (latest=${latest}, chg=${changePct?.toFixed(2)}%)`
  );
  return series;
}

/**
 * Fetch all 8 key macro indicator series in parallel. Order matches the
 * `KEY_MACRO_SERIES` insertion order (which is the order the UI renders).
 */
export async function fetchKeyMacroHistory(): Promise<HistoricalSeries[]> {
  const ids = Object.keys(KEY_MACRO_SERIES);
  const results = await Promise.all(
    ids.map((id) => fetchHistoricalSeries(id))
  );
  return results;
}

// ─── Test helper: clear the in-memory cache (used by dev tooling) ─────────
export function __clearHistoricalCache(): void {
  memoryCache.clear();
}
