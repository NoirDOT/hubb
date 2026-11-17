// ─── /api/ticks — ClickHouse tick storage API ─────────────────────────────────
//
// GET:  ?symbol=EURUSD&from=2026-10-01&to=2026-10-10&timeframe=1h
//       If `timeframe` is present (and not "tick"), returns aggregated OHLCV bars
//       via aggregateTicks(). If `timeframe` is absent or "tick", returns raw
//       ticks via queryTicks().
//
// POST: { ticks: Tick[] }
//       Batch insert ticks. Used by the MT5 bridge (the Python index.py POSTs
//       ticks to this endpoint after publishing them on its PUB socket, so
//       ClickHouse ingestion survives even if the bridge's PUB subscribers
//       miss ticks). Also usable by any other tick producer.
//
// Auth + rate limiting
// ─────────────────────
// GET is rate-limited per IP (30/min) — ticks are cheap to query.
// POST is rate-limited per IP (60/min) — the bridge batches heavily so this
// cap is generous. Both routes are auth-gated when ADMIN_PASSWORD_HASH is set
// (no-op otherwise, matching the rest of the API).

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import {
  insertTicks,
  queryTicks,
  aggregateTicks,
  parseTimeframe,
  type Tick,
  type OHLCV,
} from "@/lib/db/clickhouse";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

// ── GET: query or aggregate ticks ────────────────────────────────────────────

export async function GET(req: NextRequest) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }

  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "unknown";
  const rl = rateLimit(`get:ticks:${ip}`, 30);
  if (!rl.ok) {
    return NextResponse.json(
      {
        error: `Rate limit: max 30 requests/minute. Retry in ${Math.ceil(rl.retryAfterMs / 1000)}s.`,
      },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) },
      },
    );
  }

  try {
    const url = new URL(req.url);
    const symbol = url.searchParams.get("symbol") ?? "";
    const fromStr = url.searchParams.get("from");
    const toStr = url.searchParams.get("to");
    const timeframe = url.searchParams.get("timeframe");
    const limitStr = url.searchParams.get("limit");
    const priceFieldStr = url.searchParams.get("priceField");

    if (!symbol) {
      return NextResponse.json(
        { error: "Missing required query param: symbol" },
        { status: 400 },
      );
    }
    if (!fromStr || !toStr) {
      return NextResponse.json(
        { error: "Missing required query params: from + to (ISO date or datetime)." },
        { status: 400 },
      );
    }

    // Parse dates generously: accept "2026-10-01" OR full ISO datetime.
    const from = parseDateParam(fromStr);
    const to = parseDateParam(toStr);
    if (!from || !to) {
      return NextResponse.json(
        {
          error:
            "Invalid date format for from/to. Use ISO 8601 (e.g. 2026-10-01 or 2026-10-01T10:00:00Z).",
        },
        { status: 400 },
      );
    }
    if (from >= to) {
      return NextResponse.json(
        { error: "`from` must be earlier than `to`." },
        { status: 400 },
      );
    }

    const limit = limitStr ? Math.min(parseInt(limitStr, 10) || 10000, 100000) : 10000;

    // Validate timeframe + priceField BEFORE hitting ClickHouse — fail fast.
    let useAggregation = false;
    if (timeframe && timeframe.toLowerCase() !== "tick" && timeframe.toLowerCase() !== "raw") {
      try {
        parseTimeframe(timeframe); // throws on invalid
        useAggregation = true;
      } catch (e: unknown) {
        return NextResponse.json(
          { error: e instanceof Error ? e.message : "Invalid timeframe." },
          { status: 400 },
        );
      }
    }
    const priceField = (priceFieldStr ?? "bid") as "bid" | "ask" | "last_price" | "mid";
    if (!["bid", "ask", "last_price", "mid"].includes(priceField)) {
      return NextResponse.json(
        { error: `Invalid priceField: ${priceField}. Must be one of: bid, ask, last_price, mid.` },
        { status: 400 },
      );
    }

    if (useAggregation) {
      const bars: OHLCV[] = await aggregateTicks(symbol, timeframe!, from, to, priceField);
      return NextResponse.json({
        symbol: symbol.toUpperCase(),
        from: from.toISOString(),
        to: to.toISOString(),
        timeframe,
        priceField,
        bars,
        count: bars.length,
        _source: "clickhouse",
      });
    }

    const ticks: Tick[] = await queryTicks(symbol, from, to, limit);
    return NextResponse.json({
      symbol: symbol.toUpperCase(),
      from: from.toISOString(),
      to: to.toISOString(),
      timeframe: "tick",
      ticks,
      count: ticks.length,
      _source: "clickhouse",
    });
  } catch (e: unknown) {
    console.error("[/api/ticks] GET failed:", e);
    return NextResponse.json(
      {
        error: e instanceof Error ? e.message : "Tick query failed",
        _source: "clickhouse",
      },
      { status: 500 },
    );
  }
}

// ── POST: batch insert ticks (used by the MT5 bridge webhook) ────────────────

export async function POST(req: NextRequest) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }

  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "unknown";
  const rl = rateLimit(`post:ticks:${ip}`, 60);
  if (!rl.ok) {
    return NextResponse.json(
      {
        error: `Rate limit: max 60 requests/minute. Retry in ${Math.ceil(rl.retryAfterMs / 1000)}s.`,
      },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) },
      },
    );
  }

  try {
    const body: any = await req.json().catch(() => ({}));
    const ticks: unknown = body.ticks;

    if (!Array.isArray(ticks)) {
      return NextResponse.json(
        { error: "Missing or invalid field: ticks (must be an array)." },
        { status: 400 },
      );
    }

    // Coerce + cap the batch — a single POST from the bridge should be at
    // most a few thousand ticks; 100k is the safety ceiling.
    const BATCH_CAP = 100_000;
    const cleaned: Tick[] = ticks
      .slice(0, BATCH_CAP)
      .filter((t): t is Tick => t !== null && typeof t === "object")
      .map((t: any) => ({
        timestamp: t.timestamp ?? t.time ?? Date.now(),
        symbol: String(t.symbol ?? ""),
        bid: Number(t.bid ?? 0),
        ask: Number(t.ask ?? 0),
        last_price: Number(t.last_price ?? t.last ?? 0),
        volume: Number(t.volume ?? 0),
      }))
      .filter((t) => t.symbol.length > 0); // drop rows without a symbol

    if (cleaned.length === 0) {
      return NextResponse.json({ ok: true, inserted: 0, dropped: ticks.length });
    }

    await insertTicks(cleaned);

    return NextResponse.json({
      ok: true,
      inserted: cleaned.length,
      dropped: ticks.length - cleaned.length,
      truncated: ticks.length > BATCH_CAP,
      _source: "clickhouse",
    });
  } catch (e: unknown) {
    console.error("[/api/ticks] POST failed:", e);
    return NextResponse.json(
      {
        error: e instanceof Error ? e.message : "Tick insert failed",
        _source: "clickhouse",
      },
      { status: 500 },
    );
  }
}

// ── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Parse a date query param. Accepts:
 *   - "2026-10-01"               → 2026-10-01T00:00:00.000Z
 *   - "2026-10-01T10:00:00Z"     → as-is
 *   - epoch milliseconds as string → parsed
 * Returns null on parse failure.
 */
function parseDateParam(s: string): Date | null {
  if (!s) return null;
  // Try ISO first — Date.parse handles both date-only and full datetime.
  const t = Date.parse(s);
  if (!Number.isNaN(t)) return new Date(t);
  // Try epoch ms.
  const asNum = Number(s);
  if (!Number.isNaN(asNum) && asNum > 0) {
    return new Date(asNum);
  }
  return null;
}
