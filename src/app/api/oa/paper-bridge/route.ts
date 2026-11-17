import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextResponse } from 'next/server';
import { executeAgentTrade, getPaperStatus } from '@/lib/agent-paper-bridge';
export async function POST(req: Request) {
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
    if (body.action === 'status') {
      return NextResponse.json(await getPaperStatus());
    }
    const result = await executeAgentTrade(body);
    return NextResponse.json(result);
  } catch (err) { return NextResponse.json({ error: (err as Error).message }, { status: 500 }); }
}
