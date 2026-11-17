import { NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { getBriefing, updateBriefingRating } from "@/lib/quant-macro/ai-briefing-persist";

export const dynamic = "force-dynamic";

// GET /api/quant-macro/ai-brief/[id]  — full briefing record
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const record = await getBriefing(id);
    if (!record) {
      return NextResponse.json(
        { error: "briefing not found" },
        { status: 404 }
      );
    }
    return NextResponse.json(record);
  } catch (e: unknown) {
    return NextResponse.json(
      { error: (e instanceof Error ? e.message : "failed to load briefing") },
      { status: 500 }
    );
  }
}

// PATCH /api/quant-macro/ai-brief/[id]
//   body: { rating?: number|null, notes?: string|null }
//   → updates feedback columns (forward-compat for the learning loop)
export async function PATCH(
  req: Request,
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
  try {
    const { id } = await params;
    const body = await req.json().catch(() => ({} as any));
    const rating =
      body.rating === null || body.rating === undefined
        ? null
        : Math.max(1, Math.min(5, Number(body.rating) || 0));
    const notes =
      body.notes === null || body.notes === undefined
        ? undefined
        : String(body.notes);

    await updateBriefingRating(id, rating, notes);
    return NextResponse.json({ ok: true, id, rating, notes });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: (e instanceof Error ? e.message : "failed to update briefing") },
      { status: 500 }
    );
  }
}
