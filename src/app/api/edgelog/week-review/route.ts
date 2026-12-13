import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getWeekReview, mondayOf, weekReviewText } from "@/lib/edgelog/week-review";

export const dynamic = "force-dynamic";

// GET /api/edgelog/week-review
// This week's numbers, the short template text, and the saved week note.
// Same numbers the Telegram `weekend` message uses, so the two always agree.
export async function GET() {
  const now = new Date();
  const stats = await getWeekReview(now);
  const review = await db.weekendReview.findFirst({
    where: { weekOf: mondayOf(now) },
    orderBy: { createdAt: "asc" },
  });
  return NextResponse.json({ stats, text: weekReviewText(stats), review });
}
