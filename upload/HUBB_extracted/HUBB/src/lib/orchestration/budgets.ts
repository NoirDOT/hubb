// ════════════════════════════════════════════════════════════════════════
// budgets.ts — Hard Budget Circuit Breakers + Hypothesis Quarantine
// ════════════════════════════════════════════════════════════════════════
//
// Layered on top of orchestration-service.ts. The orchestration service
// already exposes checkBudget / recordBudgetUsage; this module adds:
//
//   • checkCircuitBreaker(agentId) → { tripped, reason }
//       Trips when ANY of:
//         – token usage > 80% of the allocated budget
//         – 3 consecutive heartbeats are 'unhealthy'/'failed'
//         – the agent's current run has been active > 120s without yielding
//
//   • quarantineHypothesis(hypothesisId, reason)
//       Sets the QlHypothesis.status to "quarantined" (a new lifecycle value
//       that prevents the loop from re-testing it without manual release),
//       records the reason + timestamp on the row, and notifies the
//       dashboard.
//
//   • notifyDashboard(agentId, event)
//       Emits a notification row via the in-app notification system
//       (@/lib/quant-mind/notifications.ts `notify`). Never throws —
//       notifications are best-effort and must never break the parent flow.
//
//   • recordAgentRunStart / recordAgentRunEnd / recordHeartbeat
//       Companion mutators that feed the breaker's in-memory telemetry.
//       Cheap to call from the scheduler / agent loop; idempotent.
//
//   • getCircuitBreakerStates() — full snapshot for the dashboard API.
//
// In-memory breaker state survives for the process lifetime (matches the
// existing in-memory store pattern used by orchestration-service.ts).
// Persisted state (hypothesis status, notification log) is written through
// to Prisma.
// ════════════════════════════════════════════════════════════════════════

import { db } from '@/lib/db';
import { notify } from '@/lib/quant-mind/notifications';

// ─── Public types ──────────────────────────────────────────────────────────

export interface CircuitBreakerState {
  agentId: string;
  tripped: boolean;
  reason: string | null;
  trippedAt: string | null;
  /** True once tripped until an explicit reset. */
  locked: boolean;
  telemetry: {
    tokenUsagePct: number;          // 0-100
    consecutiveHeartbeatFailures: number;
    currentRunDurationMs: number | null; // null = no active run
    lastHeartbeatStatus: string | null;
    lastHeartbeatAt: string | null;
  };
}

export interface CircuitBreakerCheckResult {
  tripped: boolean;
  reason: string;
  /** Snapshot of the underlying telemetry at check time. */
  telemetry: CircuitBreakerState['telemetry'];
}

// ─── Constants ─────────────────────────────────────────────────────────────

const TOKEN_USAGE_TRIP_PCT = 80;          // trip at >80% of token budget
const HEARTBEAT_FAILURE_THRESHOLD = 3;    // 3 consecutive failures
const RUN_TOO_LONG_MS = 120 * 1000;      // 120s without yielding
const HEARTBEAT_FAIL_STATUSES = new Set([
  'unhealthy',
  'failed',
  'error',
  'unresponsive',
  'dead',
  'down',
]);

// ─── In-memory breaker state ───────────────────────────────────────────────

interface BreakerTelemetry {
  consecutiveHeartbeatFailures: number;
  lastHeartbeatStatus: string | null;
  lastHeartbeatAt: string | null;
  currentRunStartedAt: number | null;
  lastTripReason: string | null;
  lastTrippedAt: string | null;
  locked: boolean;
}

const telemetryByAgent = new Map<string, BreakerTelemetry>();

function getOrCreateTelemetry(agentId: string): BreakerTelemetry {
  let t = telemetryByAgent.get(agentId);
  if (!t) {
    t = {
      consecutiveHeartbeatFailures: 0,
      lastHeartbeatStatus: null,
      lastHeartbeatAt: null,
      currentRunStartedAt: null,
      lastTripReason: null,
      lastTrippedAt: null,
      locked: false,
    };
    telemetryByAgent.set(agentId, t);
  }
  return t;
}

// ─── Telemetry mutators (called by the agent loop / scheduler) ─────────────

/**
 * Record that an agent started an execution run. Sets the timer that the
 * breaker uses to detect "agent runs > 120s without yielding".
 */
export function recordAgentRunStart(agentId: string): void {
  const t = getOrCreateTelemetry(agentId);
  t.currentRunStartedAt = Date.now();
}

/**
 * Record that an agent yielded (paused, finished a step, etc.). Clears the
 * "current run" timer so the breaker stops counting.
 */
export function recordAgentRunEnd(agentId: string): void {
  const t = getOrCreateTelemetry(agentId);
  t.currentRunStartedAt = null;
}

/**
 * Record a heartbeat observation. Used to track consecutive failures.
 * Called automatically by checkCircuitBreaker when it reads the latest
 * heartbeat from the DB — but external callers can also push a heartbeat
 * here directly if they have the data already.
 */
export function recordHeartbeat(
  agentId: string,
  status: string,
  checkedAt?: string,
): void {
  const t = getOrCreateTelemetry(agentId);
  const normalized = (status ?? '').toLowerCase();
  if (HEARTBEAT_FAIL_STATUSES.has(normalized)) {
    t.consecutiveHeartbeatFailures += 1;
  } else if (normalized === 'healthy' || normalized === 'ok' || normalized === 'active') {
    t.consecutiveHeartbeatFailures = 0;
  }
  // For unknown statuses (e.g. 'degraded', 'paused') we don't change the
  // counter — degraded is not a failure, it's a warning.
  t.lastHeartbeatStatus = normalized || null;
  t.lastHeartbeatAt = checkedAt ?? new Date().toISOString();
}

// ─── Internal: pull telemetry from the DB ──────────────────────────────────

async function getTokenUsagePct(agentId: string): Promise<number> {
  // Look up the most relevant "token" budget for this agent. If multiple
  // token budgets exist (e.g. one for chat, one for extraction), use the
  // highest utilization % — the breaker trips on the worst offender.
  try {
    const budgets = await db.agentBudget.findMany({
      where: {
        agentId,
        resourceKey: { contains: 'token' },
      },
    });
    if (budgets.length === 0) return 0;
    let maxPct = 0;
    for (const b of budgets) {
      if (b.limitValue <= 0) continue;
      const pct = (b.currentUsage / b.limitValue) * 100;
      if (pct > maxPct) maxPct = pct;
    }
    return Math.round(maxPct * 100) / 100;
  } catch {
    return 0;
  }
}

async function syncLatestHeartbeat(agentId: string): Promise<void> {
  try {
    const hb = await db.agentHeartbeat.findFirst({
      where: { agentId },
      orderBy: { checkedAt: 'desc' },
    });
    if (!hb) return;
    // Only update if this is a NEWER heartbeat than what we've seen.
    const t = getOrCreateTelemetry(agentId);
    const seenAt = t.lastHeartbeatAt ? Date.parse(t.lastHeartbeatAt) : 0;
    const hbAt = hb.checkedAt ? Date.parse(hb.checkedAt.toISOString()) : 0;
    if (hbAt <= seenAt) return;
    recordHeartbeat(agentId, hb.status, hb.checkedAt.toISOString());
  } catch {
    // ignore — telemetry may not be persisted yet
  }
}

function getCurrentRunDurationMs(agentId: string): number | null {
  const t = telemetryByAgent.get(agentId);
  if (!t || t.currentRunStartedAt == null) return null;
  return Math.max(0, Date.now() - t.currentRunStartedAt);
}

// ─── Public: checkCircuitBreaker ───────────────────────────────────────────

/**
 * Check whether the circuit breaker has tripped for `agentId`. A trip means
 * the agent should be paused immediately and not allowed to take further
 * actions until an operator resets the breaker.
 *
 * Trip conditions (ANY):
 *   • token usage > 80% of the allocated token budget
 *   • 3 consecutive heartbeats reported as failed/unhealthy
 *   • the agent's current run has been active > 120 seconds without yielding
 *
 * Once tripped, the breaker stays tripped (locked) until `resetCircuitBreaker`
 * is called — even if the underlying conditions recover, we want a human
 * in the loop before re-arming.
 */
export async function checkCircuitBreaker(
  agentId: string,
): Promise<CircuitBreakerCheckResult> {
  await syncLatestHeartbeat(agentId);
  const t = getOrCreateTelemetry(agentId);

  // If already locked, short-circuit.
  if (t.locked && t.lastTripReason) {
    return {
      tripped: true,
      reason: t.lastTripReason,
      telemetry: {
        tokenUsagePct: await getTokenUsagePct(agentId),
        consecutiveHeartbeatFailures: t.consecutiveHeartbeatFailures,
        currentRunDurationMs: getCurrentRunDurationMs(agentId),
        lastHeartbeatStatus: t.lastHeartbeatStatus,
        lastHeartbeatAt: t.lastHeartbeatAt,
      },
    };
  }

  const tokenPct = await getTokenUsagePct(agentId);
  const runMs = getCurrentRunDurationMs(agentId);
  const fails = t.consecutiveHeartbeatFailures;

  let reason = '';
  if (tokenPct > TOKEN_USAGE_TRIP_PCT) {
    reason = `Token usage at ${tokenPct.toFixed(1)}% (>${TOKEN_USAGE_TRIP_PCT}% threshold)`;
  } else if (fails >= HEARTBEAT_FAILURE_THRESHOLD) {
    reason = `${fails} consecutive heartbeat failures (threshold ${HEARTBEAT_FAILURE_THRESHOLD})`;
  } else if (runMs != null && runMs > RUN_TOO_LONG_MS) {
    reason = `Agent run unyielded for ${(runMs / 1000).toFixed(1)}s (>${RUN_TOO_LONG_MS / 1000}s threshold)`;
  }

  if (reason) {
    t.locked = true;
    t.lastTripReason = reason;
    t.lastTrippedAt = new Date().toISOString();
    // Fire-and-forget dashboard notification.
    await notifyDashboard(agentId, `Circuit breaker tripped: ${reason}`);
  }

  return {
    tripped: !!reason,
    reason: reason || 'OK',
    telemetry: {
      tokenUsagePct: tokenPct,
      consecutiveHeartbeatFailures: fails,
      currentRunDurationMs: runMs,
      lastHeartbeatStatus: t.lastHeartbeatStatus,
      lastHeartbeatAt: t.lastHeartbeatAt,
    },
  };
}

// ─── Public: resetCircuitBreaker ──────────────────────────────────────────

/**
 * Manually reset a tripped breaker. The operator has reviewed the issue and
 * decided to re-arm the agent. Clears the lock + telemetry counters.
 */
export function resetCircuitBreaker(agentId: string): { ok: boolean; agentId: string } {
  const t = getOrCreateTelemetry(agentId);
  t.locked = false;
  t.lastTripReason = null;
  t.lastTrippedAt = null;
  t.consecutiveHeartbeatFailures = 0;
  t.currentRunStartedAt = null;
  return { ok: true, agentId };
}

// ─── Public: getCircuitBreakerStates (full dashboard snapshot) ────────────

/**
 * Returns the breaker state for every agent we've seen. Cheap to call from
 * the dashboard GET endpoint.
 */
export async function getCircuitBreakerStates(): Promise<CircuitBreakerState[]> {
  const allAgents = await db.agentNode.findMany({ select: { id: true } });
  const out: CircuitBreakerState[] = [];
  for (const a of allAgents) {
    const check = await checkCircuitBreaker(a.id);
    const t = getOrCreateTelemetry(a.id);
    out.push({
      agentId: a.id,
      tripped: check.tripped,
      reason: t.lastTripReason,
      trippedAt: t.lastTrippedAt,
      locked: t.locked,
      telemetry: check.telemetry,
    });
  }
  return out;
}

/**
 * Returns the breaker state for a single agent. Used by the API route
 * when `agentId` is passed.
 */
export async function getCircuitBreakerState(agentId: string): Promise<CircuitBreakerState | null> {
  const agent = await db.agentNode.findUnique({ where: { id: agentId }, select: { id: true } });
  if (!agent) return null;
  const check = await checkCircuitBreaker(agentId);
  const t = getOrCreateTelemetry(agentId);
  return {
    agentId,
    tripped: check.tripped,
    reason: t.lastTripReason,
    trippedAt: t.lastTrippedAt,
    locked: t.locked,
    telemetry: check.telemetry,
  };
}

// ─── Public: quarantineHypothesis ──────────────────────────────────────────

/**
 * Move a QlHypothesis to the "quarantined" status. Quarantined hypotheses
 * are skipped by the QuantLoop scheduler and cannot be promoted to live.
 * The reason is recorded on the row (in the avoidanceRule field, which is
 * a free-form string column) and a notification is emitted.
 *
 * Idempotent: re-quarantining an already-quarantined hypothesis just
 * updates the reason + re-notifies.
 */
export async function quarantineHypothesis(
  hypothesisId: string,
  reason: string,
): Promise<{ ok: boolean; hypothesisId: string; status: string }> {
  const cleanReason = (reason ?? '').toString().trim().slice(0, 1000);
  if (!cleanReason) {
    throw new Error('quarantineHypothesis: reason is required (non-empty string)');
  }

  const hypothesis = await db.qlHypothesis.findUnique({
    where: { id: hypothesisId },
    select: { id: true, status: true, statement: true },
  });
  if (!hypothesis) {
    throw new Error(`quarantineHypothesis: hypothesis not found: ${hypothesisId}`);
  }

  await db.qlHypothesis.update({
    where: { id: hypothesisId },
    data: {
      status: 'quarantined',
      avoidanceRule: `QUARANTINED: ${cleanReason}`,
      updatedAt: new Date(),
    },
  });

  // Best-effort dashboard notification.
  await notify({
    type: 'alert',
    title: `Hypothesis quarantined`,
    message: `Hypothesis ${hypothesisId} (${hypothesis.statement?.slice(0, 80) ?? ''}…) was quarantined: ${cleanReason}`,
    severity: 'high',
    entityType: 'idea',
    entityId: hypothesisId,
    payload: { hypothesisId, reason: cleanReason, previousStatus: hypothesis.status },
  });

  return { ok: true, hypothesisId, status: 'quarantined' };
}

/**
 * Release a quarantined hypothesis back to its prior status. Used by an
 * operator after manual review.
 */
export async function releaseHypothesis(
  hypothesisId: string,
  newStatus: string = 'proposed',
): Promise<{ ok: boolean; hypothesisId: string; status: string }> {
  const hypothesis = await db.qlHypothesis.findUnique({
    where: { id: hypothesisId },
    select: { id: true, status: true },
  });
  if (!hypothesis) {
    throw new Error(`releaseHypothesis: hypothesis not found: ${hypothesisId}`);
  }
  await db.qlHypothesis.update({
    where: { id: hypothesisId },
    data: { status: newStatus, updatedAt: new Date() },
  });
  await notify({
    type: 'info',
    title: `Hypothesis released`,
    message: `Hypothesis ${hypothesisId} released from quarantine to status "${newStatus}".`,
    severity: 'low',
    entityType: 'idea',
    entityId: hypothesisId,
    payload: { hypothesisId, newStatus, previousStatus: hypothesis.status },
  });
  return { ok: true, hypothesisId, status: newStatus };
}

// ─── Public: notifyDashboard ───────────────────────────────────────────────

/**
 * Emit a notification via the in-app notification system. Used by the
 * breaker itself + by external callers (e.g. the agent loop) to push
 * operational events to the dashboard.
 *
 * Never throws — wraps notify() in a try/catch and logs on failure.
 */
export async function notifyDashboard(
  agentId: string,
  event: string,
): Promise<void> {
  const safeEvent = (event ?? '').toString().slice(0, 500);
  try {
    // Look up the agent name for a friendlier notification title.
    const agent = await db.agentNode.findUnique({
      where: { id: agentId },
      select: { name: true, workspaceId: true },
    });
    const title = agent
      ? `Agent "${agent.name}" (${agent.workspaceId})`
      : `Agent ${agentId}`;
    await notify({
      type: 'alert',
      title,
      message: safeEvent,
      severity: 'high',
      payload: { agentId, event: safeEvent, workspaceId: agent?.workspaceId ?? null },
    });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error(`[budgets.notifyDashboard] failed for ${agentId}: ${msg}`);
  }
}
