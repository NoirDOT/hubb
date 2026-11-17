// ─────────────────────────────────────────────────────────────────────────────
// db/clickhouse.ts — Singleton ClickHouse client + tick storage API.
//
// Wraps @clickhouse/client. The singleton is created lazily on first use so
// routes that never touch ClickHouse (the vast majority of the codebase) pay
// zero cost. Connection params come from env vars — sensible defaults match
// the docker-compose.clickhouse.yml service.
//
// Tick storage design
// ───────────────────
// We use ONE table, `ticks`, with MergeTree + a 90-day TTL. Ticks are append-
// only — no dedup, no ReplacingMergeTree. The (symbol, timestamp) primary key
// supports the two query patterns the Hub cares about:
//
//   1. Range query: SELECT * FROM ticks WHERE symbol=? AND timestamp BETWEEN ? AND ?
//   2. Aggregation: SELECT toStartOfInterval(timestamp, INTERVAL 1 hour) AS bar_ts,
//                       argMin(bid, timestamp) AS open,
//                       max(bid) AS high,
//                       min(bid) AS low,
//                       argMax(bid, timestamp) AS close,
//                       sum(volume) AS volume
//                    FROM ticks WHERE symbol=? AND timestamp BETWEEN ? AND ?
//                    GROUP BY bar_ts ORDER BY bar_ts
//
// (We use `bid` as the OHLC source — `last_price` is 0 for forex symbols that
// don't have a "last traded price" concept. The aggregateTicks() helper lets
// the caller choose `bid`, `ask`, `last_price`, or `(bid+ask)/2` via the
// `priceField` option.)
//
// Failure modes
// ─────────────
// All functions are resilient to ClickHouse being down:
//   - insertTicks(): logs + swallows the error, returns silently. Tick
//     ingestion is best-effort — the bridge keeps publishing; if ClickHouse
//     is briefly down we don't want to crash the API route.
//   - queryTicks(): returns [] on error. The UI renders an empty state.
//   - aggregateTicks(): returns [] on error. Same reason.
//   - createTicksTable(): throws — the caller (typically a one-off init script
//     or the first request that needs the table) should see the failure.
//
// Env vars
// ────────
//   CLICKHOUSE_URL          default http://localhost:8123
//   CLICKHOUSE_HOST         default localhost (used only if URL is absent)
//   CLICKHOUSE_PORT         default 8123       (used only if URL is absent)
//   CLICKHOUSE_USER         default default
//   CLICKHOUSE_PASSWORD     default "" (no password)
//   CLICKHOUSE_DATABASE     default default
//   CLICKHOUSE_REQUEST_TIMEOUT_MS  default 30000
// ─────────────────────────────────────────────────────────────────────────────

import {
  createClient,
  type ClickHouseClient,
  type ClickHouseClientConfigOptions,
} from "@clickhouse/client";
import { TICKS_DDL } from "@/lib/db/clickhouse-schema";

// ── Types ────────────────────────────────────────────────────────────────────

export interface Tick {
  /** ISO timestamp (e.g. "2026-10-01T10:00:00.123Z") OR epoch milliseconds.
   *  Stored as DateTime64(3) — millisecond precision. */
  timestamp: string | number;
  /** Symbol code (e.g. "EURUSD"). */
  symbol: string;
  /** Bid price. */
  bid: number;
  /** Ask price. */
  ask: number;
  /** Last traded price — 0 for symbols (forex) where this concept doesn't apply. */
  last_price: number;
  /** Tick volume (MT5's tick_volume — count of ticks aggregated by MT5). */
  volume: number;
}

export interface OHLCV {
  /** Bucket start time (ISO string). */
  bucket_start: string;
  /** Open price (first tick's price in the bucket). */
  open: number;
  /** High price (max in the bucket). */
  high: number;
  /** Low price (min in the bucket). */
  low: number;
  /** Close price (last tick's price in the bucket). */
  close: number;
  /** Total tick volume in the bucket. */
  volume: number;
  /** Number of ticks aggregated into this bar. */
  tick_count: number;
}

export type TimeframeUnit = "second" | "minute" | "hour" | "day";
export type PriceField = "bid" | "ask" | "last_price" | "mid";

// ── Timeframe parsing ────────────────────────────────────────────────────────

/**
 * Parse a timeframe string like "1h", "5m", "30s", "1d" into a ClickHouse
 * INTERVAL clause. Supports the common shortcuts used by the Hub's UI:
 *   "1m","5m","15m","30m","1h","4h","1d","1w"
 *   "1s","5s","15s","30s","tick" (tick = no aggregation, returns raw ticks)
 *
 * Throws on unrecognized input so the API route can return a 400.
 */
export function parseTimeframe(tf: string): { intervalSql: string; unit: TimeframeUnit; amount: number } | null {
  if (!tf) return null;
  const s = tf.toLowerCase().trim();
  if (s === "tick" || s === "raw" || s === "1t") return null; // raw ticks — no aggregation

  const m = s.match(/^(\d+)\s*(s|m|h|d|w)$/);
  if (!m) {
    throw new Error(`Invalid timeframe: ${tf}. Examples: "1m", "5m", "15m", "30m", "1h", "4h", "1d", "1w", "tick".`);
  }
  const amount = parseInt(m[1], 10);
  if (amount < 1 || amount > 10000) {
    throw new Error(`Invalid timeframe amount: ${amount}. Must be 1-10000.`);
  }
  const unit = m[2];
  // ClickHouse INTERVAL syntax: INTERVAL 1 HOUR / INTERVAL 5 MINUTE / ...
  const unitName = unit === "s" ? "SECOND" : unit === "m" ? "MINUTE" : unit === "h" ? "HOUR" : unit === "d" ? "DAY" : "WEEK";
  const tfUnit: TimeframeUnit = unit === "s" ? "second" : unit === "m" ? "minute" : unit === "h" ? "hour" : "day";
  return { intervalSql: `INTERVAL ${amount} ${unitName}`, unit: tfUnit, amount };
}

// ── Singleton client ─────────────────────────────────────────────────────────

let _client: ClickHouseClient | null = null;
let _createPromise: Promise<ClickHouseClient> | null = null;

/**
 * Build the ClickHouse client from env vars. Used internally by the
 * singleton getter — exported only so tests / init scripts can construct
 * a fresh client with custom params.
 */
function buildClient(): ClickHouseClient {
  const url = process.env.CLICKHOUSE_URL;
  const host = process.env.CLICKHOUSE_HOST ?? "localhost";
  const port = parseInt(process.env.CLICKHOUSE_PORT ?? "8123", 10);
  const database = process.env.CLICKHOUSE_DATABASE ?? "default";
  const username = process.env.CLICKHOUSE_USER ?? "default";
  const password = process.env.CLICKHOUSE_PASSWORD ?? "";
  const requestTimeoutMs = parseInt(process.env.CLICKHOUSE_REQUEST_TIMEOUT_MS ?? "30000", 10);

  const config: ClickHouseClientConfigOptions = {
    database,
    username,
    password,
    clickhouse_settings: {
      // Allow INSERT of DateTime64 from ISO strings — the @clickhouse/client
      // docs recommend this for JSONEachRow inserts.
      date_time_input_format: "basic",
      date_time_output_format: "iso",
      // Don't fail on too many parts — the ticks table is write-heavy and
      // we want to ingest as fast as the bridge sends. UInt64 settings in
      // ClickHouse are typed as strings in @clickhouse/client.
      parts_to_delay_insert: "1000",
      parts_to_throw_insert: "3000",
    },
    request_timeout: requestTimeoutMs,
    max_open_connections: 10,
  };
  if (url) {
    config.url = url;
  } else {
    config.host = `${host}:${port}`;
  }
  return createClient(config);
}

/**
 * Get the singleton ClickHouse client. Creates it lazily on first call.
 * Concurrent first-callers share the same creation promise.
 */
export function getClickhouseClient(): ClickHouseClient {
  if (_client) return _client;
  if (_createPromise) {
    // Another caller is already creating the client — return a resolved
    // promise so they all share the same instance. The synchronous return
    // below handles the fast path; the async path is only for the rare case
    // where two callers race on first use.
    void _createPromise.then((c) => {
      _client = c;
    });
  }
  _client = buildClient();
  return _client;
}

/** Test-only escape hatch: drop the cached client so the next call rebuilds it. */
export function resetClickhouseClient(): void {
  _client = null;
  _createPromise = null;
}

// ── Tick row ↔ ClickHouse JSON shape ──────────────────────────────────────────

/**
 * ClickHouse expects ISO timestamps for DateTime64 columns when inserting
 * via JSONEachRow. The `@clickhouse/client` library handles the JSON
 * serialization — we just need to pass plain objects with the right field
 * names (which match our Tick interface).
 */
function tickToRow(t: Tick): Record<string, string | number> {
  let ts: string;
  if (typeof t.timestamp === "number") {
    // Assume epoch milliseconds. ClickHouse DateTime64(3) accepts ms precision.
    ts = new Date(t.timestamp).toISOString();
  } else {
    // Validate it's a parseable ISO string — ClickHouse is strict.
    const parsed = Date.parse(t.timestamp);
    if (!Number.isNaN(parsed)) {
      ts = t.timestamp;
    } else {
      // Last resort: now.
      ts = new Date().toISOString();
    }
  }
  return {
    timestamp: ts,
    symbol: String(t.symbol ?? "").toUpperCase(),
    bid: Number(t.bid ?? 0),
    ask: Number(t.ask ?? 0),
    last_price: Number(t.last_price ?? 0),
    volume: Number(t.volume ?? 0),
  };
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Create the ticks table if it doesn't exist. Idempotent.
 *
 * Throws on any ClickHouse error so the caller (typically an init script or
 * a one-off warm-up call) can surface the failure.
 */
export async function createTicksTable(): Promise<void> {
  const client = getClickhouseClient();
  await client.command({ query: TICKS_DDL });
}

/**
 * Batch-insert ticks into ClickHouse.
 *
 * Best-effort: if ClickHouse is unreachable, logs + swallows the error so
 * the API route doesn't crash. The MT5 bridge keeps publishing — we don't
 * want to lose ticks permanently, but we also don't want a single ClickHouse
 * hiccup to 500 the entire POST /api/ticks endpoint.
 *
 * @param ticks  Array of Tick objects. Empty array is a no-op.
 */
export async function insertTicks(ticks: Tick[]): Promise<void> {
  if (ticks.length === 0) return;
  const client = getClickhouseClient();
  const rows = ticks.map(tickToRow);
  try {
    await client.insert({
      table: "ticks",
      values: rows,
      format: "JSONEachRow",
    });
  } catch (e: unknown) {
    // Best-effort — don't crash the API route on ClickHouse hiccups.
    console.error(
      "[clickhouse] insertTicks failed:",
      e instanceof Error ? e.message : String(e),
      `(dropped ${ticks.length} ticks)`,
    );
  }
}

/**
 * Query ticks for a symbol within a time range.
 *
 * @param symbol  Symbol code (case-insensitive — normalized to UPPER).
 * @param from    Range start (inclusive).
 * @param to      Range end (inclusive).
 * @param limit   Max rows to return. Defaults to 10000. Hard cap 100000.
 *
 * Returns [] on any ClickHouse error (route renders an empty state).
 */
export async function queryTicks(
  symbol: string,
  from: Date,
  to: Date,
  limit = 10000,
): Promise<Tick[]> {
  const sym = String(symbol ?? "").toUpperCase();
  if (!sym) return [];
  const safeLimit = Math.max(1, Math.min(limit, 100000));
  const client = getClickhouseClient();
  try {
    const rs = await client.query({
      query:
        `SELECT timestamp, symbol, bid, ask, last_price, volume ` +
        `FROM ticks ` +
        `WHERE symbol = {sym:String} ` +
        `  AND timestamp >= {from:DateTime64(3)} ` +
        `  AND timestamp <= {to:DateTime64(3)} ` +
        `ORDER BY timestamp ASC ` +
        `LIMIT {limit:UInt32}`,
      query_params: {
        sym,
        from: from.toISOString(),
        to: to.toISOString(),
        limit: safeLimit,
      },
      format: "JSONEachRow",
    });
    const rows = await rs.json<Tick>();
    return rows;
  } catch (e: unknown) {
    console.error(
      "[clickhouse] queryTicks failed:",
      e instanceof Error ? e.message : String(e),
    );
    return [];
  }
}

/**
 * Aggregate ticks into OHLCV bars at a given timeframe.
 *
 * Uses ClickHouse's `toStartOfInterval` for bucket alignment + `argMin`/`argMax`
 * for open/close (the price at the first/last timestamp in the bucket —
 * equivalent to FIRST/LAST but ClickHouse-friendly).
 *
 * @param symbol    Symbol code (UPPER).
 * @param timeframe "1m","5m","15m","30m","1h","4h","1d" — see parseTimeframe.
 * @param from      Range start.
 * @param to        Range end.
 * @param priceField Which price field to use for OHLC. Default "bid".
 *
 * Returns [] on any error or if timeframe is "tick" (caller should fall back
 * to queryTicks for raw ticks).
 */
export async function aggregateTicks(
  symbol: string,
  timeframe: string,
  from: Date,
  to: Date,
  priceField: PriceField = "bid",
): Promise<OHLCV[]> {
  const sym = String(symbol ?? "").toUpperCase();
  if (!sym) return [];

  const tf = parseTimeframe(timeframe);
  if (!tf) return []; // "tick" — caller should use queryTicks instead.

  // Validate priceField against the column whitelist to prevent SQL
  // injection (the value is interpolated into the query, not param-bound).
  const allowedFields: PriceField[] = ["bid", "ask", "last_price", "mid"];
  if (!allowedFields.includes(priceField)) {
    throw new Error(`Invalid priceField: ${priceField}. Must be one of: ${allowedFields.join(", ")}`);
  }
  const priceExpr = priceField === "mid" ? "(bid + ask) / 2" : priceField;

  const client = getClickhouseClient();
  try {
    const rs = await client.query({
      query:
        `SELECT ` +
        `  toStartOfInterval(timestamp, ${tf.intervalSql}) AS bucket_start, ` +
        `  argMin(${priceExpr}, timestamp) AS open, ` +
        `  max(${priceExpr}) AS high, ` +
        `  min(${priceExpr}) AS low, ` +
        `  argMax(${priceExpr}, timestamp) AS close, ` +
        `  sum(volume) AS volume, ` +
        `  count() AS tick_count ` +
        `FROM ticks ` +
        `WHERE symbol = {sym:String} ` +
        `  AND timestamp >= {from:DateTime64(3)} ` +
        `  AND timestamp <= {to:DateTime64(3)} ` +
        `GROUP BY bucket_start ` +
        `ORDER BY bucket_start ASC`,
      query_params: {
        sym,
        from: from.toISOString(),
        to: to.toISOString(),
      },
      format: "JSONEachRow",
    });
    const rows = await rs.json<OHLCV>();
    return rows;
  } catch (e: unknown) {
    console.error(
      "[clickhouse] aggregateTicks failed:",
      e instanceof Error ? e.message : String(e),
    );
    return [];
  }
}

/**
 * Ping the ClickHouse server. Used by /api/platform/health.
 */
export async function pingClickhouse(): Promise<boolean> {
  try {
    const client = getClickhouseClient();
    const result = await client.ping();
    return result.success;
  } catch {
    return false;
  }
}

/**
 * Approximate row count for the ticks table (used by the UI for display).
 * Uses the `parts` system table — much faster than `count()` on a large
 * tick table.
 */
export async function countTicksApprox(): Promise<number> {
  const client = getClickhouseClient();
  try {
    const rs = await client.query({
      query:
        `SELECT sum(rows) AS approx_rows ` +
        `FROM system.parts ` +
        `WHERE database = currentDatabase() ` +
        `  AND table = 'ticks' ` +
        `  AND active = 1`,
      format: "JSONEachRow",
    });
    const rows = await rs.json<{ approx_rows: string }>();
    if (rows.length === 0) return 0;
    return parseInt(rows[0].approx_rows, 10) || 0;
  } catch {
    return 0;
  }
}
