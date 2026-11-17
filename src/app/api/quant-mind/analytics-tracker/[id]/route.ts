// ─── /api/quant-mind/analytics-tracker/[id] ───────────────────────────────
//
// DELETE → closes a trade by id (sets status="closed", exitTime=now).

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { ICTAnalyticsTracker } from "@/lib/quant-mind/analytics-tracker";

export const dynamic = "force-dynamic";

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  const { id } = await params;
  if (!id) {
    return NextResponse.json(
      { ok: false, error: "id is required" },
      { status: 400 }
    );
  }
  const result = await ICTAnalyticsTracker.closeTrade(id);
  if (!result.ok) {
    return NextResponse.json(
      { ok: false, error: `Failed to close trade ${id}` },
      { status: 404 }
    );
  }
  return NextResponse.json({ ok: true, id, status: "closed" });
}
