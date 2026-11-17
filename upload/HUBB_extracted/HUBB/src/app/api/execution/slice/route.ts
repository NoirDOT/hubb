// ── /api/execution/slice ──────────────────────────────────────────────────
//
// POST → generates a TWAP or VWAP slice plan WITHOUT executing it. Used by
//        the UI to preview the schedule before kicking off execution.
//
//   Body: { symbol, totalLots, method, duration, slices, vwapProfile?, startTime? }
//
//   Returns: { symbol, slices, summary, _source }
//     • summary: { totalLots, slices, method, duration, startISO, endISO,
//                  minLot, maxLot, meanLot }
//
// Unauthenticated POST — pure math, no DB writes. Rate-limited at 30/min per
// IP (the route is cheap but we don't want a runaway loop hammering it).

import { NextRequest, NextResponse } from "next/server";
import { rateLimit } from "@/lib/rate-limit";
import {
  generateTWSlices,
  generateVWAPSlices,
  type SliceConfig,
  type OrderSlice,
} from "@/lib/execution/order-slicer";

export const dynamic = "force-dynamic";
export const maxDuration = 15;

// ── POST handler ──────────────────────────────────────────────────────────

interface PostBody {
  symbol?: string;
  totalLots?: number;
  method?: "twap" | "vwap";
  duration?: number;
  slices?: number;
  vwapProfile?: number[];
  startTime?: number;
}

export async function POST(req: NextRequest) {
  // Rate-limit.
  const ip =
    (req.headers.get("x-forwarded-for") || "").split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "unknown";
  const rl = rateLimit(`post:exec-slice:${ip}`, 30);
  if (!rl.ok) {
    return NextResponse.json(
      {
        error: `Rate limit: max 30 requests/minute. Retry in ${Math.ceil(rl.retryAfterMs / 1000)}s.`,
      },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) },
      }
    );
  }

  try {
    const body = (await req.json()) as PostBody;

    // ── Validate required fields ──
    if (typeof body.totalLots !== "number" || body.totalLots <= 0) {
      return NextResponse.json(
        { error: "Missing or invalid required field: totalLots (number > 0)." },
        { status: 400 }
      );
    }
    if (typeof body.duration !== "number" || body.duration <= 0) {
      return NextResponse.json(
        { error: "Missing or invalid required field: duration (seconds > 0)." },
        { status: 400 }
      );
    }
    if (typeof body.slices !== "number" || body.slices < 1) {
      return NextResponse.json(
        { error: "Missing or invalid required field: slices (integer ≥ 1)." },
        { status: 400 }
      );
    }

    const method = body.method === "vwap" ? "vwap" : "twap";

    const config: SliceConfig = {
      totalLots: body.totalLots,
      duration: body.duration,
      slices: Math.floor(body.slices),
      method,
      vwapProfile: body.vwapProfile,
      startTime: typeof body.startTime === "number" ? body.startTime : Date.now(),
    };

    let slices: OrderSlice[];
    try {
      slices = method === "vwap" ? generateVWAPSlices(config) : generateTWSlices(config);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return NextResponse.json({ error: msg }, { status: 400 });
    }

    // ── Summary stats ──
    const lots = slices.map((s) => s.lots);
    const totalLotsActual = lots.reduce((s, l) => s + l, 0);
    const minLot = lots.length > 0 ? Math.min(...lots) : 0;
    const maxLot = lots.length > 0 ? Math.max(...lots) : 0;
    const meanLot = lots.length > 0 ? totalLotsActual / lots.length : 0;

    const startISO = slices.length > 0 ? new Date(slices[0].time).toISOString() : null;
    const endISO =
      slices.length > 0 ? new Date(slices[slices.length - 1].time).toISOString() : null;

    return NextResponse.json({
      symbol: body.symbol ?? "UNKNOWN",
      slices,
      summary: {
        totalLots: totalLotsActual,
        slices: slices.length,
        method,
        duration: body.duration,
        startISO,
        endISO,
        minLot,
        maxLot,
        meanLot,
        vwapProfileProvided: Array.isArray(body.vwapProfile),
      },
      _source: "computed",
    });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[/api/execution/slice] POST failed:", msg);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
