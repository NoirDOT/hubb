import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextResponse } from 'next/server';
import { syncWikilinks } from '@/lib/entities';
export async function POST(req: Request) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  try {
    const { entityId, body } = await req.json();
    const result = await syncWikilinks(entityId, body);
    return NextResponse.json(result);
  } catch (err) { return NextResponse.json({ error: (err as Error).message }, { status: 500 }); }
}
