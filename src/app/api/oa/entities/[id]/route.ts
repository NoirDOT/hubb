import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextRequest, NextResponse } from 'next/server';
import { getEntity, updateEntity, deleteEntity } from '@/lib/entities';
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const data = await getEntity(id);
  if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json(data);
}
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  const { id } = await params;
  try { const body = await req.json(); const data = await updateEntity(id, body); return NextResponse.json(data); }
  catch (err) { return NextResponse.json({ error: (err as Error).message }, { status: 500 }); }
}
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  const { id } = await params;
  try { await deleteEntity(id); return NextResponse.json({ ok: true }); }
  catch (err) { return NextResponse.json({ error: (err as Error).message }, { status: 500 }); }
}
