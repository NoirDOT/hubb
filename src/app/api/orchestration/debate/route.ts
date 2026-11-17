// ─── POST /api/orchestration/debate ──────────────────────────────────────
//
// Runs the three-agent adversarial debate (Thesis Agent → Devil's Advocate
// → Governance Arbiter) over a TradeSetup with the supplied MacroData.
//
// Request body:
//   {
//     setup:   TradeSetup  (pair, direction, entry, stop, target, rationale, ...)
//     macroContext: MacroData (regime, vix, news, calendar, cot, bestPairs, ...)
//   }
//
// Response:
//   DebateResult {
//     thesis, attacks: [{point, severity, category}], defense,
//     verdict: APPROVED|REJECTED|CONDITIONAL, conditions: string[],
//     rationale, trace: { thesisAgentModel, devilsAdvocateModel,
//     governanceArbiterModel, durationMs }
//   }
//
// Three LLM calls (thesis → attacks → defense → arbiter) are issued in
// sequence via callLLM (Gemini primary, z-ai fallback). Rate-limited at
// 3/min per IP — each debate is 4 LLM calls so this is the practical cap.

import { NextResponse } from 'next/server';
import { requireAdmin, UnauthorizedError } from '@/lib/auth';
import { rateLimit } from '@/lib/rate-limit';
import {
  runAdversarialDebate,
  type TradeSetup,
  type MacroData,
} from '@/lib/orchestration/adversarial-debate';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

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
  const rl = rateLimit(`post:orchestration-debate:${ip}`, 3);
  if (!rl.ok) {
    return NextResponse.json(
      {
        error: `Rate limit: max 3 debates/minute. Retry in ${Math.ceil(rl.retryAfterMs / 1000)}s.`,
      },
      {
        status: 429,
        headers: { 'Retry-After': String(Math.ceil(rl.retryAfterMs / 1000)) },
      },
    );
  }

  try {
    const body: any = await request.json();
    const setup: TradeSetup | undefined = body?.setup;
    const macroContext: MacroData | undefined = body?.macroContext;

    if (!setup || typeof setup !== 'object') {
      return NextResponse.json(
        { error: 'Missing required field: setup (TradeSetup)' },
        { status: 400 },
      );
    }
    if (!setup.pair || typeof setup.pair !== 'string') {
      return NextResponse.json(
        { error: 'setup.pair is required (string)' },
        { status: 400 },
      );
    }
    if (!setup.direction || typeof setup.direction !== 'string') {
      return NextResponse.json(
        { error: 'setup.direction is required (string)' },
        { status: 400 },
      );
    }

    const safeMacro: MacroData =
      macroContext && typeof macroContext === 'object' ? macroContext : {};

    const result = await runAdversarialDebate(setup, safeMacro);
    return NextResponse.json(result);
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : 'Adversarial debate failed';
    console.error('[orchestration/debate] POST error:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
