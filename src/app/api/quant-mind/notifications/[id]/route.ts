import { NextRequest, NextResponse } from "next/server";
import {
  markRead,
  deleteNotification,
} from "@/lib/quant-mind/notifications";

export const dynamic = "force-dynamic";

/** PATCH /api/quant-mind/notifications/:id  body { read: true } */
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  let body: { read?: unknown } = {};
  try {
    body = (await req.json()) as { read?: unknown };
  } catch {
    body = {};
  }
  if (body.read === true) {
    await markRead(id);
    return NextResponse.json({ ok: true, id });
  }
  return NextResponse.json(
    { ok: false, error: "Only { read: true } is supported" },
    { status: 400 },
  );
}

/** DELETE /api/quant-mind/notifications/:id */
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  await deleteNotification(id);
  return NextResponse.json({ ok: true, id });
}
