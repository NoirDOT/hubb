/** Paper Trading API — Start position (TS-only). */
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextRequest, NextResponse } from 'next/server';
import { startPaper } from '@/lib/paper';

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
    const result = await startPaper(body);
    return NextResponse.json(result);
  } catch (error: any) {
    const status = error?.statusCode ?? 400;
    return NextResponse.json(
      { detail: error?.message ?? 'Internal error' },
      { status }
    );
  }
}
