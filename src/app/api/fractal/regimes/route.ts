import { NextResponse } from "next/server";
import { clearCachedSnapshot, computeRegimeSnapshot, type RiskProfile } from "@/lib/fractal/regimes";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const PROFILES: RiskProfile[] = ["conservative", "moderate", "aggressive"];

/**
 * GET /api/fractal/regimes?profile=moderate&force=1
 * Live 2-state Markov regime snapshot for the 8 fractal assets
 * (src/lib/fractal/regimes.ts — Yahoo bars, 10-min cache).
 */
export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const rawProfile = url.searchParams.get("profile") || "moderate";
    const profile: RiskProfile = (PROFILES as string[]).includes(rawProfile)
      ? (rawProfile as RiskProfile)
      : "moderate";
    if (url.searchParams.get("force") === "1") clearCachedSnapshot();
    const snapshot = await computeRegimeSnapshot(profile, url.searchParams.get("force") === "1");
    return NextResponse.json(snapshot);
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}
