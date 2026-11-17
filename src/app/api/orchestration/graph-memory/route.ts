// ─── /api/orchestration/graph-memory ──────────────────────────────────────
//
// GET — returns the current context graph (nodes + edges + stats) built
//        from the in-memory episode store. Cheap, rate-limited at 30/min.
//
// POST — actions:
//   { action: "store", episode: EpisodeInput }
//     Stores a new episode. Auto-derives tags. Returns the stored Episode
//     (with assigned id + derived tags).
//
//   { action: "retrieve", regime?: string, tags?: string[], limit?: number, minScore?: number }
//     Returns semantically similar episodes. `regime` is required for a
//     meaningful retrieval (it dominates the score); tags are optional.
//     Returns { episodes: Episode[] }.

import { NextResponse } from 'next/server';
import { requireAdmin, UnauthorizedError } from '@/lib/auth';
import { rateLimit } from '@/lib/rate-limit';
import {
  storeEpisode,
  retrieveSimilarEpisodes,
  getCurrentContextGraph,
  type EpisodeInput,
} from '@/lib/orchestration/graph-memory';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export async function GET(request: Request) {
  // Public-ish read (no admin gate — the dashboard needs this to render).
  const ip =
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip')?.trim() ||
    'unknown';
  const rl = rateLimit(`get:orchestration-graph-memory:${ip}`, 30);
  if (!rl.ok) {
    return NextResponse.json(
      { error: `Rate limit: max 30 requests/minute. Retry in ${Math.ceil(rl.retryAfterMs / 1000)}s.` },
      { status: 429, headers: { 'Retry-After': String(Math.ceil(rl.retryAfterMs / 1000)) } },
    );
  }
  try {
    const graph = getCurrentContextGraph();
    return NextResponse.json(graph);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Graph memory GET failed';
    console.error('[orchestration/graph-memory] GET error:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }

  const ip =
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip')?.trim() ||
    'unknown';
  const rl = rateLimit(`post:orchestration-graph-memory:${ip}`, 20);
  if (!rl.ok) {
    return NextResponse.json(
      { error: `Rate limit: max 20 requests/minute. Retry in ${Math.ceil(rl.retryAfterMs / 1000)}s.` },
      { status: 429, headers: { 'Retry-After': String(Math.ceil(rl.retryAfterMs / 1000)) } },
    );
  }

  try {
    const body: any = await request.json();
    const action: string | undefined = body?.action;

    if (action === 'store') {
      const episode: EpisodeInput | undefined = body?.episode;
      if (!episode || typeof episode !== 'object') {
        return NextResponse.json(
          { error: 'Missing required field: episode (EpisodeInput)' },
          { status: 400 },
        );
      }
      try {
        const stored = storeEpisode(episode);
        return NextResponse.json({ episode: stored }, { status: 201 });
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : 'storeEpisode failed';
        return NextResponse.json({ error: msg }, { status: 400 });
      }
    }

    if (action === 'retrieve') {
      const regime: string = typeof body?.regime === 'string' ? body.regime : '';
      const tags: string[] = Array.isArray(body?.tags)
        ? body.tags.filter((t: unknown) => typeof t === 'string')
        : [];
      const limit =
        typeof body?.limit === 'number' && body.limit > 0
          ? Math.min(Math.floor(body.limit), 50)
          : 5;
      const minScore =
        typeof body?.minScore === 'number' && body.minScore >= 0
          ? Math.min(body.minScore, 10)
          : 0.5;

      if (!regime) {
        return NextResponse.json(
          { error: 'regime is required for retrieve action' },
          { status: 400 },
        );
      }

      const episodes = retrieveSimilarEpisodes(regime, tags, { limit, minScore });
      return NextResponse.json({ episodes, count: episodes.length });
    }

    return NextResponse.json(
      { error: 'Invalid action. Use: store | retrieve' },
      { status: 400 },
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Graph memory POST failed';
    console.error('[orchestration/graph-memory] POST error:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
