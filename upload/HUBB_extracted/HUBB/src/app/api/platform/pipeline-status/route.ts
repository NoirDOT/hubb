/**
 * GET /api/platform/pipeline-status
 *
 * Returns the in-memory pipeline-status tracker from auto-run.ts.
 * The Hub UI uses this to render real last-run timestamps (instead of
 * hardcoded "2h ago" strings) for the Macro, AI Briefing, ICT Scanner,
 * Mind Pipeline, Feature Edge, and Feature Combo pipelines.
 *
 * Each entry includes:
 *   - id           pipeline identifier
 *   - label        human-readable label
 *   - running      true if currently in-flight
 *   - lastStartedAt  ISO timestamp of last trigger
 *   - lastFinishedAt ISO timestamp of last completion (success or fail)
 *   - lastStatus    "success" | "failed" | "unknown"
 *   - lastError     error message if lastStatus === "failed"
 *   - lastDataSource e.g. "live" or "sample"
 *
 * This endpoint is read-only and side-effect-free - safe to poll every 30s
 * from the Hub UI.
 */
import { NextResponse } from "next/server";
import { getPipelineStatus } from "@/lib/auto-run";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const pipelines = getPipelineStatus();
    return NextResponse.json({
      pipelines,
      generatedAt: new Date().toISOString(),
    });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: (e instanceof Error ? e.message : "Failed to fetch pipeline status"), pipelines: [] },
      { status: 500 }
    );
  }
}
