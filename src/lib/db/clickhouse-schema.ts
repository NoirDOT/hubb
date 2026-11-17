// ─────────────────────────────────────────────────────────────────────────────
// db/clickhouse-schema.ts — DDL for the ticks table.
//
// Kept in its own module so it can be imported both by the ClickHouse client
// (for `createTicksTable()`) AND by the API route (for the GET /api/ticks/schema
// endpoint if one is ever added) without dragging the client into the bundle.
//
// Mirrors the spec's DDL verbatim, with two refinements:
//   1. MergeTree (the spec) — not ReplacingMergeTree. Ticks are append-only;
//      dedup would be wrong (the same symbol+timestamp can have legitimately
//      different bid/ask from a re-sent tick).
//   2. TTL of 90 days. Most retail research is done on recent data; the
//      90-day TTL keeps the table from growing unbounded when the MT5 bridge
//      is publishing 24/7. Bump or remove for production long-term storage.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The full DDL for the `ticks` table. Executed idempotently by
 * `createTicksTable()` in clickhouse.ts.
 *
 * Engine: MergeTree — append-only, no dedup, the standard choice for time-
 * series tick storage. Partition by month so old partitions can be dropped
 * cheaply. Order by (symbol, timestamp) so symbol-range + time-range queries
 * hit the primary key efficiently.
 */
export const TICKS_DDL = `CREATE TABLE IF NOT EXISTS ticks (
    timestamp   DateTime64(3),
    symbol      String,
    bid         Float64,
    ask         Float64,
    last_price  Float64,
    volume      UInt64
) ENGINE = MergeTree()
PARTITION BY toYYYYMM(timestamp)
ORDER BY (symbol, timestamp)
TTL timestamp + INTERVAL 90 DAY`;

/**
 * Optional auxiliary DDLs. These are NOT executed automatically — callers
 * that want them can import + run them via the client's `command()` method.
 * Kept here so all DDL lives in one file.
 */
export const TICKS_DROP_DDL = `DROP TABLE IF EXISTS ticks`;

/** Lightweight "describe" query for health-check / UI display. */
export const TICKS_DESCRIBE_DDL = `DESCRIBE TABLE ticks`;
