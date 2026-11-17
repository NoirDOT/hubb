// ─────────────────────────────────────────────────────────────────────────────
// market-data-router.ts — Unified market-data router for the Quant Mind
// idea→backtest bridge.
//
// Problem: the idea-backtest route needs OHLCV bars across many symbols and
// timeframes, but no single data source covers everything:
//   • yfinance   — PRIMARY source for ALL timeframes. Free, no API key, good
//                  coverage for daily+ and intraday equities. Intraday forex
//                  session fidelity is weaker than MT5, but yfinance is always
//                  available and avoids the overhead of maintaining a Windows
//                  MT5 terminal connection.
//   • Alpaca     — excellent for US equities (intraday + daily), but
//                  requires API keys and doesn't cover forex/CFD/crypto.
//   • MT5        — best fidelity for intraday forex/CFD/index/crypto (1m..4h),
//                  but only works on Windows with a running terminal.
//                  Used as LAST fallback since it's rarely available.
//
// Routing policy (v5 — strict timeframe separation):
//   Intraday (1m–4h):  MT5 ONLY — no fallback to yfinance/Alpaca
//   Daily+ (1d, 1w):   yfinance ONLY (python → ts) — no MT5/Alpaca
//   Alpaca:            ONLY when user explicitly selects it (US stocks)
//   MT5 for daily+ and yfinance for intraday are NEVER attempted.
//
// This router picks the right source, falls back gracefully through a chain,
// and NEVER throws — if everything fails it returns source="unavailable" with
// bars=[] so the caller (engine) can generate synthetic bars as the last resort.
//
// Gateway rule (CRITICAL): all cross-service HTTP calls to the Python engine
// MUST use relative URLs with ?XTransformPort=<port>. Never http://localhost.
// ─────────────────────────────────────────────────────────────────────────────

// Minimal OHLCV bar type (was previously imported from @/lib/backtest/types,
// which was removed when the QuantForge workspace was trimmed).
interface OHLCVBar {
  timestamp?: number;
  date?: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

// ── SSRF guard for env-var-derived service URLs ─────────────────────────────
//
// BATCH-QFORGE fix: validate MT5_BRIDGE_URL before fetch.
// The MT5 bridge is EXPECTED on localhost (same-host deployment), so we
// allow localhost/private IPs. We just reject non-http(s) schemes and
// malformed URLs — a compromised env var pointing at file:// or gopher://
// would be blocked.
function validateServiceUrl(
  rawUrl: string,
  serviceName: string
): { ok: true; url: URL } | { ok: false; reason: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: `Malformed ${serviceName} URL: ${rawUrl}` };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      ok: false,
      reason: `Blocked ${serviceName} scheme ${parsed.protocol} (only http/https allowed)`,
    };
  }
  // Note: we deliberately allow localhost / private IPs here because the
  // MT5 bridge + backtest-svc are expected to run on the same host. If
  // you're deploying to a multi-tenant environment, tighten this.
  return { ok: true, url: parsed };
}

// ── Public types ────────────────────────────────────────────────────────────

export type MarketDataSource = "mt5" | "alpaca" | "yfinance" | "synthetic" | "unavailable";

export interface FetchMarketBarsParams {
  symbol: string;
  timeframe: string;
  startDate: string; // YYYY-MM-DD or ISO
  endDate: string; // YYYY-MM-DD or ISO
  /** Override the default routing order. "auto" (default) routes by timeframe. */
  preferSource?: "mt5" | "alpaca" | "yfinance" | "auto";
}

export interface FetchMarketBarsResult {
  bars: OHLCVBar[];
  source: MarketDataSource;
  attemptedSources: string[];
  error?: string;
}

export interface DataSourceAvailability {
  mt5: boolean;
  alpaca: boolean;
  yfinance: boolean;
}

// ── Timeframe classification ────────────────────────────────────────────────

/** Intraday timeframes. */
export function intradayTimeframes(): string[] {
  return ["1m", "5m", "15m", "30m", "1h", "4h"];
}

/** True iff the timeframe is intraday (1m, 5m, 15m, 30m, 1h, 4h). */
export function isIntraday(timeframe: string): boolean {
  return intradayTimeframes().includes((timeframe || "").toLowerCase());
}

// ── Constants ───────────────────────────────────────────────────────────────

const INTRADAY_SET = new Set(intradayTimeframes());

/** Per-attempt timeout (15s per spec). */
const ATTEMPT_TIMEOUT_MS = 15_000;

/** Health-probe timeout (short — we don't want to block the router). */
const HEALTH_PROBE_TIMEOUT_MS = 3_000;

// ── Yahoo/yfinance intraday lookback limits ─────────────────────────────────
//
// Yahoo's chart API enforces hard lookback caps per interval — request more
// history than this at a given granularity and it returns 0 rows (surfaced
// upstream as a 400/422 with "No data returned"). This bit us: a 1-year
// window requested at "15m" silently violated the 60-day cap on every call.
//
// Caps (from Yahoo's public chart API behavior, conservative side):
//   1m            → 7 days
//   2m/5m/15m/30m → 60 days
//   60m/90m/1h    → 730 days (~2 years)
//   1d and above  → effectively unlimited
const YFINANCE_MAX_LOOKBACK_DAYS: Record<string, number> = {
  "1m": 7,
  "5m": 60,
  "15m": 60,
  "30m": 60,
  "1h": 730,
  "4h": 730,
};

/**
 * Clamp [startDate, endDate] to the max lookback Yahoo allows for `timeframe`.
 * Only tightens the window (moves startDate later) — never widens it, never
 * touches daily+ timeframes. Returns the (possibly) adjusted range plus a
 * flag/note so callers can tell the user their window was cut down.
 */
function clampRangeForYahooLimits(
  timeframe: string,
  startDate: string,
  endDate: string
): { start: string; end: string; clamped: boolean; maxDays?: number } {
  const tf = (timeframe || "").toLowerCase();
  const maxDays = YFINANCE_MAX_LOOKBACK_DAYS[tf];
  if (!maxDays) return { start: startDate, end: endDate, clamped: false };

  const start = new Date(startDate);
  const end = endDate ? new Date(endDate) : new Date();
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return { start: startDate, end: endDate, clamped: false };
  }

  const spanDays = (end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24);
  if (spanDays <= maxDays) {
    return { start: startDate, end: endDate, clamped: false };
  }

  const clampedStart = new Date(end.getTime() - maxDays * 24 * 60 * 60 * 1000);
  return {
    start: clampedStart.toISOString().slice(0, 10),
    end: end.toISOString().slice(0, 10),
    clamped: true,
    maxDays,
  };
}

/** Python engine default port (matches mini-services/quantforge-engine). */
const PYTHON_ENGINE_DEFAULT_PORT = "8001";

/** MT5 bridge mini-service port (matches mini-services/mt5-bridge). */
const MT5_BRIDGE_PORT = "8002";

/** Cache the health-probe result so we don't hammer /api/python/health. */
let cachedHealth: { ok: boolean; at: number } | null = null;
const HEALTH_CACHE_MS = 30_000;

// ── LRU bar-level cache ─────────────────────────────────────────────────────
//
// Round 2: Every backtest was re-fetching identical bars from MT5/yfinance/
// Alpaca. A scheduler `sunday_backtest` run over 100 ideas × 10 symbols would
// hit Yahoo 1000 times for the same data and 429 immediately. This cache
// dedupes within a 5-minute window — long enough to survive a backtest session,
// short enough to pick up new bars on the next run.
//
// Key: `${symbol}|${tf}|${startDate}|${endDate}|${preferSource||"auto"}`
// Value: { bars, source, attemptedSources, expiresAt }
// Eviction: LRU by last-access time, hard cap at 256 entries (~50MB worst case).

interface CacheEntry {
  bars: OHLCVBar[];
  source: MarketDataSource;
  attemptedSources: string[];
  error?: string;
  expiresAt: number;
  /** Updated on every read for LRU ordering. */
  lastAccessedAt: number;
}

const BAR_CACHE = new Map<string, CacheEntry>();
const BAR_CACHE_MAX_ENTRIES = 256;
const BAR_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

/** Build the cache key — must be deterministic across identical fetches. */
function barCacheKey(params: FetchMarketBarsParams): string {
  const p = params || ({} as FetchMarketBarsParams);
  return [
    (p.symbol || "").toUpperCase(),
    (p.timeframe || "").toLowerCase(),
    p.startDate || "",
    p.endDate || "",
    p.preferSource || "auto",
  ].join("|");
}

/** Read a cache entry. Returns null if missing or expired. Touches LRU. */
function readBarCache(key: string): CacheEntry | null {
  const entry = BAR_CACHE.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    BAR_CACHE.delete(key);
    return null;
  }
  entry.lastAccessedAt = Date.now();
  return entry;
}

/** Write a cache entry. Evicts the LRU entry if we're at capacity. */
function writeBarCache(
  key: string,
  value: Omit<CacheEntry, "lastAccessedAt" | "expiresAt">,
  ttlMs: number = BAR_CACHE_TTL_MS
): void {
  // Evict expired entries opportunistically (cheap scan).
  if (BAR_CACHE.size >= BAR_CACHE_MAX_ENTRIES) {
    const now = Date.now();
    // First pass: drop expired.
    for (const [k, v] of BAR_CACHE) {
      if (now > v.expiresAt) BAR_CACHE.delete(k);
    }
    // Still over capacity? Evict the least-recently-accessed.
    if (BAR_CACHE.size >= BAR_CACHE_MAX_ENTRIES) {
      let lruKey: string | null = null;
      let lruTime = Infinity;
      for (const [k, v] of BAR_CACHE) {
        if (v.lastAccessedAt < lruTime) {
          lruTime = v.lastAccessedAt;
          lruKey = k;
        }
      }
      if (lruKey) BAR_CACHE.delete(lruKey);
    }
  }
  BAR_CACHE.set(key, {
    ...value,
    expiresAt: Date.now() + ttlMs,
    lastAccessedAt: Date.now(),
  });
}

/** Test helper — clears the cache. Exported for scheduler runs that want a
 *  hard refresh before a backtest session. */
export function clearBarCache(): void {
  BAR_CACHE.clear();
}

/** Returns current cache stats (size + estimated bytes) for observability. */
export function getBarCacheStats(): { entries: number; maxEntries: number; ttlMs: number } {
  return { entries: BAR_CACHE.size, maxEntries: BAR_CACHE_MAX_ENTRIES, ttlMs: BAR_CACHE_TTL_MS };
}

// ── Env helpers ─────────────────────────────────────────────────────────────

/**
 * Base URL for the Python engine. Defaults to a relative path with the
 * XTransformPort query param so the Caddy gateway can route to port 8001.
 * If PYTHON_ENGINE_URL is set, the caller is responsible for it being
 * reachable (used for local dev outside the sandbox).
 */
function pythonEngineBase(): string {
  const override = process.env.PYTHON_ENGINE_URL;
  if (override && override.trim().length > 0) {
    return override.replace(/\/$/, ""); // strip trailing slash
  }
  // Relative path + gateway query param. Caddy forwards to localhost:8001.
  return "";
}

/**
 * Build a Python-engine URL. If PYTHON_ENGINE_URL is set, append the path
 * to it directly. Otherwise, use a relative path with ?XTransformPort=8001.
 *
 * Examples (path = "/api/python/datasource/mt5/bars"):
 *   - no override: "/api/python/datasource/mt5/bars?XTransformPort=8001"
 *   - override "http://localhost:8001": "http://localhost:8001/api/python/datasource/mt5/bars"
 */
function pythonEngineUrl(path: string): string {
  const base = pythonEngineBase();
  if (base) {
    return `${base}${path}`;
  }
  const sep = path.includes("?") ? "&" : "?";
  return `${path}${sep}XTransformPort=${PYTHON_ENGINE_DEFAULT_PORT}`;
}

/** True iff Alpaca credentials are present in env. */
function alpacaEnvSet(): boolean {
  const key = process.env.ALPACA_API_KEY;
  const secret = process.env.ALPACA_SECRET || process.env.ALPACA_API_SECRET;
  return Boolean(key && secret && key.trim() && secret.trim());
}

// ── Symbol normalization ────────────────────────────────────────────────────
//
// Different sources want different symbol formats:
//   • MT5 broker   — EURUSD, BTCUSD, XAUUSD, US500, AAPL (no separators)
//   • yfinance     — EURUSD=X, BTC-USD, GC=F, ^GSPC, AAPL
//   • Alpaca       — US equities only: AAPL, SPY, MSFT (passthrough)
//
// Examples from the spec:
//   EURUSD → MT5 "EURUSD" / yfinance "EURUSD=X"
//   BTCUSD → MT5 "BTCUSD" / yfinance "BTC-USD"
//   SPY    → MT5 "SPY"    / yfinance "SPY" (both passthrough)

/** Normalize a user symbol for MT5 (strip yfinance suffixes, no separators). */
export function normalizeSymbolForMT5(symbol: string): string {
  let s = (symbol || "").toUpperCase().trim();

  // Strip yfinance forex suffix: EURUSD=X → EURUSD
  if (s.endsWith("=X")) s = s.slice(0, -2);

  // Strip crypto dash: BTC-USD → BTCUSD (only when the dash separates the
  // base from the quote, not inside an index ticker like BTC-USD).
  if (s.includes("-") && s.endsWith("USD")) {
    const base = s.split("-")[0];
    if (base && !base.includes("USD")) s = s.replace(/-/g, "");
  }

  // Strip leading caret (yfinance index notation): ^GSPC → GSPC
  if (s.startsWith("^")) s = s.slice(1);

  return s;
}

/** Normalize a user symbol for yfinance (add =X for forex, -USD for crypto). */
export function normalizeSymbolForYfinance(symbol: string): string {
  const s = (symbol || "").toUpperCase().trim();

  // Known crypto → BTC-USD / ETH-USD
  const CRYPTO_MAP: Record<string, string> = {
    BTCUSD: "BTC-USD",
    BTC: "BTC-USD",
    ETHUSD: "ETH-USD",
    ETH: "ETH-USD",
    SOLUSD: "SOL-USD",
    SOL: "SOL-USD",
    XRPUSD: "XRP-USD",
    XRP: "XRP-USD",
    LTCUSD: "LTC-USD",
    LTC: "LTC-USD",
  };
  if (CRYPTO_MAP[s]) return CRYPTO_MAP[s];
  // Already in yfinance crypto form
  if (/^(BTC|ETH|SOL|XRP|LTC)-USD$/.test(s)) return s;

  // Known commodity futures → yfinance form
  const COMMODITY_MAP: Record<string, string> = {
    XAUUSD: "GC=F",
    GOLD: "GC=F",
    XAGUSD: "SI=F",
    SILVER: "SI=F",
    WTI: "CL=F",
    USOIL: "CL=F",
    BRENT: "BZ=F",
    UKOIL: "BZ=F",
    NGAS: "NG=F",
    NATGAS: "NG=F",
  };
  if (COMMODITY_MAP[s]) return COMMODITY_MAP[s];

  // Known indices → yfinance ^ form
  const INDEX_MAP: Record<string, string> = {
    US30: "^DJI",
    US500: "^GSPC",
    SPX500: "^GSPC",
    SPX: "^GSPC",
    NAS100: "^IXIC",
    US100: "^IXIC",
    NDX: "^IXIC",
    GER40: "^GDAXI",
    DAX: "^GDAXI",
    UK100: "^FTSE",
    FTSE: "^FTSE",
    JAP225: "^N225",
    NIKKEI: "^N225",
    HKG50: "^HSI",
    HSI: "^HSI",
    AUS200: "^AXJO",
    ASX: "^AXJO",
  };
  if (INDEX_MAP[s]) return INDEX_MAP[s];

  // 6-letter uppercase → forex pair (EURUSD, GBPUSD, USDJPY, …)
  if (/^[A-Z]{6}$/.test(s) && !s.endsWith("USD=X")) {
    return `${s}=X`;
  }
  // Already yfinance forex form
  if (s.endsWith("=X")) return s;

  // Already yfinance index form
  if (s.startsWith("^")) return s;

  // Stocks / ETFs — passthrough (AAPL, SPY, MSFT)
  return s;
}

/** Alpaca symbols are US equity tickers — passthrough, uppercased. */
function normalizeSymbolForAlpaca(symbol: string): string {
  return (symbol || "").toUpperCase().trim();
}

// ── Bar-shape normalizers ───────────────────────────────────────────────────
//
// Each source returns bars in its own shape. Coerce them all into OHLCVBar
// { date: string, open, high, low, close, volume }.

interface PythonBar {
  timestamp?: string;
  date?: string;
  open?: number | string;
  high?: number | string;
  low?: number | string;
  close?: number | string;
  volume?: number | string;
}

function fromPythonBars(raw: unknown): OHLCVBar[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((b: PythonBar) => {
      const date = b.timestamp || b.date || "";
      return {
        date: typeof date === "string" ? date.split("T")[0] : String(date).split("T")[0],
        open: Number(b.open ?? 0),
        high: Number(b.high ?? 0),
        low: Number(b.low ?? 0),
        close: Number(b.close ?? 0),
        volume: Number(b.volume ?? 0),
      };
    })
    .filter((b) => Number.isFinite(b.open) && Number.isFinite(b.close) && b.date);
}

interface AlpacaBar {
  t?: string; // ISO timestamp
  o?: number | string;
  h?: number | string;
  l?: number | string;
  c?: number | string;
  v?: number | string;
}

function fromAlpacaBars(raw: unknown): OHLCVBar[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((b: AlpacaBar) => {
      const t = b.t || "";
      return {
        date: typeof t === "string" ? t.split("T")[0] : String(t).split("T")[0],
        open: Number(b.o ?? 0),
        high: Number(b.h ?? 0),
        low: Number(b.l ?? 0),
        close: Number(b.c ?? 0),
        volume: Number(b.v ?? 0),
      };
    })
    .filter((b) => Number.isFinite(b.open) && Number.isFinite(b.close) && b.date);
}

// ── AbortController timeout helper ──────────────────────────────────────────

/** Resolve after `ms` — used with Promise.race to enforce a timeout. */
function fetchWithTimeout(url: string, init: RequestInit, ms: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return fetch(url, { ...init, signal: controller.signal }).finally(() =>
    clearTimeout(timer)
  );
}

// ── Source fetchers ─────────────────────────────────────────────────────────
//
// Each fetcher returns { bars, ok, error }.
//   - ok=true  → got at least one bar (caller uses bars)
//   - ok=false → source failed or returned 0 bars (caller falls through)
//
// Never throws — all errors are captured and returned as ok=false.

interface FetchAttempt {
  bars: OHLCVBar[];
  ok: boolean;
  error?: string;
}

/** 1. MT5 via dedicated bridge mini-service (port 8002).
 *
 *  Routing policy (per user request):
 *    - Intraday (1m–4h) → MT5 ONLY (no yfinance fallback)
 *    - Daily/Weekly (1d, 1w) → yfinance ONLY (no MT5)
 *
 *  The bridge connects to the user's MetaTrader 5 terminal via a Python
 *  script (mt5_bridge.py) running on the user's Windows machine.
 */
async function fetchFromMT5(
  symbol: string,
  timeframe: string,
  startDate: string,
  endDate: string
): Promise<FetchAttempt> {
  // Fail fast with a clear message if the bridge isn't reachable at all,
  // rather than burning the full 15s ATTEMPT_TIMEOUT_MS on a POST that will
  // throw an opaque "fetch failed" (raw TCP connection-refused from Node).
  // This is the common case in this Docker sandbox: there is no mt5-bridge
  // service in the compose stack and no Windows MT5 terminal to connect to.
  const bridgeUp = await mt5BridgeUp();
  if (!bridgeUp) {
    return {
      bars: [],
      ok: false,
      error:
        "MT5 bridge unreachable " +
        "(mt5-bridge mini-service is not running or MT5_BRIDGE_URL is unset/unreachable). " +
        "Make sure the MT5 bridge is running on the host (bun --hot index.ts in mini-services/mt5-bridge) " +
        "and MT5_BRIDGE_URL is set in .env.",
    };
  }

  const mt5Symbol = normalizeSymbolForMT5(symbol);
  // Use the dedicated MT5 bridge mini-service (port 8002) via Caddy gateway
  const baseUrl = process.env.MT5_BRIDGE_URL;
  let url: string;
  if (baseUrl && baseUrl.trim().length > 0) {
    // BATCH-QFORGE fix: validate the env-var-derived URL before fetch.
    const checked = validateServiceUrl(baseUrl, "MT5_BRIDGE_URL");
    if (!checked.ok) {
      console.warn(`[market-data-router] ${checked.reason} — skipping MT5 fetch`);
      return { bars: [], ok: false, error: checked.reason };
    }
    url = `${checked.url.origin.replace(/\/$/, "")}/api/mt5/bars`;
  } else {
    url = `/api/mt5/bars?XTransformPort=${MT5_BRIDGE_PORT}`;
  }
  try {
    const res = await fetchWithTimeout(
      url,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol: mt5Symbol,
          timeframe,
          start_date: startDate,
          end_date: endDate,
        }),
      },
      ATTEMPT_TIMEOUT_MS
    );
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      return { bars: [], ok: false, error: `MT5 HTTP ${res.status}: ${body.slice(0, 200)}` };
    }
    const data = await res.json();
    const bars = fromPythonBars(data?.bars ?? []);
    if (bars.length === 0) {
      return { bars: [], ok: false, error: "MT5 returned 0 bars" };
    }
    return { bars, ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { bars: [], ok: false, error: msg.includes("aborted") ? "MT5 timeout" : msg };
  }
}

/** 2. yfinance via Python engine: POST /api/python/datasource/yfinance */
async function fetchFromYfinancePython(
  symbol: string,
  _timeframe: string,
  startDate: string,
  endDate: string
): Promise<FetchAttempt> {
  const yfSymbol = normalizeSymbolForYfinance(symbol);
  const range = clampRangeForYahooLimits(_timeframe, startDate, endDate);
  const clampNote = range.clamped
    ? ` [range clamped to Yahoo's ${range.maxDays}-day cap for ${_timeframe}: ${startDate}→${endDate} → ${range.start}→${range.end}]`
    : "";
  const url = pythonEngineUrl("/api/python/datasource/yfinance");
  try {
    const res = await fetchWithTimeout(
      url,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol: yfSymbol,
          start_date: range.start,
          end_date: range.end,
          timeframe: _timeframe, // forward for future Python support
        }),
      },
      ATTEMPT_TIMEOUT_MS
    );
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      return {
        bars: [],
        ok: false,
        error: `yfinance HTTP ${res.status}: ${body.slice(0, 200)}${clampNote}`,
      };
    }
    const data = await res.json();
    const bars = fromPythonBars(data?.bars ?? []);
    if (bars.length === 0) {
      return { bars: [], ok: false, error: `yfinance returned 0 bars${clampNote}` };
    }
    return { bars, ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      bars: [],
      ok: false,
      error: (msg.includes("aborted") ? "yfinance timeout" : msg) + clampNote,
    };
  }
}

/** 3. Alpaca direct REST (Data API v2). Reuses the pattern from api/backtest/route.ts. */
function toAlpacaTimeframe(tf: string): string {
  const map: Record<string, string> = {
    "1m": "1Min",
    "5m": "5Min",
    "15m": "15Min",
    "30m": "30Min",
    "1h": "1H",
    "4h": "4H",
    "1d": "1D",
    "1w": "1W",
    "1M": "1M",
  };
  return map[tf] || "1D";
}

function toISODateString(dateStr: string): string {
  if (!dateStr) return dateStr;
  if (dateStr.includes("T")) return dateStr;
  return `${dateStr}T00:00:00Z`;
}

async function fetchFromAlpaca(
  symbol: string,
  timeframe: string,
  startDate: string,
  endDate: string
): Promise<FetchAttempt> {
  const apiKey = process.env.ALPACA_API_KEY;
  const apiSecret = process.env.ALPACA_SECRET || process.env.ALPACA_API_SECRET;
  if (!apiKey || !apiSecret) {
    return { bars: [], ok: false, error: "ALPACA_API_KEY / ALPACA_SECRET not set" };
  }

  const alpacaSymbol = normalizeSymbolForAlpaca(symbol);
  const alpacaTf = toAlpacaTimeframe(timeframe);
  const params = new URLSearchParams();
  params.set("start", toISODateString(startDate));
  params.set("end", toISODateString(endDate));
  params.set("limit", "10000");
  params.set("adjustment", "all");

  const url = `https://data.alpaca.markets/v2/stocks/${encodeURIComponent(
    alpacaSymbol
  )}/bars/${alpacaTf}?${params.toString()}`;

  try {
    const res = await fetchWithTimeout(
      url,
      {
        method: "GET",
        headers: {
          "APCA-API-KEY-ID": apiKey,
          "APCA-API-SECRET-KEY": apiSecret,
          Accept: "application/json",
        },
      },
      ATTEMPT_TIMEOUT_MS
    );
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      return { bars: [], ok: false, error: `Alpaca HTTP ${res.status}: ${body.slice(0, 200)}` };
    }
    const data = await res.json();
    const bars = fromAlpacaBars(data?.bars ?? []);
    if (bars.length === 0) {
      return { bars: [], ok: false, error: "Alpaca returned 0 bars" };
    }
    return { bars, ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { bars: [], ok: false, error: msg.includes("aborted") ? "Alpaca timeout" : msg };
  }
}

/** 4. TS Yahoo fetcher (last-resort for daily+). Wraps src/lib/market-data.ts. */
async function fetchFromYahooTS(
  symbol: string,
  timeframe: string,
  startDate: string,
  endDate: string
): Promise<FetchAttempt> {
  try {
    // Lazy import so this module can load even if market-data.ts has heavy deps.
    const { fetchMarketData } = await import("@/lib/market-data");
    // fetchMarketData expects (symbol, tradeOpenTime, tradeCloseTime, timeframe)
    // and uses the M1/M5/H1/D1/W1 notation.
    const tfMap: Record<string, string> = {
      "1m": "M1",
      "5m": "M5",
      "15m": "M15",
      "30m": "M30",
      "1h": "H1",
      "4h": "H4",
      "1d": "D1",
      "1w": "W1",
    };
    const yahooTf = tfMap[(timeframe || "").toLowerCase()] || "D1";
    const range = clampRangeForYahooLimits(timeframe, startDate, endDate);
    const clampNote = range.clamped
      ? ` [range clamped to Yahoo's ${range.maxDays}-day cap for ${timeframe}: ${startDate}→${endDate} → ${range.start}→${range.end}]`
      : "";
    const openTime = new Date(range.start);
    const closeTime = range.end ? new Date(range.end) : new Date();
    if (Number.isNaN(openTime.getTime())) {
      return { bars: [], ok: false, error: `Invalid startDate: ${startDate}` };
    }
    const md = await fetchMarketData(symbol, openTime, closeTime, yahooTf);
    if (!md.candles || md.candles.length === 0) {
      return { bars: [], ok: false, error: `Yahoo TS returned 0 candles${clampNote}` };
    }
    // MarketCandle → OHLCVBar. Use the candle's timestamp (unix seconds) →
    // YYYY-MM-DD for the date field.
    const bars: OHLCVBar[] = md.candles
      .map((c) => {
        const d = new Date(c.timestamp * 1000);
        const date = d.toISOString().split("T")[0];
        return {
          date,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
          volume: c.volume,
        };
      })
      .filter((b) => Number.isFinite(b.open) && Number.isFinite(b.close) && b.date);
    if (bars.length === 0) {
      return { bars: [], ok: false, error: `Yahoo TS: 0 valid candles after filter${clampNote}` };
    }
    return { bars, ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { bars: [], ok: false, error: msg };
  }
}

// ── Health probe + availability ─────────────────────────────────────────────

/**
 * Quick health probe to the Python engine. Cached for 30s to avoid hammering.
 * Returns true iff /api/python/health responds 200.
 */
async function pythonEngineUp(): Promise<boolean> {
  const now = Date.now();
  if (cachedHealth && now - cachedHealth.at < HEALTH_CACHE_MS) {
    return cachedHealth.ok;
  }

  const url = pythonEngineUrl("/api/python/health");
  try {
    const res = await fetchWithTimeout(url, { method: "GET" }, HEALTH_PROBE_TIMEOUT_MS);
    const ok = res.ok;
    cachedHealth = { ok, at: now };
    return ok;
  } catch {
    cachedHealth = { ok: false, at: now };
    return false;
  }
}

/**
 * Quick health probe to the MT5 bridge mini-service (port 8002).
 * Cached for 30s alongside the Python engine health.
 */
let cachedMt5Health: { ok: boolean; at: number } | null = null;
async function mt5BridgeUp(): Promise<boolean> {
  const now = Date.now();
  if (cachedMt5Health && now - cachedMt5Health.at < HEALTH_CACHE_MS) {
    return cachedMt5Health.ok;
  }

  const baseUrl = process.env.MT5_BRIDGE_URL;
  let url: string;
  if (baseUrl && baseUrl.trim().length > 0) {
    // BATCH-QFORGE fix: validate the env-var-derived URL before the health probe.
    const checked = validateServiceUrl(baseUrl, "MT5_BRIDGE_URL");
    if (!checked.ok) {
      console.warn(`[market-data-router] ${checked.reason} — treating MT5 bridge as down`);
      cachedMt5Health = { ok: false, at: now };
      return false;
    }
    url = `${checked.url.origin.replace(/\/$/, "")}/api/mt5/health`;
  } else {
    url = `/api/mt5/health?XTransformPort=${MT5_BRIDGE_PORT}`;
  }

  try {
    const res = await fetchWithTimeout(url, { method: "GET" }, HEALTH_PROBE_TIMEOUT_MS);
    // 200 = MT5 connected, 503 = bridge running but MT5 not connected.
    // Both mean the bridge IS reachable. Only network errors = unreachable.
    const reachable = res.status === 200 || res.status === 503;
    cachedMt5Health = { ok: reachable, at: now };
    return reachable;
  } catch {
    cachedMt5Health = { ok: false, at: now };
    return false;
  }
}

/**
 * Report which data sources the router can actually reach right now.
 *
 *   • mt5      — true iff the MT5 bridge mini-service (port 8002) responds
 *                200 on /api/mt5/health. This indicates the user's local
 *                MetaTrader 5 terminal is connected via the Python bridge.
 *   • alpaca   — true iff ALPACA_API_KEY + (ALPACA_SECRET | ALPACA_API_SECRET)
 *                are set in env.
 *   • yfinance — true iff the Python engine is up (preferred path), OR the
 *                TS Yahoo fallback is available (always true for daily+).
 */
export async function getDataSourceAvailability(): Promise<DataSourceAvailability> {
  const [mt5Up, pyUp] = await Promise.all([mt5BridgeUp(), pythonEngineUp()]);
  return {
    mt5: mt5Up,
    alpaca: alpacaEnvSet(),
    yfinance: pyUp, // TS fallback always available for daily+ even if Python is down
  };
}

// ── Chain construction ──────────────────────────────────────────────────────

type SourceKey = "mt5" | "yfinance:python" | "alpaca" | "yfinance:ts";

interface ChainStep {
  key: SourceKey;
  label: string; // for attemptedSources log
  run: () => Promise<FetchAttempt>;
  /** Output source label if this step succeeds. */
  out: MarketDataSource;
}

/**
 * Build the ordered list of sources to try, based on timeframe + preferSource.
 *
 * Routing policy (per user request):
 *   intraday (1m–4h):  MT5 → yfinance(python) → yfinance(ts)
 *                       (MT5 is primary; yfinance is backup for intraday equities)
 *   daily+ (1d, 1w):   yfinance(python) → yfinance(ts) → alpaca
 *                       (yfinance ONLY — MT5 not used for daily+)
 *
 * The rationale: yfinance has excellent daily history coverage for all asset
 * classes. MT5 intraday data is broker-quality with real session/volume.
 * Using MT5 for daily+ would waste MT5 quota on data yfinance gives for free.
 *
 * preferSource overrides the FIRST entry; the rest of the default chain
 * follows. Duplicates are removed.
 */
function buildChain(params: FetchMarketBarsParams): ChainStep[] {
  const { symbol, timeframe, startDate, endDate, preferSource = "auto" } = params;
  const tf = (timeframe || "").toLowerCase();
  const intraday = INTRADAY_SET.has(tf);

  // ── Routing policy (v5 — strict timeframe separation) ────────
  //   Intraday (1m–4h):  MT5 ONLY — no fallback to yfinance/Alpaca
  //   Daily+ (1d, 1w):   yfinance ONLY (python → ts) — no MT5/Alpaca
  //   Alpaca:            ONLY when user explicitly selects it (US stocks)
  //   MT5 for daily+ and yfinance for intraday are NEVER attempted.
  //
  // Rationale:
  //   MT5 provides broker-quality intraday data with real session/volume.
  //   yfinance provides free, reliable daily+ data for all asset classes.
  //   Alpaca is US equities only and should not be a fallback for forex/indices.
  // ───────────────────────────────────────

  let ordered: SourceKey[];

  if (preferSource === "alpaca") {
    // User explicitly chose Alpaca — US stocks only, no fallback
    ordered = ["alpaca"];
  } else if (preferSource === "mt5") {
    // User explicitly chose MT5 — no fallback
    ordered = ["mt5"];
  } else if (preferSource === "yfinance") {
    // User explicitly chose yfinance — python first, ts fallback
    ordered = ["yfinance:python", "yfinance:ts"];
  } else {
    // Auto: route by timeframe
    if (intraday) {
      // Intraday: MT5 ONLY
      ordered = ["mt5"];
    } else {
      // Daily+: yfinance ONLY (python → ts)
      ordered = ["yfinance:python", "yfinance:ts"];
    }
  }

  // Build the step runners
  const stepFactory: Record<SourceKey, ChainStep> = {
    mt5: {
      key: "mt5",
      label: "mt5",
      out: "mt5",
      run: () => fetchFromMT5(symbol, tf, startDate, endDate),
    },
    "yfinance:python": {
      key: "yfinance:python",
      label: "yfinance(python)",
      out: "yfinance",
      run: () => fetchFromYfinancePython(symbol, tf, startDate, endDate),
    },
    alpaca: {
      key: "alpaca",
      label: "alpaca",
      out: "alpaca",
      run: () => fetchFromAlpaca(symbol, tf, startDate, endDate),
    },
    "yfinance:ts": {
      key: "yfinance:ts",
      label: "yfinance(ts-yahoo)",
      out: "yfinance",
      run: () => fetchFromYahooTS(symbol, tf, startDate, endDate),
    },
  };

  return ordered.map((k) => stepFactory[k]);
}

// ── Main entry: fetchMarketBars ─────────────────────────────────────────────

/**
 * Fetch OHLCV bars for a symbol/timeframe/date-range, routing across MT5,
 * yfinance, and Alpaca with graceful fallback. NEVER throws — on total
 * failure returns source="unavailable" with bars=[] and an error message.
 *
 * @example
 * const r = await fetchMarketBars({
 *   symbol: "EURUSD",
 *   timeframe: "1h",
 *   startDate: "2024-01-01",
 *   endDate: "2024-06-01",
 * });
 * // r.source === "mt5" | "alpaca" | "yfinance" | "unavailable"
 */
export async function fetchMarketBars(
  params: FetchMarketBarsParams
): Promise<FetchMarketBarsResult> {
  const { symbol, timeframe } = params;
  const cacheKey = barCacheKey(params);

  // ── Cache lookup ──────────────────────────────────────────────────────────
  // Hit on identical (symbol, tf, range, prefer) within 5 minutes. Skips the
  // entire chain — no MT5/yfinance/Alpaca round-trip, no synthetic fallback.
  const cached = readBarCache(cacheKey);
  if (cached) {
    console.log(
      `[market-data-router] cache HIT ${symbol} ${timeframe} ` +
        `range=${params.startDate}→${params.endDate} — ${cached.bars.length} bars from ${cached.source} (cached)`
    );
    return {
      bars: cached.bars,
      source: cached.source,
      attemptedSources: cached.attemptedSources,
      ...(cached.error ? { error: cached.error } : {}),
    };
  }

  const chain = buildChain(params);
  const attemptedSources: string[] = [];
  const errors: string[] = [];

  console.log(
    `[market-data-router] fetchMarketBars symbol=${symbol} tf=${timeframe} ` +
      `range=${params.startDate}→${params.endDate} prefer=${params.preferSource || "auto"} ` +
      `chain=[${chain.map((c) => c.label).join(" → ")}]`
  );

  for (const step of chain) {
    const t0 = Date.now();
    attemptedSources.push(step.label);
    const attempt = await step.run();
    const ms = Date.now() - t0;

    if (attempt.ok && attempt.bars.length > 0) {
      console.log(
        `[market-data-router]   ✓ ${step.label} OK — ${attempt.bars.length} bars in ${ms}ms`
      );
      const result: FetchMarketBarsResult = {
        bars: attempt.bars,
        source: step.out,
        attemptedSources,
      };
      // Cache the success — identical requests within 5 min skip the chain.
      writeBarCache(cacheKey, {
        bars: result.bars,
        source: result.source,
        attemptedSources: result.attemptedSources,
      });
      return result;
    }
    console.log(
      `[market-data-router]   ✗ ${step.label} FAIL in ${ms}ms — ${attempt.error || "0 bars"}`
    );
    if (attempt.error) errors.push(`${step.label}: ${attempt.error}`);
  }

  // All sources failed — return unavailable status (do NOT throw, do NOT use synthetic).
  const errorMsg = `All data sources failed for ${symbol} ${timeframe}. ` +
    `Attempted: ${attemptedSources.join(" → ")}. Errors: ${errors.join(" | ")}`;
  console.warn(`[market-data-router] ${errorMsg}`);
  // Cache the failure too (shorter TTL — 60s — so a transient outage doesn't
  // pin the symbol as "unavailable" for 5 minutes).
  writeBarCache(
    cacheKey,
    {
      bars: [],
      source: "unavailable",
      attemptedSources,
      error: errorMsg,
    },
    60_000 // 60s — shorter than the success TTL
  );
  return {
    bars: [],
    source: "unavailable",
    attemptedSources,
    error: errorMsg,
  };
}
