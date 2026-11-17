import { NextResponse } from "next/server";
import { getFeatureEdgeResults } from "@/lib/quant-macro/backtest-persist";

export const dynamic = "force-dynamic";

// BATCH-QMACRO fix:
//   • Removed `triggerIfStale("feature-edge", ...)` — anonymous visitors
//     could trigger a 5-min edge backtest just by hitting GET /feature-edge
//     when no results existed. The edge backtest should only run via the
//     authenticated POST /api/quant-macro/run-edge endpoint.
//   • Removed the `sampleEdgeData` sample-JSON fallback. The DB is the
//     single source of truth — empty DB → 404 with a clear message.

export async function GET() {
  try {
    const results = await getFeatureEdgeResults();
    if (!results) {
      return NextResponse.json(
        {
          error:
            "No edge backtest results in DB. Run the edge backtest first (POST /api/quant-macro/run-edge — requires admin).",
          _source: "live",
          _empty: true,
        },
        { status: 404 }
      );
    }
    return NextResponse.json({ ...results, _source: "live" });
  } catch (e: unknown) {
    return NextResponse.json(
      {
        error: e instanceof Error ? e.message : String(e),
        _source: "live",
        _empty: true,
      },
      { status: 500 }
    );
  }
}
