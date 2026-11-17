import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextRequest, NextResponse } from 'next/server';
import { listEntities, createEntity } from '@/lib/entities';
export async function GET(req: NextRequest) {
  const type = req.nextUrl.searchParams.get('type') ?? 'all';
  const data = await listEntities({ type: type as any });
  return NextResponse.json(data);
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
  try { const body = await req.json(); const data = await createEntity(body); return NextResponse.json(data, { status: 201 }); }
  catch (err) { return NextResponse.json({ error: (err as Error).message }, { status: 500 }); }
}
