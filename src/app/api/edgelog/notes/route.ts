import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  const notes = await db.note.findMany({
    orderBy: { createdAt: "desc" },
  });
  return NextResponse.json(notes);
}

export async function POST(req: NextRequest) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  const body = await req.json();
  const note = await db.note.create({
    data: {
      title: body.title,
      content: body.content,
      noteType: body.noteType || "general",
    },
  });
  return NextResponse.json(note);
}

export async function PATCH(req: NextRequest) {
  // Security: requireAdmin — caught in AUDIT-EDGELOG. Previously unauthenticated,
  // so any anonymous user could edit notes by ID.
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  const body = await req.json();
  const { id, ...data } = body;
  // Whitelist allowed fields — mass-assignment defense. Without this, a caller
  // could overwrite `createdAt` or other protected fields.
  const allowed: Record<string, unknown> = {};
  if (typeof data.title === "string") allowed.title = data.title;
  if (typeof data.content === "string") allowed.content = data.content;
  if (typeof data.noteType === "string") allowed.noteType = data.noteType;
  try {
    const note = await db.note.update({
      where: { id },
      data: allowed,
    });
    return NextResponse.json(note);
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: `Failed to update note: ${msg}` }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  // Security: requireAdmin — caught in AUDIT-EDGELOG. Previously unauthenticated.
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  const sp = req.nextUrl.searchParams;
  const id = sp.get("id");
  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });
  try {
    await db.note.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: `Failed to delete note: ${msg}` }, { status: 500 });
  }
}
