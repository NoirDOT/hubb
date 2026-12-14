import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  getWeekReview,
  mondayOf,
  weekReviewText,
  journalSummary,
  emptyWeekNote,
} from "@/lib/edgelog/week-review";

export const dynamic = "force-dynamic";

// GET /api/edgelog/week-review
// One week's numbers, the short template text, and the saved week note.
// Same numbers the Telegram `weekend` message uses, so the two always agree.
//
// ?week=YYYY-MM-DD moves the window to the week that holds that date.
// No ?week means this week (Monday 00:00 UTC to Sunday).
export async function GET(req: NextRequest) {
  const now = new Date();
  const week = req.nextUrl.searchParams.get("week");
  const anchor = week ? new Date(week) : now;
  const stats = await getWeekReview(now, week);
  const review = await db.weekendReview.findFirst({
    where: { weekOf: mondayOf(isFinite(anchor.getTime()) ? anchor : now) },
    orderBy: { createdAt: "asc" },
  });

  let journal = { trades: 0, latestOpen: null as string | null, oldestOpen: null as string | null };
  let empty: string | null = null;
  try {
    journal = await journalSummary();
    const note = emptyWeekNote(stats, journal);
    empty = note || null;
  } catch {
    // leave the journal line out — the numbers above still show
  }

  return NextResponse.json({ stats, text: weekReviewText(stats), review, journal, empty });
}
