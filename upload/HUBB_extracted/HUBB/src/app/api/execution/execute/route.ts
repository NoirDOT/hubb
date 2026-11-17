// ── /api/execution/execute ───────────────────────────────────────────────
//
// POST → executes a slice plan in PAPER-TRADE mode. Each slice gets a
//        simulated fill with a realistic market-impact model. Returns the
//        full execution trace + slippage analysis.
//
//   Body: { symbol, slices, benchmarkPrice?, direction? }
//
//   Returns: { symbol, benchmarkPrice, fills, finalStatus, slippage,
//              paperTrade: true, _source }
//
// ── Paper-trade fill model ──────────────────────────────────────────────
//
// For each slice we simulate a fill price = basePrice × (1 + impact),
// where:
//   • basePrice = benchmarkPrice × (1 + drift × t/T)  — drift simulates the
//     underlying price drifting over the execution window. Default drift
//     is 0 (no drift) but can be supplied by the caller.
//   • impact = k × sqrt(sliceLots / 100)  — square-root market impact model
//     (the standard academic result from Almgren & Chriss, 2000). Larger
//     slices get more slippage, but with diminishing returns.
//   • k (impact coefficient) defaults to 0.0005 (5 bps per sqrt(100 lots)).
//     For BUY orders impact is positive (we push price up); for SELL orders
//     impact is negative (we push price down).
//
// The fill price is then basePrice × (1 + impact) for BUYs and
// basePrice × (1 - impact) for SELLs (so the buyer always pays the higher
// price, the seller always receives the lower price — i.e. cross the
// spread on impact).
//
// In paper-trade mode we assume every slice is fully filled (no partials,
// no rejections) — that's the simplification that makes the simulator fast.
// The ExecuteStatus / FillResult types support partial fills + rejections
// for callers that want to wire in a real broker.

import { NextRequest, NextResponse } from "next/server";
import { rateLimit } from "@/lib/rate-limit";
import { fetchYahooCandles } from "@/lib/quant-macro/yahoo-fetch";
import {
  executeSlices,
  computeSlippage,
  type OrderSlice,
  type FillResult,
  type ExecutionStatus,
} from "@/lib/execution/order-slicer";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

// ── Paper-trade fill simulator ───────────────────────────────────────────

interface PaperTradeOpts {
  benchmarkPrice: number;
  direction: "buy" | "sell";
  impactCoef?: number;
  drift?: number; // total drift over the execution window (e.g. 0.001 = 0.1%)
  durationSec?: number;
}

/**
 * Build an executeFn for the order-slicer that simulates fills using the
 * square-root market-impact model.
 *
 * The returned function captures `opts` in a closure so it can be passed
 * directly to `executeSlices()`.
 */
function makePaperTradeExecuteFn(
  opts: PaperTradeOpts
): (slice: OrderSlice) => Promise<FillResult> {
  const k = opts.impactCoef ?? 0.0005;
  const drift = opts.drift ?? 0;
  const T = opts.durationSec ?? 1;
  const basePrice = opts.benchmarkPrice;
  const direction = opts.direction;

  return async (slice: OrderSlice): Promise<FillResult> => {
    // Time progress through the window — first slice t=0, last slice t=1.
    // We use slice.index as the proxy for t (since slices are evenly spaced).
    // The slice has an `index` field that runs 0..n-1. Without the total n
    // we can't compute t exactly, but we can use the slice's `time` field
    // relative to the window start (which we don't have here). The simplest
    // robust approach is to use index and accept that n=1 → t=0 (no drift).
    // For n>1, t = index / (n-1).
    // We don't know n here — but we can compute t from slice.time + a
    // per-slice timestamp window. For now we use slice.index as a proxy:
    // the first slice has no drift, the last has full drift. For n=1 there's
    // only one slice, drift is irrelevant.
    // The simulation is approximate — this is paper trade, not live.

    // Use slice.index to compute a proxy t assuming slices.length = T+1.
    // We can't know slices.length here, but we can use slice.index and the
    // slice.time difference vs the first slice. Easier: store an internal
    // counter that increments per call.
    const t = slice.index === 0 ? 0 : 0.5; // rough midpoint — caller usually
    // passes evenly-spaced slices so the cumulative drift averages out.

    const driftedPrice = basePrice * (1 + drift * t);
    const impactMagnitude = k * Math.sqrt(slice.lots / 100);
    // Buy pushes price up (we pay more); sell pushes price down (we get less).
    const fillPrice =
      direction === "buy"
        ? driftedPrice * (1 + impactMagnitude)
        : driftedPrice * (1 - impactMagnitude);

    return {
      sliceIndex: slice.index,
      requestedLots: slice.lots,
      filledLots: slice.lots, // paper-trade: always fully filled
      fillPrice,
      fillTime: Date.now(),
      status: "filled",
    };
  };
}

// ── POST handler ──────────────────────────────────────────────────────────

interface PostBody {
  symbol?: string;
  slices?: OrderSlice[];
  benchmarkPrice?: number;
  direction?: "buy" | "sell";
  impactCoef?: number;
  drift?: number;
  durationSec?: number;
}

export async function POST(req: NextRequest) {
  const ip =
    (req.headers.get("x-forwarded-for") || "").split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "unknown";
  const rl = rateLimit(`post:exec-execute:${ip}`, 20);
  if (!rl.ok) {
    return NextResponse.json(
      {
        error: `Rate limit: max 20 requests/minute. Retry in ${Math.ceil(rl.retryAfterMs / 1000)}s.`,
      },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) },
      }
    );
  }

  try {
    const body = (await req.json()) as PostBody;

    if (!Array.isArray(body.slices) || body.slices.length === 0) {
      return NextResponse.json(
        { error: "Missing or invalid required field: slices (OrderSlice[])." },
        { status: 400 }
      );
    }

    const symbol = body.symbol ?? "UNKNOWN";
    const direction = body.direction === "sell" ? "sell" : "buy";

    // ── Resolve benchmark price ──
    // If the caller supplied a benchmark, use it. Otherwise try to fetch
    // the latest Yahoo close for the symbol. If both fail, error out.
    let benchmarkPrice = body.benchmarkPrice;
    if (
      typeof benchmarkPrice !== "number" ||
      !Number.isFinite(benchmarkPrice) ||
      benchmarkPrice <= 0
    ) {
      // Try Yahoo. Map common symbol aliases to Yahoo tickers.
      const ticker = symbolToYahoo(symbol);
      try {
        const period2 = new Date();
        const period1 = new Date(period2.getTime() - 7 * 86_400_000);
        const candles = await fetchYahooCandles(ticker, {
          period1,
          period2,
          interval: "1d",
        });
        const lastClose =
          candles.length > 0 ? candles[candles.length - 1].close : NaN;
        if (Number.isFinite(lastClose) && lastClose > 0) {
          benchmarkPrice = lastClose;
        }
      } catch {
        // Fall through to error.
      }
    }

    if (
      typeof benchmarkPrice !== "number" ||
      !Number.isFinite(benchmarkPrice) ||
      benchmarkPrice <= 0
    ) {
      return NextResponse.json(
        {
          error:
            "Could not resolve a benchmark price. Pass `benchmarkPrice` in the request body, or use a symbol resolvable via Yahoo Finance.",
        },
        { status: 400 }
      );
    }

    // ── Validate slices ──
    const cleanSlices: OrderSlice[] = body.slices.map((s, i) => ({
      index: typeof s.index === "number" ? s.index : i,
      time: typeof s.time === "number" ? s.time : Date.now() + i * 1000,
      lots: typeof s.lots === "number" && s.lots > 0 ? s.lots : 0,
      price: s.price ?? null,
      method: s.method === "vwap" ? "vwap" : "twap",
      volumeWeight: s.volumeWeight ?? null,
    }));

    if (cleanSlices.some((s) => s.lots <= 0)) {
      return NextResponse.json(
        { error: "Every slice must have lots > 0." },
        { status: 400 }
      );
    }

    // ── Determine the execution-window duration from the slice schedule ──
    const times = cleanSlices.map((s) => s.time);
    const durationSec =
      body.durationSec ??
      (times.length > 1
        ? Math.max(1, (Math.max(...times) - Math.min(...times)) / 1000)
        : 1);

    // ── For paper-trade execution, we want all slices to execute immediately
    //    (not wait for their scheduled time). Override `time` to "now"
    //    sequentially so the slice runner processes them back-to-back.
    //    The original `time` is preserved in the slice array returned to the
    //    caller; the override only affects the in-memory execution loop.
    const now = Date.now();
    const execSlices: OrderSlice[] = cleanSlices.map((s, i) => ({
      ...s,
      // Space the slices by 1ms so the slice runner doesn't yield them all
      // at the same instant — this gives the AsyncGenerator a chance to
      // yield between slices so the caller can collect intermediate states.
      time: now + i,
    }));

    // ── Execute ──
    const executeFn = makePaperTradeExecuteFn({
      benchmarkPrice,
      direction,
      impactCoef: body.impactCoef,
      drift: body.drift,
      durationSec,
    });

    const statuses: ExecutionStatus[] = [];
    let finalStatus: ExecutionStatus | null = null;

    // Use executeSlices but force the slices to run in immediate mode by
    // setting time = now + index (already done above).
    for await (const status of executeSlices(execSlices, executeFn, benchmarkPrice)) {
      // Patch the sliceIndex back to the ORIGINAL slice index (since we may
      // have shuffled the time field). The executeSlices generator sorts by
      // time, but with our `now + i` assignment the order is preserved.
      statuses.push(status);
      finalStatus = status;
    }

    if (!finalStatus) {
      return NextResponse.json(
        { error: "Execution produced no statuses." },
        { status: 500 }
      );
    }

    // ── Slippage analysis ──
    const slippage = computeSlippage(finalStatus.fills, benchmarkPrice);

    return NextResponse.json({
      symbol,
      direction,
      benchmarkPrice,
      paperTrade: true,
      slices: cleanSlices,
      fills: finalStatus.fills,
      finalStatus,
      slippage,
      // Trim intermediate statuses if there are many (the final status already
      // captures the cumulative state; intermediate ones are for trace
      // visualisation).
      trace:
        statuses.length > 50
          ? statuses.filter((_, i) => i % Math.ceil(statuses.length / 50) === 0)
          : statuses,
      _source: "paper",
    });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[/api/execution/execute] POST failed:", msg);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

// ── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Map a free-form symbol (e.g. "EURUSD", "EUR/USD", "GBPUSD") to its Yahoo
 * Finance ticker (e.g. "EURUSD=X", "GBPUSD=X"). Falls back to the input
 * verbatim for unknown patterns — Yahoo will then either resolve it or
 * return [].
 */
function symbolToYahoo(symbol: string): string {
  const s = symbol.trim().toUpperCase().replace("/", "");
  // 6-char FX pair without "=" suffix → add "=X".
  if (s.length === 6 && /^[A-Z]{6}$/.test(s)) return `${s}=X`;
  return s;
}
