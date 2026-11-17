import { NextResponse } from "next/server";
import { getAllReports } from "@/lib/quant-mind/persist";
// BATCH-QMIND: sampleReports import removed — sample-data file was deleted; DB is the single source of truth.

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    // BATCH-QMIND: sample-data fallback removed — when the DB has no reports,
    // return an empty list with _source: "live" so the UI shows the real state.
    const reports = await getAllReports();
    return NextResponse.json({
      reports,
      total: reports.length,
      _source: "live",
    });
  } catch (e: unknown) {
    return NextResponse.json({
      reports: [],
      total: 0,
      _source: "live",
      error: e instanceof Error ? e.message : undefined,
    });
  }
}
