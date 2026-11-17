import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextRequest, NextResponse } from 'next/server';
import { listInbox, deliverToInbox, markInboxRead, markAllInboxRead } from '@/lib/inbox';
export async function GET(req: NextRequest) {
  const kind = req.nextUrl.searchParams.get('kind') ?? 'all';
  const unreadOnly = req.nextUrl.searchParams.get('unread') === 'true';
  const data = await listInbox({ kind: kind as any, unreadOnly });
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
  try {
    const body = await req.json();
    if (body.action === 'markAllRead') {
      const result = await markAllInboxRead();
      return NextResponse.json({ count: result.count });
    }
    if (body.action === 'markRead') {
      const result = await markInboxRead(body.id);
      return NextResponse.json(result);
    }
    const data = await deliverToInbox(body);
    return NextResponse.json(data, { status: 201 });
  } catch (err) { return NextResponse.json({ error: (err as Error).message }, { status: 500 }); }
}
