import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextRequest, NextResponse } from 'next/server';
import { listIssues, createIssue } from '@/lib/issues';
export async function GET(req: NextRequest) {
  const status = req.nextUrl.searchParams.get('status') ?? 'all';
  const priority = req.nextUrl.searchParams.get('priority') ?? 'all';
  const data = await listIssues({ status: status as any, priority: priority as any });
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
  try { const body = await req.json(); const data = await createIssue(body); return NextResponse.json(data, { status: 201 }); }
  catch (err) { return NextResponse.json({ error: (err as Error).message }, { status: 500 }); }
}
