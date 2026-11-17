/** Paper Trading API — List positions (TS-only). */
import { NextResponse } from 'next/server';
import { listPositions } from '@/lib/paper';

export async function GET() {
  const result = await listPositions();
  return NextResponse.json(result);
}
