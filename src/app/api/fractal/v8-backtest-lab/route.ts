import { NextResponse } from "next/server";
import {
  getV15MethodologyExtras,
  getV21Snapshot,
  getV8Catalog,
  getV8DashboardHtmlUrl,
} from "@/lib/fractal/v8-gallery";

export const dynamic = "force-dynamic";

/**
 * GET /api/fractal/v8-backtest-lab?include=v15
 * Static V8 catalog (src/lib/fractal/v8-gallery.ts) in the shape
 * V8BacktestLabPage expects: strategies + dashboard + v21 snapshot urls.
 */
export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const include = (url.searchParams.get("include") || "").split(",").map((s) => s.trim());
    return NextResponse.json({
      strategies: getV8Catalog(),
      dashboard_html: getV8DashboardHtmlUrl(),
      v21_snapshot: getV21Snapshot(),
      ...(include.includes("v15") ? { v15_methodology: getV15MethodologyExtras() } : {}),
    });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}
