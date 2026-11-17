/**
 * Sentiment Score API — calls the TypeScript sentiment lib directly.
 * Replaces the previous Python-engine proxy.
 *
 * Body shape matches Python engine: { text: string }
 */
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextRequest, NextResponse } from 'next/server';
import { scoreSentiment } from '@/lib/sentiment';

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

    const text = body.text ?? body.headline ?? '';
    if (!text) {
      return NextResponse.json(
        { detail: 'Text required' },
        { status: 400 }
      );
    }
    const result = await scoreSentiment(text);
    return NextResponse.json(result);
  } catch (error: any) {
    return NextResponse.json(
      { detail: error?.message ?? 'Internal error' },
      { status: 400 }
    );
  }
}
