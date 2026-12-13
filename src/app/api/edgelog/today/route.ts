import { NextResponse } from "next/server";
import { getTodayStatus } from "@/lib/edgelog/today-status";

export const dynamic = "force-dynamic";

// GET /api/edgelog/today — risk taken today, loss taken today, ready score,
// bias. The same numbers the bot uses, so the site and the bot agree.
export async function GET() {
  return NextResponse.json(await getTodayStatus());
}
