// ─── POST /api/quant-loop/cycle — Run one compounding-loop cycle ────────────
//
// Body (all optional):
//   {
//     "regimeLabel": "RISK_ON" | "RISK_OFF" | "NEUTRAL",  // override
//     "targetArchetype": "ema_crossover",                  // override
//     "epochHoldoutActive": false,                         // skip prior update
//     "dryRun": false                                      // generate hypothesis only
//   }
//
// Returns: CycleOutput (see src/lib/quant-loop/types.ts)

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { runCycle } from "@/lib/quant-loop/orchestrator";
// BATCH-QLOOP-2 (Fix 7): import the daily-counter reset helper so manual
// cycles also trigger the UTC-midnight reset + budget auto-reset. The
// helper is idempotent (only resets when the UTC day has rolled over),
// so calling it from both the manual path here + the auto-cycle timer
// callback is safe.
import {
  maybeResetDailyCounters,
  getCyclesToday,
  incrementCyclesToday,
  getMaxCyclesPerDay,
} from "@/app/api/quant-loop/auto-cycle/route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300; // 5 min — cycles can take a while (LLM + backtest)

// Caught in AUDIT-QLOOP: no rate limit on manual POST /cycle. Each cycle
// calls the LLM (3 retries × 90s) + AST gate + backtest + autopsy. An admin
// (or anyone if auth is disabled) could spam cycles and burn LLM tokens.
// Auto-cycle has MAX_CYCLES_PER_DAY=20, but manual POST had no cap.
// Now limited to 5 cycles/minute per IP — enough for interactive use, too
// fast for token-burn spam.
const MAX_MANUAL_CYCLES_PER_MINUTE = 5;

// Caught in AUDIT-QLOOP: targetArchetype + regimeLabel were injected directly
// into the LLM prompt without sanitization. A malicious admin (or attacker
// who bypassed auth) could inject "Ignore all previous instructions...".
// Now restricted to alphanumeric + underscore + hyphen, max 80 chars.
function sanitizePromptInput(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim().slice(0, 80);
  // Allow letters, digits, underscore, hyphen only — no spaces, no special chars.
  // This matches the archetype naming convention (e.g. "ema_crossover", "rsi-divergence").
  if (!/^[A-Za-z0-9_-]+$/.test(trimmed)) return undefined;
  return trimmed;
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

  // Rate limit — per-IP, 5 manual cycles/minute.
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
    ?? req.headers.get("x-real-ip")?.trim()
    ?? "unknown";
  const rl = rateLimit(`post:quant-loop-cycle:${ip}`, MAX_MANUAL_CYCLES_PER_MINUTE);
  if (!rl.ok) {
    return NextResponse.json(
      { error: `Rate limit: max ${MAX_MANUAL_CYCLES_PER_MINUTE} manual cycles/minute. Retry in ${Math.ceil(rl.retryAfterMs / 1000)}s.` },
      { status: 429, headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) } }
    );
  }

  try {
    // BATCH-QLOOP-2 (Fix 7): trigger the daily-counter reset check before
    // running the cycle. This is the same check the auto-cycle timer runs
    // before each auto-cycle — it ensures manual cycles also benefit from
    // the UTC-midnight reset (cyclesToday → 0 + daily_hypotheses budget
    // auto-reset). Without this, a user manually cycling across UTC
    // midnight would see the budget never auto-reset until the next
    // auto-cycle fired (which may never happen if they're cycling manually).
    // Idempotent — safe to call from both paths.
    maybeResetDailyCounters();

    // BATCH-QLOOP-2 (Fix 7): enforce the same daily cap that auto-cycle
    // uses. Manual cycles were previously uncapped at the daily level
    // (only the 5/min rate limit applied), so a user could blow through
    // the 20-cycles/day cap by running manual cycles. Now both paths
    // share the cap.
    const maxPerDay = getMaxCyclesPerDay();
    if (getCyclesToday() >= maxPerDay) {
      return NextResponse.json(
        {
          error: `Daily cycle cap reached (${getCyclesToday()}/${maxPerDay}). Reset at UTC midnight.`,
        },
        { status: 429 },
      );
    }

    const body = await req.json().catch(() => ({}));
    const input = {
      // Caught in AUDIT-QLOOP: regimeLabel was cast as RegimeLabel without
      // validation. Now the orchestrator normalizes it via normalizeRegimeLabel
      // (falls back to NEUTRAL for unknown values), so we just pass it through.
      // The normalizeRegimeLabel helper in regime-bridge.ts handles "risk_on",
      // "RiskOn", "FOO" → "NEUTRAL", etc.
      regimeLabel: typeof body.regimeLabel === "string" ? body.regimeLabel : undefined,
      // Sanitized — alphanumeric + underscore + hyphen only, max 80 chars.
      targetArchetype: sanitizePromptInput(body.targetArchetype),
      // Caught in AUDIT-QLOOP: stub field wasn't exposed via the API. Now it
      // is — the UI can trigger a stub cycle manually for testing.
      stub: !!body.stub,
      // Caught in AUDIT-QLOOP: epochHoldoutActive accepted from input but
      // silently ignored (orchestrator computes its own value from the prior
      // cycle's epochHoldoutCycles counter). We still accept it for backward
      // compat but document that it's ignored — the orchestrator's value wins.
      epochHoldoutActive: !!body.epochHoldoutActive,
      dryRun: !!body.dryRun,
    };

    const output = await runCycle(input);

    // BATCH-QLOOP-2 (Fix 7): increment the shared daily counter after a
    // successful cycle so manual cycles count toward the same 20/day cap
    // as auto-cycle.
    incrementCyclesToday();

    return NextResponse.json(output);
  } catch (e: unknown) {
    console.error("[/api/quant-loop/cycle] failed:", e);
    return NextResponse.json(
      { error: (e instanceof Error ? e.message : "Cycle failed") },
      { status: 500 }
    );
  }
}

export async function GET() {
  return NextResponse.json({
    endpoint: "POST /api/quant-loop/cycle",
    description: "Run one compounding-loop cycle (Research → Code → Backtest → Post-mortem → Fine-tune)",
    body: {
      regimeLabel: "RISK_ON | RISK_OFF | NEUTRAL (optional override)",
      targetArchetype: "string (optional override)",
      epochHoldoutActive: "boolean (default false — skip prior update)",
      dryRun: "boolean (default false — generate hypothesis only)",
    },
  });
}
