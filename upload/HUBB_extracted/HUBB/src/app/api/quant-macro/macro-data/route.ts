import { NextResponse } from "next/server";
import { getMacroSnapshot } from "@/lib/quant-macro/persist";

export const dynamic = "force-dynamic";

// BATCH-QMACRO fix:
//   • Removed `triggerIfStale("macro", ...)` — anonymous visitors could
//     trigger a 2-min full macro pipeline run (FRED + Yahoo + ForexFactory +
//     4 RSS feeds) just by hitting GET /macro-data when no snapshot existed
//     or the latest was >4h old. The pipeline should only run via the
//     authenticated POST /api/quant-macro/run-macro endpoint or via the
//     scheduler (refresh_macro job).
//   • Removed the `sampleMacroData` sample-JSON fallback. The DB is the
//     single source of truth — empty DB → 404 with a clear message.

export async function GET() {
  try {
    const snapshot = await getMacroSnapshot();
    if (!snapshot) {
      // No snapshot in DB — return 404 with a helpful message. The UI
      // shows an empty state with a "Run Macro Pipeline" button.
      return NextResponse.json(
        {
          error:
            "No macro snapshot in DB. Run the macro pipeline first (POST /api/quant-macro/run-macro or the Refresh Macro scheduler job).",
          _source: "live",
          _empty: true,
        },
        { status: 404 }
      );
    }
    return NextResponse.json({ ...snapshot, _source: "live" });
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
