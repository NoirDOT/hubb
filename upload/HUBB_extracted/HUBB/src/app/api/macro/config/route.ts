import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
export async function GET() {
  let config = await db.macroConfig.findFirst();
  if (!config) config = await db.macroConfig.create({ data: {} });
  return NextResponse.json({ id: config.id, webhookUrl: config.webhookUrl, scheduleHour: config.scheduleHour, scheduleMinute: config.scheduleMinute, enabled: config.enabled, symbols: JSON.parse(config.symbols || '[]') });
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
  try {
    const body = await req.json();
    let config = await db.macroConfig.findFirst();
    if (config) {
      config = await db.macroConfig.update({ where: { id: config.id }, data: { webhookUrl: body.webhookUrl ?? config.webhookUrl, scheduleHour: body.scheduleHour ?? config.scheduleHour, scheduleMinute: body.scheduleMinute ?? config.scheduleMinute, enabled: body.enabled ?? config.enabled, symbols: JSON.stringify(body.symbols ?? []) } });
    } else {
      config = await db.macroConfig.create({ data: { webhookUrl: body.webhookUrl ?? '', scheduleHour: body.scheduleHour ?? 7, scheduleMinute: body.scheduleMinute ?? 0, enabled: body.enabled ?? false, symbols: JSON.stringify(body.symbols ?? []) } });
    }
    return NextResponse.json({ id: config.id, webhookUrl: config.webhookUrl, scheduleHour: config.scheduleHour, scheduleMinute: config.scheduleMinute, enabled: config.enabled, symbols: JSON.parse(config.symbols || '[]') });
  } catch (err) { return NextResponse.json({ error: (err as Error).message }, { status: 500 }); }
}
