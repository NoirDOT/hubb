// ── /api/quant-macro/cot-zscore ─────────────────────────────────────────────
//
// GET   → loads COT history from the DB/cache (via loadCot()) and returns the
//         full { currencies, extremes } result for every tracked currency.
//
// POST  → takes { ccy, window } and returns the Z-score for a single currency.
//         `window` is "1y" (default) or "3y".
//
// Unauthenticated GET (matches yield-curve / intermarket-ratios / social-
// sentiment). POST is also unauthenticated — it's a pure read query on cached
// COT history, no shared-state mutation.
//
// The route degrades gracefully: if loadCot() returns an empty array (all
// COT sources failed), it returns HTTP 200 with an empty payload + an `error`
// field so the UI panel can show its own retry affordance instead of crashing.

import { NextRequest, NextResponse } from "next/server";
import { loadCot } from "@/lib/quant-macro/cot";
import {
  computeCotZScores,
  getCcyZScore,
  type CotZScoreResult,
} from "@/lib/quant-macro/cot-zscore";

export const dynamic = "force-dynamic";
export const revalidate = 900; // 15 min — matches the upstream COT cache TTL

export async function GET() {
  try {
    const records = await loadCot();
    if (!records.length) {
      return NextResponse.json(
        {
          currencies: [],
          extremes: [],
          _source: "live",
          error:
            "COT history is empty — upload a CSV via /api/quant-macro/cot-upload or wait for the CFTC source to recover.",
        },
        { status: 200 }
      );
    }
    const result: CotZScoreResult = computeCotZScores(records);
    return NextResponse.json({ ...result, _source: "live" });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[/api/quant-macro/cot-zscore] GET failed:", msg);
    return NextResponse.json(
      {
        currencies: [],
        extremes: [],
        _source: "live",
        error: msg,
      },
      { status: 200 } // 200 so the panel can show the error inline
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const ccy = String(body?.ccy ?? "").toUpperCase();
    const window: "1y" | "3y" =
      body?.window === "3y" ? "3y" : "1y";

    if (!ccy) {
      return NextResponse.json(
        { error: "Missing required field: ccy" },
        { status: 400 }
      );
    }

    const records = await loadCot();
    if (!records.length) {
      return NextResponse.json(
        {
          error:
            "COT history is empty — upload a CSV via /api/quant-macro/cot-upload.",
        },
        { status: 503 }
      );
    }

    const result = getCcyZScore(records, ccy, window);
    if (!result) {
      return NextResponse.json(
        {
          error: `Currency "${ccy}" is not tracked. Tracked currencies: USD, EUR, GBP, JPY, AUD, CAD, NZD, CHF.`,
        },
        { status: 404 }
      );
    }

    return NextResponse.json({ ...result, _source: "live" });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[/api/quant-macro/cot-zscore] POST failed:", msg);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
