// ─── US Treasury Yield Curve ───────────────────────────────────────────────
//
// Fetches the 11 standard Treasury maturities (1M → 30Y) directly from FRED,
// builds the latest snapshot + 90-day spread history, and caches the result
// in a module-level variable for 15 minutes.
//
// Mirrors the caching idiom used by `fred.ts` but is **fully in-memory** — it
// does NOT touch the `QmFredCache` Prisma table because (a) the curve only
// needs ~6 months of history per series (vs. multi-year for the macro engine)
// and (b) 15-minute TTL is short enough that the in-process cache is enough.
//
// FRED API docs: https://fred.stlouisfed.org/docs/api/fred/series_observations.html
// All 11 series are free Daily Treasury Constant Maturity (DGS*) rates.

const FRED_BASE = "https://api.stlouisfed.org/fred/series/observations";
const FETCH_TIMEOUT_MS = 15000;
const CACHE_TTL_MS = 15 * 60 * 1000; // 15 min
const HISTORY_DAYS = 90; // last 90 days of spreads returned in `history`
const OBSERVATION_WINDOW_MONTHS = 6; // fetch 6 months of observations

export interface YieldCurvePoint {
  maturity: string; // "1M" | "3M" | "6M" | "1Y" | "2Y" | "3Y" | "5Y" | "7Y" | "10Y" | "20Y" | "30Y"
  yield: number | null; // latest yield (%)
  prev_yield: number | null; // previous trading day's yield (%)
  change: number | null; // yield - prev_yield (percentage-point delta, NOT bps)
}

export interface YieldCurveHistoryPoint {
  date: string; // ISO date (YYYY-MM-DD)
  spread_2y10y: number | null;
  spread_3m10y: number | null;
}

export interface YieldCurveSnapshot {
  date: string; // ISO date of latest data
  curve: YieldCurvePoint[];
  spread_2y10y: number | null; // 10Y − 2Y (percentage points)
  spread_3m10y: number | null; // 10Y − 3M (percentage points)
  spread_2y30y: number | null; // 30Y − 2Y (percentage points)
  is_inverted: boolean; // 2Y > 10Y
  history: YieldCurveHistoryPoint[]; // last 90 days of spreads (oldest → newest)
}

// ─── Maturity → FRED series mapping (ordered by tenor) ─────────────────────
interface SeriesDef {
  sid: string;
  maturity: string;
}

const SERIES: SeriesDef[] = [
  { sid: "DGS1MO", maturity: "1M" },
  { sid: "DGS3MO", maturity: "3M" },
  { sid: "DGS6MO", maturity: "6M" },
  { sid: "DGS1", maturity: "1Y" },
  { sid: "DGS2", maturity: "2Y" },
  { sid: "DGS3", maturity: "3Y" },
  { sid: "DGS5", maturity: "5Y" },
  { sid: "DGS7", maturity: "7Y" },
  { sid: "DGS10", maturity: "10Y" },
  { sid: "DGS20", maturity: "20Y" },
  { sid: "DGS30", maturity: "30Y" },
];

// ─── Module-level in-memory cache ─────────────────────────────────────────
interface CacheEntry {
  snapshot: YieldCurveSnapshot;
  fetchedAt: number; // epoch ms
}

let cache: CacheEntry | null = null;
let inflight: Promise<YieldCurveSnapshot> | null = null;

// ─── Helpers ──────────────────────────────────────────────────────────────

/**
 * Return an ISO date (YYYY-MM-DD) for `monthsAgo` months before today.
 * Used as the FRED `observation_start` parameter.
 */
function observationStart(monthsAgo: number): string {
  const d = new Date();
  d.setMonth(d.getMonth() - monthsAgo);
  return d.toISOString().slice(0, 10);
}

interface FredObservation {
  date: string;
  value: string; // "." if missing
}

interface FredResponse {
  observations?: FredObservation[];
}

/**
 * Fetch one FRED series' daily observations and return parsed numeric points
 * (oldest → newest), filtering out FRED's "." missing-value sentinel.
 */
async function fetchSeries(
  seriesId: string,
  apiKey: string,
  startDate: string
): Promise<Array<{ date: string; value: number }>> {
  const url =
    `${FRED_BASE}?series_id=${encodeURIComponent(seriesId)}` +
    `&observation_start=${encodeURIComponent(startDate)}` +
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
      console.warn(
        `  [YIELD] ${seriesId} HTTP ${res.status} — returning empty`
      );
      return [];
    }

    const json = (await res.json()) as FredResponse;
    const observations = json?.observations || [];

    const points = observations
      .filter((o) => o?.value != null && o.value !== ".")
      .map((o) => ({ date: o.date, value: Number(o.value) }))
      .filter((o) => Number.isFinite(o.value));

    return points;
  } catch (e: unknown) {
    if ((e instanceof Error && e.name === "AbortError")) {
      console.warn(`  [YIELD] ${seriesId} timed out after ${FETCH_TIMEOUT_MS}ms`);
    } else {
      console.warn(`  [YIELD] ${seriesId} fetch error: ${(e instanceof Error ? e.message : String(e))}`);
    }
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Align two series by date and return an array of
 * `{ date, a, b }` for every date both series have in common.
 */
function alignByDate(
  a: Array<{ date: string; value: number }>,
  b: Array<{ date: string; value: number }>
): Array<{ date: string; a: number; b: number }> {
  const map = new Map<string, number>();
  for (const p of a) map.set(p.date, p.value);
  const out: Array<{ date: string; a: number; b: number }> = [];
  for (const p of b) {
    const av = map.get(p.date);
    if (av !== undefined) out.push({ date: p.date, a: av, b: p.value });
  }
  return out;
}

/**
 * Fetch the full US Treasury yield curve snapshot.
 *
 * @throws if `FRED_API_KEY` is missing — callers should catch and surface
 *   a clear error to the user.
 */
export async function fetchYieldCurve(): Promise<YieldCurveSnapshot> {
  // ── cache hit ─────────────────────────────────────────────────────────
  if (cache && Date.now() - cache.fetchedAt < CACHE_TTL_MS) {
    return cache.snapshot;
  }

  // ── de-dup concurrent calls ──────────────────────────────────────────
  if (inflight) return inflight;

  inflight = (async () => {
    const apiKey = process.env.FRED_API_KEY;
    if (!apiKey) {
      throw new Error(
        "FRED_API_KEY environment variable is not set. Yield curve data cannot be fetched."
      );
    }

    const startDate = observationStart(OBSERVATION_WINDOW_MONTHS);

    // ── fetch all 11 series in parallel ───────────────────────────────
    const fetched = await Promise.all(
      SERIES.map(async (s) => {
        const points = await fetchSeries(s.sid, apiKey, startDate);
        return { ...s, points };
      })
    );

    // ── build per-maturity snapshot points ────────────────────────────
    const curve: YieldCurvePoint[] = fetched.map((f) => {
      const n = f.points.length;
      const latest = n > 0 ? f.points[n - 1] : null;
      const prev = n > 1 ? f.points[n - 2] : null;
      const y = latest ? latest.value : null;
      const py = prev ? prev.value : null;
      const change =
        y != null && py != null ? Number((y - py).toFixed(4)) : null;
      return {
        maturity: f.maturity,
        yield: y,
        prev_yield: py,
        change,
      };
    });

    // ── latest common date across all series ──────────────────────────
    // (Treasury yields all publish on the same business days, so the last
    // point of any non-empty series is the snapshot date.)
    const date =
      fetched.find((f) => f.points.length > 0)?.points.slice(-1)[0]?.date ||
      new Date().toISOString().slice(0, 10);

    // ── helper lookups for spreads ────────────────────────────────────
    const findPoints = (mat: string) =>
      fetched.find((f) => f.maturity === mat)?.points || [];

    const y2 = findPoints("2Y");
    const y10 = findPoints("10Y");
    const y3m = findPoints("3M");
    const y30 = findPoints("30Y");

    const align2y10y = alignByDate(y10, y2); // { date, a: 10Y, b: 2Y }
    const align3m10y = alignByDate(y10, y3m); // { date, a: 10Y, b: 3M }
    const align2y30y = alignByDate(y30, y2); // { date, a: 30Y, b: 2Y }

    // Latest spreads
    const last2y10y = align2y10y[align2y10y.length - 1];
    const last3m10y = align3m10y[align3m10y.length - 1];
    const last2y30y = align2y30y[align2y30y.length - 1];

    const spread2y10y =
      last2y10y != null
        ? Number((last2y10y.a - last2y10y.b).toFixed(4))
        : null;
    const spread3m10y =
      last3m10y != null
        ? Number((last3m10y.a - last3m10y.b).toFixed(4))
        : null;
    const spread2y30y =
      last2y30y != null
        ? Number((last2y30y.a - last2y30y.b).toFixed(4))
        : null;

    // 2Y > 10Y ⇒ inverted
    const y2Latest = curve.find((c) => c.maturity === "2Y")?.yield;
    const y10Latest = curve.find((c) => c.maturity === "10Y")?.yield;
    const isInverted =
      y2Latest != null && y10Latest != null ? y2Latest > y10Latest : false;

    // ── 90-day spread history (oldest → newest) ──────────────────────
    // Align by date between the 2Y/10Y pair and the 3M/10Y pair, then
    // take the last HISTORY_DAYS rows from each.
    const hist2y10y = align2y10y.slice(-HISTORY_DAYS);
    const hist3m10y = align3m10y.slice(-HISTORY_DAYS);

    // Merge by date — both arrays are sorted ascending and share ~all dates.
    const histMap = new Map<
      string,
      { spread_2y10y: number | null; spread_3m10y: number | null }
    >();
    for (const p of hist2y10y) {
      histMap.set(p.date, {
        spread_2y10y: Number((p.a - p.b).toFixed(4)),
        spread_3m10y: null,
      });
    }
    for (const p of hist3m10y) {
      const existing = histMap.get(p.date);
      if (existing) {
        existing.spread_3m10y = Number((p.a - p.b).toFixed(4));
      } else {
        histMap.set(p.date, {
          spread_2y10y: null,
          spread_3m10y: Number((p.a - p.b).toFixed(4)),
        });
      }
    }

    const history: YieldCurveHistoryPoint[] = Array.from(histMap.entries())
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([date, v]) => ({ date, ...v }));

    const snapshot: YieldCurveSnapshot = {
      date,
      curve,
      spread_2y10y: spread2y10y,
      spread_3m10y: spread3m10y,
      spread_2y30y: spread2y30y,
      is_inverted: isInverted,
      history,
    };

    cache = { snapshot, fetchedAt: Date.now() };
    return snapshot;
  })();

  try {
    return await inflight;
  } finally {
    inflight = null;
  }
}

/**
 * Clear the in-memory cache. Mostly useful for tests / manual refresh.
 */
export function clearYieldCurveCache(): void {
  cache = null;
}


// MACROSYNERGY: Macro-Driven Curve Signal (curve-trades-with-macroeconomic-signals)
export interface YieldCurveSignal { steepness: number; steepnessZScore: number; macroAlignment: number; signal: number; confidence: number; label: "STEEPENER" | "FLATTENER" | "NEUTRAL"; rationale: string; }
export function computeYieldCurveSignal(params: { yield10y?: number | null; yield2y?: number | null; gdpGrowth?: number | null; inflationCPI?: number | null; }): YieldCurveSignal {
  const steepness = (params.yield10y ?? 0) - (params.yield2y ?? 0);
  const zScore = Math.max(-1, Math.min(1, steepness / 2.0));
  let macroAlignment = 0;
  if (params.gdpGrowth != null && params.inflationCPI != null) { if (params.gdpGrowth > 2.0 && params.inflationCPI > 2.0) macroAlignment = 1; else if (params.gdpGrowth < 2.0 && params.inflationCPI < 2.0) macroAlignment = -1; }
  const signal = macroAlignment * Math.sign(zScore); const confidence = Math.min(1, Math.abs(zScore) * 0.5 + Math.abs(macroAlignment) * 0.5);
  const label = signal > 0 ? "STEEPENER" : signal < 0 ? "FLATTENER" : "NEUTRAL";
  const rationale = `${label}: steepness=${steepness.toFixed(2)}, z=${zScore.toFixed(2)}, growth=${params.gdpGrowth ?? "?"}%, cpi=${params.inflationCPI ?? "?"}%`;
  return { steepness, steepnessZScore: zScore, macroAlignment, signal, confidence, label, rationale };
}
