import { NextResponse } from "next/server";
import { aggregateBriefingsByVariant } from "@/lib/quant-macro/ai-briefing-persist";

export const dynamic = "force-dynamic";

// GET /api/quant-macro/ai-brief/variants
//   → returns per-variant aggregations of every persisted briefing, used by
//     the A/B Variants page to render the bottom "performance over time"
//     table + the avg-rating bar chart + the "best variant so far" callout.
//
// Each row: {
//   promptVariant: string,
//   count: number,
//   ratedCount: number,
//   avgUserRating: number | null,        // 1-5 scale, rounded to 2dp
//   avgRegimeConfidence: number | null,  // 0-100, rounded to 2dp
//   avgSetupsExtracted: number | null,   // rounded to 2dp
// }
export async function GET() {
  try {
    const rows = await aggregateBriefingsByVariant();
    return NextResponse.json({ items: rows });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: (e instanceof Error ? e.message : "failed to aggregate variants"), items: [] },
      { status: 500 }
    );
  }
}
