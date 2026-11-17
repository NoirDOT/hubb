// ─── /api/fractal/v8-backtest-lab ────────────────────────────────────────────
//
// GET — return the V8 strategy catalog with file URLs + headline metrics
// parsed from the summary JSON files.
//
// Query params:
//   ?strategy=<id>  — return a single strategy's full detail
//   ?include=v15    — also include the V15 methodology extras (Hurst, FKL, etc.)

import { NextRequest, NextResponse } from "next/server";
import {
  getV8Catalog,
  getV8Strategy,
  getV15MethodologyExtras,
  getV8DashboardHtmlUrl,
  getV21Snapshot,
} from "@/lib/fractal/v8-gallery";

export const dynamic = "force-dynamic";
export const revalidate = 3600; // static catalog — cache for an hour

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const strategyId = url.searchParams.get("strategy");
  const include = url.searchParams.get("include");

  try {
    if (strategyId) {
      const strategy = getV8Strategy(strategyId);
      if (!strategy) {
        return NextResponse.json(
          { error: `Unknown strategy: ${strategyId}` },
          { status: 404 }
        );
      }
      return NextResponse.json({ strategy });
    }

    const catalog = getV8Catalog();
    const dashboardHtml = getV8DashboardHtmlUrl();
    const v21Snapshot = getV21Snapshot();
    const v15Extras = include === "v15" ? getV15MethodologyExtras() : undefined;

    return NextResponse.json({
      strategies: catalog,
      dashboard_html: dashboardHtml,
      v21_snapshot: v21Snapshot,
      v15_methodology: v15Extras,
    });
  } catch (e) {
    return NextResponse.json(
      { error: (e as Error)?.message ?? String(e) },
      { status: 500 }
    );
  }
}

