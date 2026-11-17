import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextRequest, NextResponse } from 'next/server';
import { sendToDiscord } from '@/lib/macro/discord';
import { db } from '@/lib/db';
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
    const { briefingId, content, sentiment } = await req.json();
    if (!content) return NextResponse.json({ error: 'No content' }, { status: 400 });
    const config = await db.macroConfig.findFirst();
    if (!config?.webhookUrl) return NextResponse.json({ error: 'No webhook URL configured' }, { status: 400 });
    const result = await sendToDiscord(config.webhookUrl, content, sentiment ?? 'neutral');
    if (briefingId) await db.macroBriefingLog.update({ where: { id: briefingId }, data: { status: result.success ? 'sent' : 'failed', error: result.error ?? '' } });
    return NextResponse.json(result);
  } catch (err) { return NextResponse.json({ error: (err as Error).message }, { status: 500 }); }
}
