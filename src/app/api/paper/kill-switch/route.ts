/** Paper Trading API — Kill switch (TS-only). */
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextRequest, NextResponse } from 'next/server';
import { killSwitch, getKillSwitch } from '@/lib/paper';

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
    const result = await killSwitch(body.activate ?? true);
    return NextResponse.json(result);
  } catch (error: any) {
    return NextResponse.json(
      { detail: error?.message ?? 'Internal error' },
      { status: 400 }
    );
  }
}

export async function GET() {
  const result = await getKillSwitch();
  return NextResponse.json(result);
}
