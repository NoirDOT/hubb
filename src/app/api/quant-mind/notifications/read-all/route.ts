import { NextResponse } from "next/server";
import { markAllRead } from "@/lib/quant-mind/notifications";

export const dynamic = "force-dynamic";

/** POST /api/quant-mind/notifications/read-all — returns { updated: count }. */
export async function POST() {
  const updated = await markAllRead();
  return NextResponse.json({ updated });
}
