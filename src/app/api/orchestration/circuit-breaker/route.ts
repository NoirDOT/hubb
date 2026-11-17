// ─── /api/orchestration/circuit-breaker ────────────────────────────────────
//
// GET — returns the current circuit breaker state for every agent
//       (or for a single agent if `?agentId=...` is supplied).
//
// POST — actions:
//   { action: "check",     agentId }
//     Re-evaluates the breaker for the given agent. Returns the same shape
//     as GET. (Use this to force a fresh telemetry sync.)
//
//   { action: "reset",     agentId }
//     Clears the locked/tripped state. Operator action — re-arms the agent.
//
//   { action: "quarantine", hypothesisId, reason }
//     Moves a QlHypothesis to "quarantined" status. Records the reason on
//     the row and emits a notification.
//
//   { action: "release",   hypothesisId, newStatus? }
//     Releases a quarantined hypothesis back to its prior status. Default
//     new status is "proposed".

import { NextResponse, type NextRequest } from 'next/server';
import { requireAdmin, UnauthorizedError } from '@/lib/auth';
import { rateLimit } from '@/lib/rate-limit';
import {
  checkCircuitBreaker,
  resetCircuitBreaker,
  getCircuitBreakerStates,
  getCircuitBreakerState,
  quarantineHypothesis,
  releaseHypothesis,
} from '@/lib/orchestration/budgets';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export async function GET(req: NextRequest) {
  const ip =
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip')?.trim() ||
    'unknown';
  const rl = rateLimit(`get:orchestration-circuit-breaker:${ip}`, 30);
  if (!rl.ok) {
    return NextResponse.json(
      { error: `Rate limit: max 30 requests/minute. Retry in ${Math.ceil(rl.retryAfterMs / 1000)}s.` },
      { status: 429, headers: { 'Retry-After': String(Math.ceil(rl.retryAfterMs / 1000)) } },
    );
  }

  try {
    const { searchParams } = new URL(req.url);
    const agentId = searchParams.get('agentId');
    if (agentId) {
      const state = await getCircuitBreakerState(agentId);
      if (!state) {
        return NextResponse.json(
          { error: `Agent not found: ${agentId}` },
          { status: 404 },
        );
      }
      return NextResponse.json({ states: [state] });
    }
    const states = await getCircuitBreakerStates();
    return NextResponse.json({ states });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Circuit breaker GET failed';
    console.error('[orchestration/circuit-breaker] GET error:', error);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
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

  const ip =
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip')?.trim() ||
    'unknown';
  const rl = rateLimit(`post:orchestration-circuit-breaker:${ip}`, 20);
  if (!rl.ok) {
    return NextResponse.json(
      { error: `Rate limit: max 20 requests/minute. Retry in ${Math.ceil(rl.retryAfterMs / 1000)}s.` },
      { status: 429, headers: { 'Retry-After': String(Math.ceil(rl.retryAfterMs / 1000)) } },
    );
  }

  try {
    const body: any = await req.json();
    const action: string | undefined = body?.action;

    switch (action) {
      case 'check': {
        const agentId: string | undefined = body?.agentId;
        if (!agentId) {
          return NextResponse.json(
            { error: 'agentId is required for check action' },
            { status: 400 },
          );
        }
        const result = await checkCircuitBreaker(agentId);
        return NextResponse.json({ agentId, ...result });
      }

      case 'reset': {
        const agentId: string | undefined = body?.agentId;
        if (!agentId) {
          return NextResponse.json(
            { error: 'agentId is required for reset action' },
            { status: 400 },
          );
        }
        const result = resetCircuitBreaker(agentId);
        return NextResponse.json(result);
      }

      case 'quarantine': {
        const hypothesisId: string | undefined = body?.hypothesisId;
        const reason: string | undefined = body?.reason;
        if (!hypothesisId) {
          return NextResponse.json(
            { error: 'hypothesisId is required for quarantine action' },
            { status: 400 },
          );
        }
        if (!reason || typeof reason !== 'string' || reason.trim().length === 0) {
          return NextResponse.json(
            { error: 'reason is required (non-empty string) for quarantine action' },
            { status: 400 },
          );
        }
        try {
          const result = await quarantineHypothesis(hypothesisId, reason);
          return NextResponse.json(result, { status: 201 });
        } catch (e: unknown) {
          const msg = e instanceof Error ? e.message : 'quarantineHypothesis failed';
          const is404 = msg.includes('not found');
          return NextResponse.json(
            { error: msg },
            { status: is404 ? 404 : 400 },
          );
        }
      }

      case 'release': {
        const hypothesisId: string | undefined = body?.hypothesisId;
        const newStatus: string | undefined = body?.newStatus;
        if (!hypothesisId) {
          return NextResponse.json(
            { error: 'hypothesisId is required for release action' },
            { status: 400 },
          );
        }
        try {
          const result = await releaseHypothesis(
            hypothesisId,
            typeof newStatus === 'string' && newStatus.length > 0
              ? newStatus
              : 'proposed',
          );
          return NextResponse.json(result);
        } catch (e: unknown) {
          const msg = e instanceof Error ? e.message : 'releaseHypothesis failed';
          const is404 = msg.includes('not found');
          return NextResponse.json(
            { error: msg },
            { status: is404 ? 404 : 400 },
          );
        }
      }

      default:
        return NextResponse.json(
          { error: 'Invalid action. Use: check | reset | quarantine | release' },
          { status: 400 },
        );
    }
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Circuit breaker POST failed';
    console.error('[orchestration/circuit-breaker] POST error:', error);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
