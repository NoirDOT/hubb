import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextRequest, NextResponse } from 'next/server';
import { promoteIdeaToIssue } from '@/lib/issues';
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  const { id } = await params;
  try { const data = await promoteIdeaToIssue(id); return NextResponse.json(data, { status: 201 }); }
  catch (err) { return NextResponse.json({ error: (err as Error).message }, { status: 500 }); }
}
