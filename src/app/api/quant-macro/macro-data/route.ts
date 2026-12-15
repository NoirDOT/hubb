import { NextResponse } from "next/server";
import { getMacroSnapshot } from "@/lib/quant-macro/persist";
import bundledSnapshot from "@/data/macro_last_live.json";

export const dynamic = "force-dynamic";

// Live-data only: serve the DB pipeline snapshot, or the bundled capture
// of a real pipeline run (labelled "snapshot", never "live"). NEVER
// fabricate sample data on a GET — if nothing real exists yet, say so and
// let the daily refresh cron / POST /run-macro produce the first snapshot.

export async function GET() {
  try {
    const snapshot = await getMacroSnapshot();

    if (snapshot) {
      return NextResponse.json({ ...snapshot, _source: snapshot._source || "live" });
    }

    // No DB row yet: serve the bundled real capture if present. It is
    // labelled "snapshot" (not "live") because its timestamp is older.
    const bundled = bundledSnapshot as { timestamp?: string } | null;
    if (bundled && typeof bundled.timestamp === "string") {
      return NextResponse.json({
        ...bundled,
        _source: "snapshot",
        _generatedAt: bundled.timestamp,
      });
    }

    return NextResponse.json(
      {
        error:
          "No macro snapshot available yet — the daily refresh cron or POST /api/quant-macro/run-macro will produce the first real one.",
        _source: "error",
        _empty: true,
      },
      { status: 503 },
    );
  } catch (e: unknown) {
    return NextResponse.json(
      {
        error: e instanceof Error ? e.message : String(e),
        _source: "error",
        _empty: true,
      },
      { status: 500 },
    );
  }
}
