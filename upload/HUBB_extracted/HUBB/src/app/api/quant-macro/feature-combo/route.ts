import { NextResponse } from "next/server";
import { getFeatureComboResults } from "@/lib/quant-macro/backtest-persist";

export const dynamic = "force-dynamic";

// BATCH-QMACRO fix:
//   • Removed `triggerIfStale("feature-combo", ...)` — anonymous visitors
//     could trigger a 5-min combo backtest (which itself calls the Python
//     service or the TS fallback) just by hitting GET /feature-combo when
//     no results existed. The combo backtest should only run via the
//     authenticated POST /api/quant-macro/run-combo endpoint.
//   • Removed the `sampleComboData` sample-JSON fallback. The DB is the
//     single source of truth — empty DB → 404 with a clear message.

export async function GET() {
  try {
    const results = await getFeatureComboResults();
    if (!results) {
      return NextResponse.json(
        {
          error:
            "No combo backtest results in DB. Run the combo backtest first (POST /api/quant-macro/run-combo — requires admin).",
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
