import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextResponse } from 'next/server';
import { generateBriefing } from '@/lib/macro/curator';
import { db } from '@/lib/db';
export async function POST() {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  try {
    const briefing = await generateBriefing();
    const log = await db.macroBriefingLog.create({ data: { title: briefing.title, content: briefing.content, rawData: JSON.stringify(briefing.rawData), sentiment: briefing.sentiment, status: 'draft' } });
    return NextResponse.json({ id: log.id, title: briefing.title, content: briefing.content, sentiment: briefing.sentiment, status: 'draft', sentAt: log.sentAt.toISOString() });
  } catch (err) { return NextResponse.json({ error: (err as Error).message }, { status: 500 }); }
}
