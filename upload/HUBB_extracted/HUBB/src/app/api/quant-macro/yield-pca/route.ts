// ── /api/quant-macro/yield-pca ──────────────────────────────────────────────
//
// GET → loads the 4 Treasury tenor series (DGS2, DGS5, DGS10, DGS30) from
//       FRED (cached for 24h via QmFredCache) and runs the from-scratch PCA
//       decomposeYieldCurve() to produce the level / slope / curvature
//       components, the current regime classification, and the per-date
//       component history.
//
// Query params (optional):
//   • months=24 — observation window (default 24 months, max 60).
//
// Unauthenticated GET — matches the existing yield-curve / intermarket-ratios
// GET routes. The PCA runs in <1ms on 4×500-sized matrices so no rate-limit
// is needed; the only cost is the FRED fetch (cached at 24h per-series).

import { NextRequest, NextResponse } from "next/server";
import { fetchFredSeries } from "@/lib/quant-macro/fred";
import { decomposeYieldCurve, type YieldData } from "@/lib/quant-macro/yield-pca";

export const dynamic = "force-dynamic";
export const revalidate = 900; // 15 min — FRED itself caches 24h

const TENORS = [
  { seriesId: "DGS2", key: "y2" as const },
  { seriesId: "DGS5", key: "y5" as const },
  { seriesId: "DGS10", key: "y10" as const },
  { seriesId: "DGS30", key: "y30" as const },
];

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const months = Math.min(Math.max(parseInt(sp.get("months") || "24", 10) || 24, 6), 60);

  const fredKey = process.env.FRED_API_KEY;
  if (!fredKey) {
    return NextResponse.json({
      components: [],
      classification: "FRED_API_KEY missing",
      currentValues: { level: 0, slope: 0, curvature: 0 },
      history: [],
      _source: "live",
      keyMissing: true,
      error:
        "FRED_API_KEY environment variable is not set. Yield PCA cannot be computed.",
    });
  }

  try {
    // Compute observation_start: N months ago.
    const start = new Date();
    start.setMonth(start.getMonth() - months);
    const observationStart = start.toISOString().slice(0, 10);

    // Fetch all 4 series in parallel (each goes through the 24h Prisma cache).
    const seriesResults = await Promise.all(
      TENORS.map((t) =>
        fetchFredSeries(t.seriesId, { observationStart }).then((obs) => ({
          key: t.key,
          obs,
        }))
      )
    );

    // Build a date → { y2, y5, y10, y30 } map (inner join across all 4).
    const byDate = new Map<string, YieldData>();
    for (const { key, obs } of seriesResults) {
      for (const o of obs) {
        if (!Number.isFinite(o.value)) continue;
        const existing = byDate.get(o.date);
        if (existing) {
          (existing as any)[key] = o.value;
        } else {
          const partial: Record<string, string | number> = { date: o.date };
          partial[key] = o.value;
          byDate.set(o.date, partial as unknown as YieldData);
        }
      }
    }

    // Keep only rows where all 4 tenors are present (inner join).
    const yields: YieldData[] = Array.from(byDate.values())
      .filter((y) =>
        Number.isFinite((y as any).y2) &&
        Number.isFinite((y as any).y5) &&
        Number.isFinite((y as any).y10) &&
        Number.isFinite((y as any).y30)
      )
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

    if (yields.length < 5) {
      return NextResponse.json({
        components: [],
        classification: "insufficient data",
        currentValues: { level: 0, slope: 0, curvature: 0 },
        history: [],
        _source: "live",
        error:
          yields.length === 0
            ? "No FRED yield data available — check FRED_API_KEY or try again later."
            : `Only ${yields.length} aligned observation(s) across all 4 tenors — PCA needs ≥5.`,
      });
    }

    const result = decomposeYieldCurve(yields);
    return NextResponse.json({ ...result, _source: "live" });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[/api/quant-macro/yield-pca] GET failed:", msg);
    return NextResponse.json(
      {
        components: [],
        classification: "error",
        currentValues: { level: 0, slope: 0, curvature: 0 },
        history: [],
        _source: "live",
        error: msg,
      },
      { status: 200 } // 200 so the panel can show the error inline
    );
  }
}
