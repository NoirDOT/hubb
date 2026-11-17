/**
 * Bot Detail API — TS-only.
 *
 * Calls the in-memory bot registry in @/lib/bots.
 *   GET    /api/bots/detail/[id]            → bot details
 *   POST   /api/bots/detail/[id]             → action: stop | restart | delete | approve | reject
 *   DELETE /api/bots/detail/[id]             → delete bot
 */
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextResponse } from 'next/server';
import {
  getBot,
  stopBot,
  restartBot,
  deleteBot,
  approveBot,
  rejectBot,
} from '@/lib/bots';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const result = await getBot(id);
  if (!result) {
    return NextResponse.json(
      { error: 'Bot not found', detail: `No bot with id ${id}` },
      { status: 404 }
    );
  }
  return NextResponse.json(result);
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  const { id } = await params;

  try {
    const body = await request.json().catch(() => ({}));
    const action = body.action; // 'stop' | 'restart' | 'delete' | 'approve' | 'reject'

    if (action === 'stop') {
      return NextResponse.json(await stopBot(id));
    }
    if (action === 'restart') {
      return NextResponse.json(await restartBot(id));
    }
    if (action === 'delete') {
      return NextResponse.json(await deleteBot(id));
    }
    if (action === 'approve') {
      return NextResponse.json(
        await approveBot(id, {
          reviewer: body.reviewer,
          notes: body.notes,
        })
      );
    }
    if (action === 'reject') {
      return NextResponse.json(
        await rejectBot(id, {
          reviewer: body.reviewer,
          reason: body.reason,
        })
      );
    }

    return NextResponse.json(
      {
        error: 'Action failed',
        detail: `Unknown action: '${action}'. Valid actions: stop, restart, delete, approve, reject.`,
      },
      { status: 400 }
    );
  } catch (error: any) {
    const status = error?.statusCode ?? 500;
    return NextResponse.json(
      { error: error.message ?? 'Internal error' },
      { status }
    );
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  const { id } = await params;
  try {
    return NextResponse.json(await deleteBot(id));
  } catch (error: any) {
    const status = error?.statusCode ?? 500;
    return NextResponse.json(
      { error: error.message ?? 'Internal error' },
      { status }
    );
  }
}
