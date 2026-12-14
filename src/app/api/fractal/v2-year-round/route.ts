import { NextResponse } from "next/server";
import { getV2YearRoundCatalog } from "@/lib/fractal/v2-year-round-gallery";

export const dynamic = "force-dynamic";

/** GET /api/fractal/v2-year-round — static V2 year-round catalog. */
export async function GET() {
  try {
    return NextResponse.json(getV2YearRoundCatalog());
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}
