// ─── Auto-Cycle API — /api/quant-loop/auto-cycle ─────────────────────────────
//
// POST: Configure auto-cycling
//   Body: { enabled: boolean, intervalMinutes: number, dryRun: boolean }
//   Starts or stops an in-memory interval timer that calls runCycle()
//
// GET:  Return current auto-cycle config and last cycle result
//
// ─── Regime-triggered auto-cycling (QuantLoop Feature 1) ────────────────────
//
// Instead of a fixed 15-min interval, the loop now adapts to the macro regime:
//
//   • Regime shift since last cycle (e.g. RISK_ON → TRANSITION):
//       trigger an immediate cycle with reason = "regime_shift".
//   • VIX > 25 (high-vol session):
//       trigger cycle with 5-min minimum interval; reason = "high_volatility".
//   • VIX < 15 and no regime change (quiet period):
//       extend the interval to 45 min; reason = "scheduled".
//   • Otherwise (VIX in 15-25, regime unchanged):
//       fall back to the configured base interval; reason = "scheduled".
//
// Implementation: the timer polls every REGIME_POLL_INTERVAL_MS (60s) to read
// the current regime + VIX via regime-bridge (which reads from the QmMacroSnapshot
// singleton, the same source /api/quant-macro/macro-data uses). Each tick
// evaluates the trigger; only when the trigger fires does runCycle() actually
// execute. This way a regime shift can be caught within 60s without burning
// LLM tokens on a fixed sub-minute interval.
//
// `triggerReason` is added to the cycle result so downstream UIs + audits can
// see WHY each cycle fired. Values: "regime_shift" | "high_volatility" |
// "scheduled" | "manual".

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { runCycle } from "@/lib/quant-loop/orchestrator";
import { loopGovernance } from "@/lib/quant-loop/loop-governance";
import { orchestrationService } from "@/lib/orchestration/orchestration-service";
import { getCurrentRegime } from "@/lib/quant-loop/regime-bridge";
import type { CycleOutput, RegimeLabel } from "@/lib/quant-loop/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// ── Trigger reason taxonomy ─────────────────────────────────────────────────
export type TriggerReason =
  | "regime_shift"
  | "high_volatility"
  | "scheduled"
  | "manual";

// ── VIX + interval thresholds ────────────────────────────────────────────────
const HIGH_VOL_VIX_THRESHOLD = 25; // VIX > 25 → high-vol session
const QUIET_VOL_VIX_THRESHOLD = 15; // VIX < 15 → quiet session
const HIGH_VOL_INTERVAL_MIN = 5; // high-vol minimum interval
const QUIET_INTERVAL_MIN = 45; // quiet-period extended interval
const REGIME_POLL_INTERVAL_MS = 60 * 1000; // poll regime every 60s
const REGIME_SHIFT_MIN_ELAPSED_MS = 0; // regime shift → fire immediately

// ── In-memory auto-cycle state ──────────────────────────────────────────────
// This is single-process state — fine for a Next.js app on one server.
// If the process restarts, auto-cycling stops and must be re-enabled.

interface AutoCycleState {
  enabled: boolean;
  /** Base interval (minutes) when VIX is in the 15-25 band and no regime
   *  shift has occurred. The EFFECTIVE interval varies with VIX. */
  intervalMinutes: number;
  /** The EFFECTIVE interval currently in use, recomputed every tick based
   *  on the latest VIX reading. Surfaced in the GET response so the UI can
   *  show "currently cycling every 5 min (high vol)". */
  effectiveIntervalMinutes: number;
  dryRun: boolean;
  timerId: ReturnType<typeof setInterval> | null;
  lastCycleResult: CycleOutput | null;
  lastCycleAt: string | null;
  cycleCount: number;
  error: string | null;
  /** Consecutive failed cycles (reset on any success). When this reaches
   *  MAX_CONSECUTIVE_FAILURES, auto-cycle auto-disables to stop burning
   *  LLM tokens on a broken loop. */
  consecutiveFailures: number;
  /** True after the auto-bootstrap timer has been started so we don't
   *  start it twice across hot-reloads. */
  bootstrapped: boolean;

  // ── Regime-triggered cycling state (QuantLoop Feature 1) ──────────────────
  /** Last observed regime label (from QmMacroSnapshot). Compared each tick. */
  lastKnownRegime: RegimeLabel | null;
  /** Last observed VIX value. */
  lastKnownVix: number | null;
  /** Why the LAST cycle fired. Surfaced in the GET response + the POST
   *  response so the UI can show "Last cycle: regime shift (RISK_ON → NEUTRAL)". */
  lastTriggerReason: TriggerReason | null;
  /** When the last regime shift was detected (ISO timestamp). Used to avoid
   *  firing regime_shift cycles on every tick if the macro engine hasn't
   *  updated its snapshot yet. */
  lastRegimeShiftAt: string | null;
}

const autoCycle: AutoCycleState = {
  enabled: false,
  intervalMinutes: 30,
  effectiveIntervalMinutes: 30,
  dryRun: false,
  timerId: null,
  lastCycleResult: null,
  lastCycleAt: null,
  cycleCount: 0,
  error: null,
  consecutiveFailures: 0,
  bootstrapped: false,
  lastKnownRegime: null,
  lastKnownVix: null,
  lastTriggerReason: null,
  lastRegimeShiftAt: null,
};

// Max consecutive failed cycles before auto-cycle disables itself. Protects
// against a broken loop (e.g. backtest-svc down, DB schema mismatch) burning
// LLM tokens indefinitely on cycles that can't possibly succeed. The user
// can manually re-enable via POST after fixing the root cause.
const MAX_CONSECUTIVE_FAILURES = 3;

// ── Daily budget reset + max-cycles-per-day cap ───────────────────────────
//
// Two fixes from the second audit pass:
//
// 1. The `daily_hypotheses` budget never auto-resets. `recordBudgetUsage`
//    increments `currentUsage`, but the only caller that resets it back to
//    0 is `POST /api/orchestration/budgets` (manual admin trigger). After
//    50 cumulative cycles (the daily limit set in loop-governance.ts:55),
//    `preCycleCheck` blocks ALL future cycles forever until the admin
//    manually hits reset. Combined with auto-cycle, the loop silently dies
//    after 50 cycles and stays dead.
//
// 2. Auto-cycle has no max-cycles-per-day cap. A user enabling auto-cycle
//    at 1-min intervals and walking away burns LLM tokens indefinitely.
//    The GovernanceTab in QuantLoopPage claims "Max 10 cycles/day" but no
//    code enforces it.
//
// We track `cyclesToday` (reset at UTC midnight) and refuse to run when
// exceeded, regardless of what `preCycleCheck` says. We also auto-reset the
// `daily_hypotheses` budget at UTC midnight if it's been > 24h since the
// last reset.

const MAX_CYCLES_PER_DAY = 20;
let cyclesToday = 0;
let lastResetDay = new Date().getUTCDate();

// BATCH-QLOOP-2 (Fix 7): exported so the manual POST /api/quant-loop/cycle
// handler can call it too — previously the daily counter reset was tied to
// the auto-cycle timer callback only, so a user running 50 manual cycles
// in a day would never trip the reset (auto-cycle wouldn't fire either
// because the user was manually cycling). The function is idempotent (only
// resets when `today !== lastResetDay`), so calling it from both paths is
// safe — whichever fires first on a new UTC day wins the reset.
//
// TODO: cross-process durability. The `cyclesToday` + `lastResetDay`
// variables are module-level, so the reset only works within a single
// Node.js process. Multi-instance deployments (e.g. Next.js on multiple
// servers / serverless with cold starts) would lose this state on every
// restart. Move to DB/Redis if cross-instance coordination becomes needed.
export function maybeResetDailyCounters() {
  const today = new Date().getUTCDate();
  if (today !== lastResetDay) {
    cyclesToday = 0;
    lastResetDay = today;
    // Auto-reset the daily_hypotheses budget too. The previous audit found
    // that recordBudgetUsage increments but no cron calls resetBudgets("daily")
    // — so the budget was permanently exhausted after 50 cycles.
    void (async () => {
      try {
        await orchestrationService.resetBudgets("daily");
        console.info("[AutoCycle] Auto-reset daily budgets at UTC midnight");
      } catch (e: unknown) {
        console.warn(`[AutoCycle] Auto-reset of daily budgets failed: ${(e instanceof Error ? e.message : String(e))}`);
      }
    })();
  }
}

// BATCH-QLOOP-2 (Fix 7): also export the in-memory counters so the manual
// POST /api/quant-loop/cycle handler can increment cyclesToday after each
// successful cycle. (Reads of cyclesToday from cycle/route.ts are
// best-effort — see the cross-process TODO above.)
export function getCyclesToday(): number {
  return cyclesToday;
}

export function incrementCyclesToday(): void {
  cyclesToday += 1;
}

export function getMaxCyclesPerDay(): number {
  return MAX_CYCLES_PER_DAY;
}

// ── Regime-trigger evaluation (QuantLoop Feature 1) ─────────────────────────
//
// The core decision function. Called every REGIME_POLL_INTERVAL_MS. Reads the
// current macro regime + VIX, compares to last-known state, and decides
// whether to fire a cycle this tick.
//
// Decision tree (in order of priority):
//
//   1. Regime shift since last cycle  →  fire IMMEDIATELY (reason: regime_shift)
//      Rationale: a regime change is the highest-information event for a
//      regime-tagged hypothesis generator; the loop should produce a fresh
//      hypothesis adapted to the new regime ASAP.
//
//   2. VIX > 25 AND ≥ HIGH_VOL_INTERVAL_MIN since last cycle
//      →  fire (reason: high_volatility)
//      Rationale: high-vol sessions produce the most informative backtests
//      (tail events, spread widening). 5-min interval keeps the loop responsive
//      to fast-moving conditions without burning excessive LLM tokens.
//
//   3. VIX < 15 AND ≥ QUIET_INTERVAL_MIN since last cycle
//      →  fire (reason: scheduled)
//      Rationale: quiet periods are uninformative — extend the interval to
//      45 min to conserve tokens.
//
//   4. VIX in 15-25 AND ≥ intervalMinutes (base) since last cycle
//      →  fire (reason: scheduled)
//      Rationale: normal cadence.
//
//   5. Otherwise  →  don't fire.
//
// Returns the trigger decision plus the new effective interval (so the GET
// response can surface "currently cycling every N min" accurately).
interface TriggerDecision {
  shouldFire: boolean;
  reason: TriggerReason | null;
  effectiveIntervalMinutes: number;
  /** The current regime + VIX read this tick. */
  currentRegime: RegimeLabel;
  currentVix: number | null;
  /** True when the regime changed this tick (vs. lastKnownRegime). */
  regimeChanged: boolean;
}

async function evaluateTrigger(): Promise<TriggerDecision> {
  const snapshot = await getCurrentRegime();
  const currentRegime = snapshot.label;
  const currentVix = snapshot.vix;

  const regimeChanged =
    autoCycle.lastKnownRegime !== null &&
    autoCycle.lastKnownRegime !== currentRegime;

  // Compute the effective interval based on VIX (regime shift overrides —
  // it fires immediately regardless of elapsed time).
  let effectiveIntervalMinutes: number;
  if (currentVix !== null && currentVix > HIGH_VOL_VIX_THRESHOLD) {
    effectiveIntervalMinutes = HIGH_VOL_INTERVAL_MIN;
  } else if (currentVix !== null && currentVix < QUIET_VOL_VIX_THRESHOLD) {
    effectiveIntervalMinutes = QUIET_INTERVAL_MIN;
  } else {
    effectiveIntervalMinutes = autoCycle.intervalMinutes;
  }

  // Update the last-known state regardless of whether we fire — the next
  // tick needs an accurate baseline for the regime comparison.
  const prevRegime = autoCycle.lastKnownRegime;
  autoCycle.lastKnownRegime = currentRegime;
  autoCycle.lastKnownVix = currentVix;
  autoCycle.effectiveIntervalMinutes = effectiveIntervalMinutes;

  if (regimeChanged) {
    autoCycle.lastRegimeShiftAt = new Date().toISOString();
    console.info(
      `[AutoCycle] Regime shift detected: ${prevRegime} → ${currentRegime} (VIX=${currentVix ?? "?"}). Firing immediate cycle.`,
    );
    return {
      shouldFire: true,
      reason: "regime_shift",
      effectiveIntervalMinutes,
      currentRegime,
      currentVix,
      regimeChanged: true,
    };
  }

  // Compute elapsed time since the last cycle (or since auto-cycle was
  // enabled, if no cycle has run yet).
  const lastCycleAtMs = autoCycle.lastCycleAt
    ? new Date(autoCycle.lastCycleAt).getTime()
    : 0;
  const elapsedMs = Date.now() - lastCycleAtMs;

  // Priority 2: high-vol trigger
  if (
    currentVix !== null &&
    currentVix > HIGH_VOL_VIX_THRESHOLD &&
    elapsedMs >= HIGH_VOL_INTERVAL_MIN * 60 * 1000
  ) {
    return {
      shouldFire: true,
      reason: "high_volatility",
      effectiveIntervalMinutes,
      currentRegime,
      currentVix,
      regimeChanged: false,
    };
  }

  // Priority 3: quiet-period scheduled trigger (45 min)
  if (
    currentVix !== null &&
    currentVix < QUIET_VOL_VIX_THRESHOLD &&
    elapsedMs >= QUIET_INTERVAL_MIN * 60 * 1000
  ) {
    return {
      shouldFire: true,
      reason: "scheduled",
      effectiveIntervalMinutes,
      currentRegime,
      currentVix,
      regimeChanged: false,
    };
  }

  // Priority 4: base scheduled trigger
  if (elapsedMs >= effectiveIntervalMinutes * 60 * 1000) {
    return {
      shouldFire: true,
      reason: "scheduled",
      effectiveIntervalMinutes,
      currentRegime,
      currentVix,
      regimeChanged: false,
    };
  }

  // Otherwise don't fire this tick
  return {
    shouldFire: false,
    reason: null,
    effectiveIntervalMinutes,
    currentRegime,
    currentVix,
    regimeChanged: false,
  };
}

// ── POST: Configure auto-cycling ──────────────────────────────────────────────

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
    const body = await req.json().catch(() => ({}));
    const enabled = !!body.enabled;
    const intervalMinutes = typeof body.intervalMinutes === "number"
      ? Math.max(1, body.intervalMinutes) // minimum 1 minute
      : 30;
    const dryRun = !!body.dryRun;

    // Stop existing timer if any
    if (autoCycle.timerId !== null) {
      clearInterval(autoCycle.timerId);
      autoCycle.timerId = null;
    }

    if (enabled) {
      // Start new timer using the shared tick callback.
      autoCycle.enabled = true;
      autoCycle.bootstrapped = true; // mark bootstrapped so GET doesn't double-start
      autoCycle.intervalMinutes = intervalMinutes;
      autoCycle.effectiveIntervalMinutes = intervalMinutes;
      autoCycle.dryRun = dryRun;
      autoCycle.consecutiveFailures = 0; // manual re-enable resets the guard
      autoCycle.error = null;

      // Use a fixed poll interval (60s) — the tick itself decides when to
      // actually fire a cycle based on the trigger evaluation. This lets us
      // react to regime shifts within 60s without running cycles on a fixed
      // sub-minute interval.
      autoCycle.timerId = setInterval(autoCycleTimerTick, REGIME_POLL_INTERVAL_MS);

      console.info(
        `[AutoCycle] Enabled — base interval: ${intervalMinutes}min (poll: ${REGIME_POLL_INTERVAL_MS / 1000}s), dryRun: ${dryRun}, cap: ${MAX_CYCLES_PER_DAY}/day, auto-disable after ${MAX_CONSECUTIVE_FAILURES} consecutive failures`,
      );
    } else {
      autoCycle.enabled = false;
      autoCycle.error = null;
      console.info("[AutoCycle] Disabled");
    }

    return NextResponse.json({
      ok: true,
      config: {
        enabled: autoCycle.enabled,
        intervalMinutes: autoCycle.intervalMinutes,
        effectiveIntervalMinutes: autoCycle.effectiveIntervalMinutes,
        dryRun: autoCycle.dryRun,
      },
      cycleCount: autoCycle.cycleCount,
      cyclesToday,
      maxCyclesPerDay: MAX_CYCLES_PER_DAY,
      lastCycleAt: autoCycle.lastCycleAt,
      lastTriggerReason: autoCycle.lastTriggerReason,
      lastKnownRegime: autoCycle.lastKnownRegime,
      lastKnownVix: autoCycle.lastKnownVix,
      error: autoCycle.error,
    });
  } catch (e: unknown) {
    console.error("[/api/quant-loop/auto-cycle] POST failed:", e);
    return NextResponse.json(
      { error: (e instanceof Error ? e.message : "Failed to configure auto-cycle") },
      { status: 500 },
    );
  }
}

// ── Auto-bootstrap: start the loop on first GET after server boot ──────────
//
// Previously, auto-cycle shipped in the `enabled: false` state and required a
// manual POST to start — so the "self-improving loop" never actually ran
// unless a human remembered to enable it. That defeated the whole point of an
// autonomous compounding loop.
//
// Now: on the first GET (or POST that doesn't disable) after the server
// starts, if auto-cycle isn't already enabled and hasn't been bootstrapped
// yet, start it with safe defaults (30 min interval, dryRun:false). The
// consecutive-failure guard above will auto-disable it if something's broken,
// so bootstrapping-on is safe — a broken loop turns itself off after 3 fails.
//
// The bootstrap is idempotent (guarded by `bootstrapped` flag) so hot-reloads
// don't start a second timer.
async function maybeBootstrapAutoCycle(): Promise<void> {
  if (autoCycle.bootstrapped) return;
  if (autoCycle.enabled) {
    autoCycle.bootstrapped = true;
    return;
  }
  autoCycle.bootstrapped = true;
  autoCycle.enabled = true;
  autoCycle.intervalMinutes = 30;
  autoCycle.effectiveIntervalMinutes = 30;
  autoCycle.dryRun = false;
  autoCycle.error = null;

  autoCycle.timerId = setInterval(autoCycleTimerTick, REGIME_POLL_INTERVAL_MS);
  console.info(
    `[AutoCycle] BOOTSTRAP — auto-enabled on first access with safe defaults ` +
      `(30min base interval, poll ${REGIME_POLL_INTERVAL_MS / 1000}s, dryRun=false, cap ${MAX_CYCLES_PER_DAY}/day, auto-disable after ${MAX_CONSECUTIVE_FAILURES} consecutive failures).`,
  );
}

// ── The timer tick, extracted so the bootstrap + the POST handler can both
// schedule the same callback without duplicating the cycle-running logic.
//
// QuantLoop Feature 1: the tick evaluates the regime trigger BEFORE running
// a cycle. A regime shift fires immediately; otherwise the cycle fires only
// when the VIX-aware interval has elapsed. The trigger reason is recorded
// in `lastTriggerReason` and surfaced in the GET response.
async function autoCycleTimerTick(): Promise<void> {
  try {
    maybeResetDailyCounters();

    // Evaluate the trigger FIRST — this updates lastKnownRegime + lastKnownVix
    // regardless of whether we fire, so the next tick has a fresh baseline.
    let decision: TriggerDecision;
    try {
      decision = await evaluateTrigger();
    } catch (e: unknown) {
      // If the regime read fails, we can't make an informed trigger decision.
      // Fall back to the configured interval + "scheduled" reason — a missing
      // regime snapshot shouldn't prevent the loop from running on its normal
      // cadence.
      console.warn(
        `[AutoCycle] Trigger evaluation failed: ${(e instanceof Error ? e.message : String(e))}. Falling back to scheduled.`,
      );
      const elapsedMs = autoCycle.lastCycleAt
        ? Date.now() - new Date(autoCycle.lastCycleAt).getTime()
        : Infinity;
      decision = {
        shouldFire: elapsedMs >= autoCycle.intervalMinutes * 60 * 1000,
        reason: "scheduled",
        effectiveIntervalMinutes: autoCycle.intervalMinutes,
        currentRegime: autoCycle.lastKnownRegime ?? "NEUTRAL",
        currentVix: autoCycle.lastKnownVix,
        regimeChanged: false,
      };
    }

    if (!decision.shouldFire) {
      // Not firing this tick — exit quietly. The next tick will re-evaluate.
      return;
    }

    if (cyclesToday >= MAX_CYCLES_PER_DAY) {
      autoCycle.error = `Daily cycle cap reached (${MAX_CYCLES_PER_DAY}/day). Auto-cycle paused until UTC midnight.`;
      console.warn(
        `[AutoCycle] Daily cap reached (${cyclesToday}/${MAX_CYCLES_PER_DAY}); pausing until UTC midnight.`,
      );
      return;
    }
    const preCheck = await loopGovernance.preCycleCheck();
    if (!preCheck.allowed) {
      autoCycle.error = `Cycle blocked: ${preCheck.reason ?? "governance"}`;
      console.warn(`[AutoCycle] Blocked: ${preCheck.reason}`);
      return;
    }

    console.info(
      `[AutoCycle] Firing cycle (trigger: ${decision.reason}, regime: ${decision.currentRegime}, VIX: ${decision.currentVix ?? "?"}, effective interval: ${decision.effectiveIntervalMinutes}min)`,
    );

    const result = await runCycle({ dryRun: autoCycle.dryRun });
    autoCycle.lastCycleResult = result;
    autoCycle.lastCycleAt = new Date().toISOString();
    autoCycle.cycleCount += 1;
    autoCycle.lastTriggerReason = decision.reason;
    cyclesToday += 1;
    autoCycle.error = null;
    if (result.status === "success") {
      autoCycle.consecutiveFailures = 0;
    } else {
      autoCycle.consecutiveFailures += 1;
      if (autoCycle.consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
        autoCycle.enabled = false;
        autoCycle.error = `Auto-disabled after ${MAX_CONSECUTIVE_FAILURES} consecutive failed cycles (last: ${result.error ?? result.status}). Re-enable via POST after fixing the root cause.`;
        console.error(
          `[AutoCycle] AUTO-DISABLED after ${MAX_CONSECUTIVE_FAILURES} consecutive failures. ` +
            `Last error: ${result.error ?? result.status}.`,
        );
        if (autoCycle.timerId !== null) {
          clearInterval(autoCycle.timerId);
          autoCycle.timerId = null;
        }
        return;
      }
    }
    await loopGovernance.sendHeartbeat();
  } catch (e: unknown) {
    autoCycle.error = e instanceof Error ? e.message : String(e);
    autoCycle.consecutiveFailures += 1;
    console.error("[AutoCycle] Cycle failed:", e);
    if (autoCycle.consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
      autoCycle.enabled = false;
      autoCycle.error = `Auto-disabled after ${MAX_CONSECUTIVE_FAILURES} consecutive failures (last: ${autoCycle.error}). Re-enable via POST after fixing the root cause.`;
      console.error(
        `[AutoCycle] AUTO-DISABLED after ${MAX_CONSECUTIVE_FAILURES} consecutive exceptions.`,
      );
      if (autoCycle.timerId !== null) {
        clearInterval(autoCycle.timerId);
        autoCycle.timerId = null;
      }
    }
  }
}

// ── GET: Return current auto-cycle status ─────────────────────────────────

export async function GET() {
  // Auto-bootstrap on first GET after server boot.
  await maybeBootstrapAutoCycle();
  return NextResponse.json({
    config: {
      enabled: autoCycle.enabled,
      intervalMinutes: autoCycle.intervalMinutes,
      effectiveIntervalMinutes: autoCycle.effectiveIntervalMinutes,
      dryRun: autoCycle.dryRun,
    },
    cycleCount: autoCycle.cycleCount,
    lastCycleAt: autoCycle.lastCycleAt,
    lastTriggerReason: autoCycle.lastTriggerReason,
    lastKnownRegime: autoCycle.lastKnownRegime,
    lastKnownVix: autoCycle.lastKnownVix,
    lastRegimeShiftAt: autoCycle.lastRegimeShiftAt,
    lastCycleResult: autoCycle.lastCycleResult
      ? {
          cycleNumber: autoCycle.lastCycleResult.cycleNumber,
          regimeLabel: autoCycle.lastCycleResult.regimeLabel,
          hypothesisId: autoCycle.lastCycleResult.hypothesisId,
          btSharpe: autoCycle.lastCycleResult.btSharpe,
          btDeflatedSharpe: autoCycle.lastCycleResult.btDeflatedSharpe,
          btVerdict: autoCycle.lastCycleResult.btVerdict,
          metaVerdict: autoCycle.lastCycleResult.metaVerdict,
          metaNotes: autoCycle.lastCycleResult.metaNotes,
          // Surface the AST-gate-skip flag. Previously this was dropped from
          // the summary, so even when the orchestrator recorded it, the UI
          // had no way to see it. Caught in the third audit pass.
          astGateSkipped: autoCycle.lastCycleResult.astGateSkipped ?? false,
          status: autoCycle.lastCycleResult.status,
          durationMs: autoCycle.lastCycleResult.durationMs,
        }
      : null,
    error: autoCycle.error,
    timestamp: new Date().toISOString(),
    // VIX thresholds surfaced so the UI can render "high-vol > 25, quiet < 15".
    thresholds: {
      highVolVix: HIGH_VOL_VIX_THRESHOLD,
      quietVolVix: QUIET_VOL_VIX_THRESHOLD,
      highVolIntervalMin: HIGH_VOL_INTERVAL_MIN,
      quietIntervalMin: QUIET_INTERVAL_MIN,
      pollIntervalMs: REGIME_POLL_INTERVAL_MS,
    },
  });
}
