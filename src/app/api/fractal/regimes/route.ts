// ─── /api/fractal/regimes ────────────────────────────────────────────────────
//
// GET  — return the cached fractal regime snapshot (10 min TTL, ~instant).
// POST — force a live recompute: fetch bars for 8 assets, fit Markov per asset,
//        classify regimes, compute dynamic Kelly. Takes ~5-15s depending on
//        Yahoo's response time + the EM convergence per asset.
//
// Both return the same RegimeSnapshot shape.

import { NextRequest, NextResponse } from "next/server";
import {
  computeRegimeSnapshot,
  getCachedSnapshot,
  type RiskProfile,
} from "@/lib/fractal/regimes";

export const dynamic = "force-dynamic";
export const maxDuration = 120; // 2 min — Yahoo fetch + 8× Markov EM

const VALID_PROFILES: RiskProfile[] = ["conservative", "moderate", "aggressive"];

function parseProfile(s: string | null): RiskProfile {
  if (s && VALID_PROFILES.includes(s as RiskProfile)) return s as RiskProfile;
  return "moderate";
}

// GET — cached snapshot (instant)
export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const profile = parseProfile(url.searchParams.get("profile"));
  const force = url.searchParams.get("force") === "1";

  // If the user explicitly asks for force-refresh on a GET, do it.
  // Otherwise: return cached if available; if not cached, compute fresh.
  if (force) {
    try {
      const snapshot = await computeRegimeSnapshot(profile, true);
      return NextResponse.json(snapshot);
    } catch (e) {
      return NextResponse.json(
        { error: (e as Error)?.message ?? String(e) },
        { status: 500 }
      );
    }
  }

  const cached = getCachedSnapshot();
  if (cached) {
    return NextResponse.json(cached);
  }

  // No cache — compute fresh (slower but only first hit per 10min)
  try {
    const snapshot = await computeRegimeSnapshot(profile, true);
    return NextResponse.json(snapshot);
  } catch (e) {
    return NextResponse.json(
      { error: (e as Error)?.message ?? String(e) },
      { status: 500 }
    );
  }
}

// POST — force live recompute (caller wants fresh data NOW)
export async function POST(req: NextRequest) {
  let body: { profile?: string } = {};
  try {
    body = await req.json().catch(() => ({}));
  } catch {
    // body stays default
  }
  const profile = parseProfile(body.profile ?? null);

  try {
    const snapshot = await computeRegimeSnapshot(profile, true);
    return NextResponse.json(snapshot);
  } catch (e) {
    const msg = (e as Error)?.message ?? String(e);
    console.error("[/api/fractal/regimes] POST failed:", msg);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

