import { NextResponse } from 'next/server';
import { resolveSymbol } from '@/lib/symbol-resolver';

export async function POST(request: Request) {
  try {
    const { symbol } = await request.json();

    if (!symbol) {
      return NextResponse.json({ ok: false, error: 'Symbol is required' }, { status: 400 });
    }

    const resolved = resolveSymbol(symbol);
    return NextResponse.json({ ok: true, ...resolved });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Resolve failed';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
