import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
export async function GET() {
  const logs = await db.macroBriefingLog.findMany({ orderBy: { sentAt: 'desc' }, take: 50 });
  return NextResponse.json(logs.map((l) => ({ ...l, rawData: JSON.parse(l.rawData || '{}') })));
}
