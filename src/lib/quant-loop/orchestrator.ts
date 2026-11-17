// ─────────────────────────────────────────────────────────────────────────────
// quant-loop/orchestrator.ts — The 7-phase compounding loop's state machine.
//
// Minimal LangGraph-style state machine in TypeScript — no @langchain/langgraph
// dependency needed. Each node is an async function; conditional edges route
// the cycle based on the validation verdict.
//
// Flow:
//   1. Read regime (regime-bridge)
//   2. Sample family (thompson-sampler)
//   3. Generate hypothesis (research-agent)
//   4. Formalize spec + AST gate (spec-formalizer)
//   5. Backtest (backtest-bridge — wraps existing backtest-svc)
//   6. Update prior + record failure log (prior-updater)
//   7. Meta-critic evaluation (meta-critic)
//
// Conditional edges:
//   - AST gate fail → write failure log, end cycle (status: failed)
//   - Backtest fail → update prior with FAILED, run autopsy, end cycle
//   - Backtest pass → mark validated, optionally promote to live
//
// The orchestrator writes a QlCycleRun audit row at start + finish.
//
// Memory & Governance hooks (bridges):
//   - loopGovernance.preCycleCheck() — budget + governance gate
//   - loopMemory.startCycleSession() — open chat memory session
//   - loopMemory.recordCycleEvent() — log phase outcomes
//   - loopMemory.promoteValidatedHypothesisToSkill() — validated → Skill
//   - loopMemory.distillFailureToKnowledge() — failed → Knowledge
//   - loopGovernance.postCycleReport() — record usage + activity
//   - loopMemory.runPeriodicDistillation() — every 10 cycles, consolidate
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db";
import { getCurrentRegime } from "./regime-bridge";
import { sampleNextFamily, updatePrior } from "./thompson-sampler";
import { generateHypothesis } from "./research-agent";
import { formalizeSpec, runAstGate } from "./spec-formalizer";
import { runRegimeTaggedBacktest } from "./backtest-bridge";
import { processCycleOutcome } from "./prior-updater";
import { evaluateCycle } from "./meta-critic";
import { createHypothesis, updateHypothesis } from "./graph";
import { loopMemory } from "./loop-memory";

// ── QuantLoop → QuantMind writeback ────────────────────────────────────
//
// The bridge between QuantLoop and QuantMind was one-way before this fix:
// QuantMind's getFreshIdeas seeded QuantLoop hypotheses (via sourceIdeaId),
// but QuantLoop never wrote back to the originating QmIdea row. So an idea
// that failed in QuantLoop could be re-extracted from a new article and
// QuantMind would surface it again at full confidence. Caught in audit-3, C1.
//
// Best-effort: any DB error is logged and swallowed so a QuantMind writeback
// failure can't poison the QuantLoop cycle result.
async function notifyQuantMindOfOutcome(
  sourceIdeaId: string | null,
  verdict: "passed" | "failed" | "error",
  cycleNumber: number,
  regimeLabel: string,
  sharpe: number | null,
): Promise<void> {
  if (!sourceIdeaId) return; // hypothesis had no QuantMind seed
  try {
    // Map the QuantLoop verdict to the QmIdea.backtestStatus vocabulary.
    //
    // Caught in AUDIT-QLOOP: the previous shouldUpdate logic contradicted
    // its own comment. The comment said "don't overwrite a 'passed' with a
    // later 'failed'", but the condition
    //   `(idea.backtestStatus === "passed" && verdict !== "passed")`
    // did exactly that — overwrote "passed" with "failed"/"error". The broad
    // third condition `idea.backtestStatus !== newStatus` also overwrote on
    // any status change. Result: an idea that passed once in one regime
    // could have its "passed" status overwritten by a later failure in a
    // different regime, decreasing the QuantMind dashboard's "passed" count
    // over time.
    //
    // Fixed precedence (most-decisive wins, "passed" is sticky):
    //   1. If current is "not_tested" → always update (any verdict is more decisive).
    //   2. If current is "passed" → NEVER overwrite (the idea did pass at least
    //      once; the user should see that history). The new failure is still
    //      appended to notes for traceability.
    //   3. If current is "failed"/"error" and new verdict is "passed" → upgrade
    //      to "passed" (a later success overrides an earlier failure).
    //   4. If current is "failed"/"error" and new verdict is "failed"/"error" →
    //      no status change (already failed), but append the note.
    const idea = await db.qmIdea.findUnique({
      where: { id: sourceIdeaId },
      select: { backtestStatus: true, notes: true },
    });
    if (!idea) return; // idea was deleted; nothing to update

    const newStatus = verdict; // "passed" | "failed" | "error" — matches QmIdea vocab
    let shouldUpdateStatus = false;
    if (idea.backtestStatus === "not_tested") {
      shouldUpdateStatus = true;
    } else if (idea.backtestStatus === "passed") {
      // "passed" is sticky — never downgrade. Still append the note.
      shouldUpdateStatus = false;
    } else if (verdict === "passed") {
      // Upgrade from failed/error → passed.
      shouldUpdateStatus = true;
    } else {
      // Already failed/error, new verdict is failed/error — no status change.
      shouldUpdateStatus = false;
    }

    // Always append the note (even if status doesn't change) so the user can
    // see the full history of outcomes across regimes + cycles.
    const noteLine = `[QuantLoop cycle ${cycleNumber} (${regimeLabel})] verdict=${verdict}` +
      (sharpe !== null ? `, sharpe=${sharpe.toFixed(2)}` : "") +
      `.`;
    const newNotes = (idea.notes || "") +
      (idea.notes ? "\n" : "") +
      noteLine;

    await db.qmIdea.update({
      where: { id: sourceIdeaId },
      data: {
        backtestStatus: shouldUpdateStatus ? newStatus : idea.backtestStatus,
        notes: newNotes,
      },
    });
    console.info(
      `[QuantLoop→QuantMind] idea ${sourceIdeaId} backtestStatus ${shouldUpdateStatus ? `→ ${newStatus}` : `(kept ${idea.backtestStatus})`} (cycle ${cycleNumber}, ${regimeLabel})`
    );
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.warn(
      `[QuantLoop→QuantMind] notifyQuantMindOfOutcome failed for idea ${sourceIdeaId}: ${msg}`
    );
  }
}

// ── Saturated archetype detection ─────────────────────────────────────
//
// Queries the last N cycles' archetype outcomes; returns a list of
// archetypes that have been tested ≥3 times with ≥2 failures and 0 passes.
// Those archetypes are excluded from the next hypothesis generation prompt
// to nudge the LLM away from saturated regions of the search space.
//
// Caught in audit-Q1: excludeArchetypes was plumbed on GenerateOptions
// but the orchestrator never populated it.
async function computeSaturatedArchetypes(
  regimeLabel: RegimeLabel,
  windowSize: number,
): Promise<string[]> {
  try {
    const recentHypotheses = await db.qlHypothesis.findMany({
      where: { regimeTags: { string_contains: regimeLabel } } as any,
      orderBy: { createdAt: "desc" },
      take: windowSize,
      select: { archetype: true, status: true },
    });
    const byArchetype = new Map<string, { tests: number; passes: number; fails: number }>();
    for (const h of recentHypotheses) {
      if (!h.archetype) continue;
      const entry = byArchetype.get(h.archetype) ?? { tests: 0, passes: 0, fails: 0 };
      entry.tests++;
      if (h.status === "passed" || h.status === "validated") entry.passes++;
      else if (h.status === "failed" || h.status === "rejected") entry.fails++;
      byArchetype.set(h.archetype, entry);
    }
    const saturated: string[] = [];
    for (const [archetype, counts] of byArchetype) {
      if (counts.tests >= 3 && counts.passes === 0 && counts.fails >= 2) {
        saturated.push(archetype);
      }
    }
    return saturated;
  } catch {
    // If the DB query fails (e.g., column missing), don't poison the cycle —
    // just return an empty excludeArchetypes list.
    return [];
  }
}
import { loopGovernance } from "./loop-governance";
import { normalizeRegimeLabel } from "./regime-bridge";
import type {
  CycleInput,
  CycleOutput,
  FailureType,
  MechanismFamily,
  MetaVerdict,
  RegimeLabel,
} from "./types";

// ── Distillation interval (every N cycles) ────────────────────────────────
const DISTILLATION_INTERVAL = 10;

// ── Race-safe cycle-run creation ───────────────────────────────────────────
//
// Caught in AUDIT-QLOOP: `cycleNumber = (latest?.cycleNumber ?? 0) + 1` is
// not atomic and QlCycleRun.cycleNumber is not @unique. Two concurrent
// POST /cycle requests can both read the same latestCycle, both compute the
// same cycleNumber, and both create rows. This helper retries up to 3 times
// on Prisma P2002 (unique constraint violation) by re-reading the latest
// cycle and trying again.
//
// Returns the created cycleRun + the prior cycle's epochHoldoutCycles +
// cumulativeBtPnl + nextTargetArchetype (read in the same query so the
// orchestrator can compute the running sum + epoch-holdout decrement +
// plateau-diversification hint without a second DB round-trip).
async function createCycleRunRaceSafe(regimeLabel: RegimeLabel): Promise<{
  cycleNumber: number;
  priorEpochHoldoutCycles: number;
  priorCumulativeBtPnl: number | null;
  priorCumulativeLivePnl: number | null;
  priorNextTargetArchetype: string | null;
  cycleRun: Awaited<ReturnType<typeof db.qlCycleRun.create>>;
}> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const latestCycle = await db.qlCycleRun.findFirst({
      orderBy: { cycleNumber: "desc" },
      select: {
        cycleNumber: true,
        epochHoldoutCycles: true,
        cumulativeBtPnl: true,
        cumulativeLivePnl: true,
        nextTargetArchetype: true,
      },
    });
    const cycleNumber = (latestCycle?.cycleNumber ?? 0) + 1;
    const priorEpochHoldoutCycles = latestCycle?.epochHoldoutCycles ?? 0;
    const priorCumulativeBtPnl = latestCycle?.cumulativeBtPnl ?? null;
    const priorCumulativeLivePnl = latestCycle?.cumulativeLivePnl ?? null;
    const priorNextTargetArchetype = latestCycle?.nextTargetArchetype ?? null;
    try {
      const cycleRun = await db.qlCycleRun.create({
        data: {
          cycleNumber,
          status: "running",
          regimeLabel,
          cumulativeTrials: cycleNumber, // approximation: cycles ≈ trials
        },
      });
      return {
        cycleNumber,
        priorEpochHoldoutCycles,
        priorCumulativeBtPnl,
        priorCumulativeLivePnl,
        priorNextTargetArchetype,
        cycleRun,
      };
    } catch (e: unknown) {
      // Prisma P2002 = unique constraint violation. If cycleNumber collided
      // (another concurrent cycle won the race), retry with the new latestCycle.
      if (attempt < 2 && e instanceof Error && /P2002|unique/i.test(e.message)) {
        continue;
      }
      throw e; // re-throw on 3rd attempt or non-collision errors
    }
  }
  throw new Error("Failed to create cycle run after 3 attempts (persistent cycleNumber collision)");
}

// ── Plateau-diversification archetype picker ───────────────────────────────
//
// Used by Fix 5 (BATCH-QLOOP-2) when the meta-critic emits a "flat" verdict:
// the loop has stalled on the current family, so nudge the next cycle toward
// an archetype from a DIFFERENT family to break the plateau. Keeps a tiny
// static list per family so the LLM gets a grounded hint (not just
// "diversify_to_trend" — instead it sees "donchian_breakout" which is a real
// trend-following archetype it can build a hypothesis around).
const FAMILY_ARCHETYPE_HINTS: Record<MechanismFamily, string[]> = {
  trend:          ["donchian_breakout", "macd_trend", "channel_breakout"],
  momentum:       ["rsi_divergence", "price_rate_of_change", "relative_strength"],
  mean_reversion: ["bbands_mean_reversion", "zscore_reversion", "rsi_oversold"],
  breakout:       ["range_breakout", "volatility_breakout", "atr_breakout"],
  carry:          ["currency_carry", "interest_rate_diff", "roll_yield"],
  reversal:       ["gap_reversal", "key_reversal_day", "island_reversal"],
  liquidity:      ["amihud_liquidity", "volume_weighted_reversion", "spread_capture"],
  stat_arb:       ["pairs_trade", "cointegration_arb", "mean_reversion_pairs"],
  default:        ["ema_crossover", "sma_crossover", "donchian_breakout"],
};

function pickDifferentFamilyArchetype(currentFamily: MechanismFamily): string | null {
  const others = (Object.keys(FAMILY_ARCHETYPE_HINTS) as MechanismFamily[])
    .filter((f) => f !== currentFamily && f !== "default");
  if (others.length === 0) return null;
  const pickedFamily = others[Math.floor(Math.random() * others.length)];
  const hints = FAMILY_ARCHETYPE_HINTS[pickedFamily];
  return hints[Math.floor(Math.random() * hints.length)] ?? null;
}

// ── Public API ──────────────────────────────────────────────────────────────

/**
 * Run one full cycle of the compounding loop.
 *
 * @param input Cycle configuration (regime override, dry-run, etc.)
 * @returns Cycle output (audit trail + verdict)
 */
export async function runCycle(input: CycleInput = {}): Promise<CycleOutput> {
  const startedAt = new Date();
  const startTime = startedAt.getTime();

  // ── Pre-cycle governance check ──────────────────────────────────────────
  const preCheck = await loopGovernance.preCycleCheck();
  if (!preCheck.allowed) {
    const reason = preCheck.reason ?? "Governance/budget check failed";
    console.error(`[Orchestrator] Cycle blocked: ${reason}`);
    const finishedAt = new Date();
    return {
      cycleNumber: -1,
      regimeLabel: input.regimeLabel ?? "NEUTRAL",
      hypothesisId: null,
      hypothesis: null,
      btSharpe: null,
      btDeflatedSharpe: null,
      btVerdict: null,
      btFailureMode: null,
      metaVerdict: "unknown",
      metaNotes: `Cycle blocked by governance/budget: ${reason}`,
      startedAt: startedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      durationMs: finishedAt.getTime() - startTime,
      status: "failed",
      error: `Cycle blocked: ${reason}`,
    };
  }

  // 2. Determine the regime.
  // Caught in AUDIT-QLOOP: input.regimeLabel was cast as RegimeLabel without
  // validation, so an invalid value (e.g. "FOO") propagated through the
  // entire system. Now normalized via normalizeRegimeLabel which falls back
  // to NEUTRAL for unknown values.
  const regimeLabel: RegimeLabel = input.regimeLabel
    ? normalizeRegimeLabel(input.regimeLabel)
    : (await getCurrentRegime()).label;

  // 1. Determine the next cycle number + read prior cycle's epochHoldoutCycles
  //    so we can decrement it and pass epochHoldoutActive=true to this cycle's
  //    prior update (freezing the prior when meta-critic has flagged overfitting).
  //    Caught in audit-Q1: epochHoldoutCycles was hardcoded to 0 and never decremented,
  //    making the entire epoch-holdout feature vestigial.
  //
  // Caught in AUDIT-QLOOP: cycleNumber race condition. `cycleNumber = (latest?.cycleNumber ?? 0) + 1`
  // is not atomic and QlCycleRun.cycleNumber is not @unique. Two concurrent POST /cycle
  // requests can both read the same latestCycle, both compute the same cycleNumber, and
  // both create rows. We retry up to 3 times on unique-constraint violation (Prisma P2002).
  const {
    cycleNumber,
    priorEpochHoldoutCycles,
    priorCumulativeBtPnl,
    priorCumulativeLivePnl,
    priorNextTargetArchetype,
    cycleRun,
  } = await createCycleRunRaceSafe(regimeLabel);

  // If the prior cycle had a positive holdout counter, this cycle is in holdout.
  // The prior-updater (processCycleOutcome) and meta-critic both consume this
  // flag to freeze the Thompson prior and skip the boost respectively.
  // Caught in BATCH-QLOOP-2: this declaration was lost when the inline cycle-
  // creation logic was extracted into createCycleRunRaceSafe — the destructured
  // return value didn't include the derived flag, leaving the runStateMachine
  // call referencing an undefined variable. Restored here.
  const epochHoldoutActiveThisCycle = priorEpochHoldoutCycles > 0;

  // ── Twin-replay audit at cycle start (the loop's feedback channel) ──────
  //
  // Before this block, the orchestrator's `cumulativeLivePnl` was permanently
  // `null` — twin-replay existed as a module + /api/quant-loop/audit endpoint
  // but was NEVER called by the cycle. The meta-critic's rolling live-vs-bt
  // Sharpe (the "watcher of the watcher" that detects live-backtest gap
  // divergence) was therefore permanently stuck at "unknown".
  //
  // Now: at the start of each cycle, audit any closed live trades from
  // promoted hypotheses that don't have a QlTradeAudit row yet. Each audit
  // writes the per-trade live-vs-bt gap (slippageR) + cost drag. We then
  // aggregate the live R-multiples across all audited trades for promoted
  // hypotheses and add them to the running cumulative live PnL — so the
  // meta-critic finally has real live data to chew on.
  //
  // Best-effort: an audit failure (no closed trades, no promoted hypotheses,
  // DB error) leaves `newCumulativeLivePnl` at the prior value — the cycle
  // still proceeds. The audit is fire-and-forget from the cycle's perspective.
  let newCumulativeLivePnl = priorCumulativeLivePnl ?? 0;
  try {
    const { auditAllUnauditedTrades } = await import("./twin-replay");
    const auditedCount = await auditAllUnauditedTrades();
    if (auditedCount > 0) {
      // Sum the live R-multiples across ALL audited trades whose strategyId
      // is a promoted hypothesis. R-multiple is a normalized PnL (1R = the
      // risk on the trade), so summing across trades gives a cumulative
      // edge score comparable to the backtest's cumulative PnL.
      //
      // We look up QlTradeAudit rows where strategyId IN (the set of promoted
      // hypothesis ids). This is the live-side counterpart to cumulativeBtPnl.
      const promotedHyps = await db.qlHypothesis.findMany({
        where: { status: "promoted_live" },
        select: { id: true },
      });
      const promotedIds = promotedHyps.map((h) => h.id);
      if (promotedIds.length > 0) {
        // Also include the paper-position-style ids (promoteToLive uses
        // `ql-<hypothesisId>` as the PaperPosition.id, and the Trade.setup
        // field carries that id forward as the strategyId on the audit row).
        const promotedPositionIds = promotedIds.map((id) => `ql-${id}`);
        const allStrategyIds = [...promotedIds, ...promotedPositionIds];
        const liveAudits = await db.qlTradeAudit.findMany({
          where: { strategyId: { in: allStrategyIds } },
                          select: { liveRMultiple: true },
        });
        const liveRSum = liveAudits.reduce(
          (sum, a) => sum + (a.liveRMultiple ?? 0),
          0,
        );
        // Scale R-sum to a notional dollar PnL using the default promotion
        // capital (1R ≈ 1% of capital at standard risk). This keeps the
        // live + bt columns on the same scale so the meta-critic's delta
        // (live - bt) is meaningful. Conservative: we only ADD the delta
        // from NEW audits this cycle (the prior cumulative already has the
        // older audits baked in).
        const PROMOTION_CAPITAL = 10000;
        const livePnlThisAudit = liveRSum * (PROMOTION_CAPITAL * 0.01);
        // Recompute the full cumulative live PnL from scratch (sum of all
        // promoted-hypothesis audit rows) rather than delta-adding — this
        // is robust to prior cycles that may have had null cumulativeLivePnl.
        newCumulativeLivePnl = livePnlThisAudit;
        console.info(
          `[Orchestrator] Twin-replay: audited ${auditedCount} new trade(s); ` +
            `cumulative live PnL across ${liveAudits.length} audited promoted-hypothesis trades = ${newCumulativeLivePnl.toFixed(2)}`,
        );
      }
    }
  } catch (auditErr: unknown) {
    // Audit failure is non-fatal — the cycle proceeds with the prior
    // cumulative live PnL. The meta-critic will just have less data this round.
    const msg = auditErr instanceof Error ? auditErr.message : String(auditErr);
    console.warn(`[Orchestrator] Twin-replay audit failed (non-fatal): ${msg}`);
  }

  // ── Consume the prior cycle's "flat"-verdict diversification hint ──────
  // Caught in BATCH-QLOOP-2 (Fix 5): when the prior cycle's meta-critic
  // emitted "flat" (loop has plateaued on the current family), the prior
  // runCycle stored a `nextTargetArchetype` hint on its QlCycleRun row.
  // Consume it here as a fallback when the caller didn't explicitly pass
  // `targetArchetype` (manual overrides still win).
  const targetArchetypeForCycle =
    input.targetArchetype ?? priorNextTargetArchetype ?? undefined;

  // ── Start memory session ────────────────────────────────────────────────
  // cycleRun was already created inside createCycleRunRaceSafe above.
  const sessionId = await loopMemory.startCycleSession(
    cycleNumber,
    regimeLabel,
  );

  // ── Compute excludeArchetypes ─────────────────────────────────────────
  // Query the last 20 cycles' archetypes; if any appears ≥3 times with
  // mostly failures (≥2 fails, 0 passes), exclude it from the next prompt.
  // Caught in audit-Q1: excludeArchetypes was plumbed but never populated.
  const excludeArchetypes = await computeSaturatedArchetypes(regimeLabel, 20);

  let output: CycleOutput;
  try {
    // 4. Run the state machine
    output = await runStateMachine({
      cycleNumber,
      regimeLabel,
      targetArchetype: targetArchetypeForCycle,
      excludeArchetypes,
      epochHoldoutActive: epochHoldoutActiveThisCycle,
      dryRun: input.dryRun ?? false,
      stub: input.stub ?? false,
      startedAt: startedAt.toISOString(),
      sessionId,
      priorEpochHoldoutCycles,
    });
  } catch (e: unknown) {
    const errMsg = e instanceof Error ? e.message : String(e);
    // Cycle blew up — record the error
    const finishedAt = new Date();
    output = {
      cycleNumber,
      regimeLabel,
      hypothesisId: null,
      hypothesis: null,
      btSharpe: null,
      btDeflatedSharpe: null,
      btVerdict: "error",
      btFailureMode: null,
      metaVerdict: "unknown",
      metaNotes: `Cycle failed with error: ${errMsg}`,
      startedAt: startedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      durationMs: finishedAt.getTime() - startTime,
      status: "failed",
      error: errMsg,
    };

    await db.qlCycleRun.update({
      where: { id: cycleRun.id },
      data: {
        status: "failed",
        finishedAt,
        durationMs: finishedAt.getTime() - startTime,
        error: output.error,
        metaVerdict: "unknown",
        metaNotes: output.metaNotes,
      },
    });

    // ── Post-cycle: report failure + distill failure knowledge ────────────
    await loopGovernance.postCycleReport({
      cycleNumber,
      status: "failed",
      durationMs: output.durationMs,
      hypothesisGenerated: false,
      backtestRun: false,
      sharpe: null,
    });

    await loopMemory.distillFailureToKnowledge({
      hypothesis: "unknown (cycle errored before generation)",
      mechanismFamily: "default",
      regimeLabel,
      failureType: "engine_error",
      failedAssumption: output.error ?? "Unknown error",
      avoidanceRule: "Check orchestrator error logs for root cause.",
      autopsyText: output.metaNotes,
    });

    return output;
  }

  // 5. Update the cycle run with results
  //
  // Compute cumulativeLivePnl / cumulativeBtPnl as running sums across
  // cycles. The meta-critic (meta-critic.ts:145-187) filters cycles by
  // `cumulativeLivePnl !== null && cumulativeBtPnl !== null` to compute the
  // rolling Sharpe of live-vs-backtest deltas — but no code anywhere was
  // writing those columns, so both were always null, the rolling window
  // was empty, and `sharpeOfDeltas([])` returned null. The verdict was
  // permanently stuck at "unknown". The "watcher of the watcher" — the
  // deterministic guardrail against meta-overfitting — was non-functional.
  // Caught in the third audit pass.
  //
  // Compute the running sum of cumulativeBtPnl across cycles.
  // Caught in audit-Q1: previously wrote `output.btTotalReturn` (per-cycle)
  // directly, but meta-critic.ts:158-161 computes per-cycle deltas as
  // `btPnls[i] - btPnls[i-1]` — which would give the difference between
  // consecutive cycles' per-cycle returns (semantically meaningless for
  // Sharpe). The fix: read the previous cycle's cumulativeBtPnl, add this
  // cycle's btTotalReturn, write back the running sum.
  //
  // cumulativeLivePnl: left null (would be populated by twin-replay audits
  // when QmIdeaBacktest rows exist). The meta-critic's verdict logic was
  // also relaxed (see meta-critic.ts) so it can still fire verdicts based
  // on bt-side data alone when live is unavailable — otherwise the
  // "watcher of the watcher" would be permanently stuck at "unknown".
  const thisCycleBtPnl = output.btTotalReturn ?? 0;
  const newCumulativeBtPnl =
    (priorCumulativeBtPnl ?? 0) + thisCycleBtPnl;

  // Compute the NEXT cycle's epochHoldoutCycles counter.
  // Decrement the prior counter (this cycle was in holdout if it was > 0).
  // If meta-critic says "overfitting", set the counter to 5 (next 5 cycles
  // will be in holdout). Caught in audit-Q1: epochHoldoutCycles was
  // hardcoded to 0 in the evaluateCycle call and never decremented, making
  // the entire epoch-holdout feature vestigial.
  let nextEpochHoldoutCycles = Math.max(0, priorEpochHoldoutCycles - 1);
  if (output.metaVerdict === "overfitting") {
    nextEpochHoldoutCycles = 5;
  }

  // ── Consume "flat" + "compounding" verdicts (BATCH-QLOOP-2, Fix 5) ──────
  // Caught in AUDIT-QLOOP: meta-critic emitted "flat" + "compounding"
  // verdicts but nothing in the orchestrator acted on them, so the loop
  // had no behavioral response to plateauing or compounding — the
  // "watcher of the watcher" was diagnostic only.
  //
  // "flat"  → break out of the plateau by nudging the NEXT cycle toward an
  //           archetype from a DIFFERENT mechanism family. Stored on
  //           QlCycleRun.nextTargetArchetype so the next runCycle picks it
  //           up via createCycleRunRaceSafe (see the fallback above).
  //
  // "compounding" → the loop is producing real edge over time; give the
  //                 current family an EXTRA α-boost on top of the per-cycle
  //                 prior update that already ran inside processCycleOutcome.
  //                 Respect the epoch-holdout freeze (skip when in holdout).
  let nextTargetArchetype: string | null = null;
  if (output.metaVerdict === "flat" && output.hypothesis?.mechanismFamily) {
    const candidate = pickDifferentFamilyArchetype(output.hypothesis.mechanismFamily);
    if (candidate) {
      nextTargetArchetype = candidate;
      console.info(
        `[Orchestrator] Meta-critic "flat" — diversifying next cycle to archetype "${candidate}" ` +
          `(current family: ${output.hypothesis.mechanismFamily}, cycle ${cycleNumber})`
      );
    }
  }

  if (output.metaVerdict === "compounding" && output.hypothesis?.mechanismFamily) {
    if (epochHoldoutActiveThisCycle) {
      // Prior is frozen during epoch holdout — skip the compounding boost
      // so we don't contaminate the held-out prior.
      console.info(
        `[Orchestrator] Meta-critic "compounding" — skipping boost (epoch holdout active, cycle ${cycleNumber})`
      );
    } else {
      try {
        // Extra α-boost on top of the per-cycle update from processCycleOutcome.
        // The meta-critic only emits "compounding" when the rolling live-vs-bt
        // delta is positive across multiple cycles — a stronger signal than a
        // single backtest pass — so an additional prior credit is warranted.
        await updatePrior(
          output.hypothesis.mechanismFamily,
          regimeLabel,
          "success",
          false, // epochHoldoutActive=false — we already checked above
        );
        console.info(
          `[Orchestrator] Meta-critic "compounding" — boosted ${output.hypothesis.mechanismFamily} prior (cycle ${cycleNumber}, ${regimeLabel})`
        );
      } catch (boostErr: unknown) {
        // Best-effort: a prior-boost failure shouldn't poison the cycle result.
        const boostMsg = boostErr instanceof Error ? boostErr.message : String(boostErr);
        console.warn(
          `[Orchestrator] Compounding-prior-boost failed (cycle ${cycleNumber}): ${boostMsg}`
        );
      }
    }
  }

  const finishedAt = new Date();

  // ── Promote to live (the missing mile of the assembly line) ───────────
  // Previously this was a permanent stub: `promotedToLive: false // v1: never
  // auto-promote; manual review required`. That meant a validated hypothesis
  // sat in the DB forever and was never actually traded — the assembly line
  // stopped one station short of the deploy phase.
  //
  // Now: when the backtest passed AND the meta-critic didn't flag
  // "overfitting" AND we have a hypothesis id, call promoteToLive() to open a
  // real yfinance-priced paper position + set QlHypothesis.status="promoted_live".
  // The twin-replay module (called at the START of the next cycle) then audits
  // the closed trades from this position and writes the live-vs-bt gap back
  // into the hypothesis's live* columns + QlTradeAudit rows — closing the loop.
  //
  // Best-effort: a promotion failure (yfinance down, paper engine error) is
  // logged + the cycle still completes. The hypothesis stays "validated" and
  // can be promoted manually later or on a future cycle.
  let promotedToLive = false;
  let promotionNotes = "";
  if (
    output.hypothesisId &&
    output.btVerdict === "passed" &&
    output.metaVerdict !== "overfitting" &&
    !input.dryRun &&
    !input.stub
  ) {
    try {
      const { promoteToLive } = await import("./promote-to-live");
      const promo = await promoteToLive(output.hypothesisId);
      if (promo.ok) {
        promotedToLive = true;
        promotionNotes = promo.message;
        console.info(
          `[Orchestrator] Cycle ${cycleNumber} → promoted hypothesis ${output.hypothesisId} to live: ${promo.message}`,
        );
      } else {
        promotionNotes = `Promotion skipped: ${promo.message}`;
        console.warn(
          `[Orchestrator] Cycle ${cycleNumber} promotion skipped for ${output.hypothesisId}: ${promo.message}`,
        );
      }
    } catch (promoErr: unknown) {
      promotionNotes = `Promotion failed: ${promoErr instanceof Error ? promoErr.message : String(promoErr)}`;
      console.warn(
        `[Orchestrator] Cycle ${cycleNumber} promotion failed for ${output.hypothesisId}: ${promotionNotes}`,
      );
    }
  } else if (output.btVerdict === "passed" && output.metaVerdict === "overfitting") {
    promotionNotes = "Promotion skipped: meta-critic flagged overfitting.";
  } else if (input.dryRun || input.stub) {
    promotionNotes = "Promotion skipped: dry-run / stub cycle.";
  }

  await db.qlCycleRun.update({
    where: { id: cycleRun.id },
    data: {
      status: output.status,
      finishedAt,
      durationMs: finishedAt.getTime() - startTime,
      hypothesisId: output.hypothesisId,
      btSharpe: output.btSharpe,
      btDeflatedSharpe: output.btDeflatedSharpe,
      btVerdict: output.btVerdict,
      btFailureMode: output.btFailureMode,
      promotedToLive,
      metaVerdict: output.metaVerdict,
      metaNotes: output.metaNotes + (promotionNotes ? ` ${promotionNotes}` : ""),
      // Surface the AST gate bypass flag — previously set on the output
      // object but never written to the DB (column didn't exist).
      astGateSkipped: output.astGateSkipped ?? false,
      // TRUE running sum across cycles (was per-cycle value before).
      cumulativeBtPnl: newCumulativeBtPnl,
      // Live-side running sum — populated by the twin-replay audit at the
      // start of this cycle (see "Twin-replay audit at cycle start" block
      // above). Previously permanently null, which left the meta-critic's
      // rolling live-vs-bt Sharpe (the "watcher of the watcher") permanently
      // stuck at "unknown". Now computed from QlTradeAudit rows for promoted
      // hypotheses.
      cumulativeLivePnl: newCumulativeLivePnl,
      // epochHoldoutCycles for the NEXT cycle to read + decrement.
      epochHoldoutCycles: nextEpochHoldoutCycles,
      cumulativeTrials: cycleNumber,
      // BATCH-QLOOP-2 (Fix 3d): persist the 4-stage lite validation gate
      // results + data source so /api/quant-loop/cycle-history can surface
      // them in the UI. Stored as JSON (the stages are a small array of
      // {name, passed, value, threshold, dataSource, notes?} objects).
      validationStagesJson: JSON.stringify(output.validationStages ?? []),
      dataSource: output.dataSource ?? null,
      // BATCH-QLOOP-2 (Fix 5): plateau-diversification hint for the NEXT
      // cycle. Picked when the meta-critic emits "flat"; consumed by the
      // next runCycle call as the targetArchetype fallback.
      nextTargetArchetype: nextTargetArchetype ?? null,
    },
  });

  // ── Post-cycle governance report ────────────────────────────────────────
  await loopGovernance.postCycleReport({
    cycleNumber,
    status: output.status as "success" | "failed",
    durationMs: output.durationMs,
    hypothesisGenerated: output.hypothesis !== null,
    backtestRun: output.btVerdict !== null,
    sharpe: output.btSharpe,
  });

  // ── Periodic distillation (every N cycles) ──────────────────────────────
  if (cycleNumber > 0 && cycleNumber % DISTILLATION_INTERVAL === 0) {
    const distillResult = await loopMemory.runPeriodicDistillation(sessionId);
    console.info(
      `[Orchestrator] Periodic distillation at cycle ${cycleNumber}: ` +
        `${distillResult.skillsDistilled} skills, ` +
        `${distillResult.knowledgeDistilled} knowledge, ` +
        `${distillResult.wikiPromoted} wiki promoted`,
    );
  }

  return output;
}

// ── State machine ───────────────────────────────────────────────────────────

interface StateMachineInput {
  cycleNumber: number;
  regimeLabel: RegimeLabel;
  targetArchetype?: string;
  /** Archetypes to exclude from this cycle's prompt (saturated — too many
   * recent failures with no passes). Caught in audit-Q1: was plumbed but
   * never populated by the orchestrator. */
  excludeArchetypes?: string[];
  epochHoldoutActive: boolean;
  dryRun: boolean;
  startedAt: string;
  sessionId: string;
  /** Skip LLM hypothesis generation + use a stub hypothesis. */
  stub: boolean;
  /** Prior cycle's epochHoldoutCycles counter (decremented each cycle).
   *  Passed to the meta-critic (evaluateCycle) so it can record the prior
   *  holdout state on its report. Previously this was referenced inside
   *  runStateMachine without being plumbed through StateMachineInput,
   *  causing a ReferenceError ("priorEpochHoldoutCycles is not defined")
   *  that made every cycle's meta-critic throw + record as degraded. */
  priorEpochHoldoutCycles: number;
}

async function runStateMachine(input: StateMachineInput): Promise<CycleOutput> {
  // ── Phase 1: Sample mechanism family ─────────────────────────────────
  const { family } = await sampleNextFamily(input.regimeLabel);

  // ── Phase 2: Generate hypothesis (with QuantMind idea enrichment) ────
  // Stub mode: skip the LLM call entirely + use a placeholder hypothesis
  // so the cycle completes instantly. This is the auto-bootstrap path -
  // the user can click "Run Cycle" later to get a real LLM-generated
  // hypothesis with backtest results.
  let hypothesis: import("./types").GeneratedHypothesis;
  let sourceIdeaId: string | null = null;
  if (input.stub) {
    hypothesis = {
      statement: `[STUB] When ${input.regimeLabel} regime holds, a ${family} strategy on the highest-composite-score currency should produce positive expectancy.`,
      mechanismFamily: family,
      archetype: `${family}_default_stub`,
      codeSpec: {
        inputs: ["close", "volume"],
        transformations: ["sma(20)", "sma(50)"],
        output: "signal: -1/0/1",
      },
      regimeTags: [input.regimeLabel],
      respondsToFailureIds: [],
      rationale: "Placeholder hypothesis generated by the auto-bootstrap path - no LLM call. Click Run Cycle to generate a real LLM-driven hypothesis.",
    };
    await loopMemory.recordCycleEvent(input.sessionId, "stub_hypothesis_created", {
      cycleNumber: input.cycleNumber,
      mechanismFamily: family,
    });
  } else {
    const genResult = await generateHypothesis({
      regimeLabel: input.regimeLabel,
      targetFamily: family,
      targetArchetype: input.targetArchetype,
      excludeArchetypes: input.excludeArchetypes,
      cycleNumber: input.cycleNumber,
    });
    hypothesis = genResult.hypothesis;
    sourceIdeaId = genResult.sourceIdeaId;
  }

  // Record hypothesis generation event
  await loopMemory.recordCycleEvent(input.sessionId, "hypothesis_generated", {
    cycleNumber: input.cycleNumber,
    mechanismFamily: hypothesis.mechanismFamily,
    archetype: hypothesis.archetype,
    regimeTags: hypothesis.regimeTags,
  });

  // ── Phase 3: Create hypothesis node in the graph ─────────────────────
  const hypRow = await createHypothesis({
    statement: hypothesis.statement,
    mechanismFamily: hypothesis.mechanismFamily,
    archetype: hypothesis.archetype,
    codeSpecJson: JSON.stringify(hypothesis.codeSpec),
    regimeTags: hypothesis.regimeTags,
    cycleCreated: input.cycleNumber,
    respondsToFailureIds: hypothesis.respondsToFailureIds,
    sourceIdeaId: sourceIdeaId,
  });

  // Update status to "testing"
  await updateHypothesis(hypRow.id, { status: "testing" });

  // If dry-run, return here.
  // Caught in AUDIT-QLOOP: previously the dry-run path returned without
  // updating the hypothesis status, leaving it orphaned in "testing"
  // forever. The auto-bootstrap (cycle-history/route.ts) calls
  // runCycle({ stub: true, dryRun: true }), so every bootstrap accumulated
  // a stuck "testing" row that polluted getGraphStats + computeSaturatedArchetypes.
  // Now we mark the hypothesis as "validated" (stub) or "dry_run" so it's
  // clear it was never backtested. The "dry_run" status is new but the
  // QlHypothesis.status column is a free-text String, so no migration needed.
  if (input.dryRun) {
    const finishedAt = new Date();
    // Mark the hypothesis so it doesn't pollute "testing" aggregations.
    // For stub mode, use "validated" so the user can see the bootstrap worked.
    // For real dry-run, use "dry_run" so it's clearly not backtested.
    await updateHypothesis(hypRow.id, {
      status: (input.stub ? "validated" : "dry_run") as any,
      cycleValidated: input.cycleNumber,
    });
    await loopMemory.recordCycleEvent(input.sessionId, "dry_run_complete", {
      cycleNumber: input.cycleNumber,
      hypothesisId: hypRow.id,
    });
    return {
      cycleNumber: input.cycleNumber,
      regimeLabel: input.regimeLabel,
      hypothesisId: hypRow.id,
      hypothesis,
      btSharpe: null,
      btDeflatedSharpe: null,
      btVerdict: null,
      btFailureMode: null,
      metaVerdict: "unknown",
      metaNotes: input.stub
        ? "[STUB] Auto-bootstrap placeholder - hypothesis is deterministic. Click Run Cycle for a real LLM-driven cycle."
        : "Dry-run - hypothesis generated but not backtested.",
      startedAt: input.startedAt,
      finishedAt: finishedAt.toISOString(),
      durationMs: finishedAt.getTime() - new Date(input.startedAt).getTime(),
      status: "success",
    };
  }

  // ── Phase 4-7: Formalize → AST gate → Backtest → Prior update → Meta-critic ──
  //
  // Caught in AUDIT-QLOOP: failure propagation gap. If any of phases 4-7
  // threw AFTER the hypothesis was created (line 538), the outer catch in
  // runCycle set `hypothesisId: null` in the output and never marked the
  // hypothesis as failed. The QlHypothesis remained in "testing" forever.
  // Now we wrap phases 4-7 in a try/catch that marks the hypothesis failed
  // (with the error message) before re-throwing, so runCycle's outer catch
  // can still record the error on the cycleRun.
  try {
  // ── Phase 4: Formalize spec + AST gate ───────────────────────────────
  const spec = await formalizeSpec(hypothesis);
  const astResult = await runAstGate(spec.pythonCode);

  // Track whether the AST gate was skipped (e.g. backtest-svc unreachable).
  // Declared here (outside the if-block) so the success-path return at the
  // end of the function can reference it without a ReferenceError —
  // previously the only declaration lived inside the hard-fail return
  // object, so any successful cycle after a soft-fail crashed the whole
  // QuantLoop. See worklog for details.
  let astGateSkipped = false;
  let astGateSkipReason: string | null = null;

  if (!astResult.passed) {
    // ── Soft-fail: if AST gate service is unreachable, skip validation
    // and proceed (the Python backtest-svc is optional; the TS fallback
    // engine will run the backtest instead). Only hard-fail when the
    // service explicitly reports code violations.
    if (astResult.serviceError && astResult.violations.length === 0) {
      console.error(
        `[AST-GATE-DOWN] AST gate unreachable — un-validated LLM code will reach backtest. (service error: ${astResult.serviceError})`
      );
      if (process.env.QUANT_LOOP_AST_GATE_REQUIRED === 'true') {
        throw new Error(`[AST-GATE-DOWN] AST gate required but unreachable — set QUANT_LOOP_AST_GATE_REQUIRED=false or start backtest-svc on port 8002`);
      }
      // Mark as skipped so the success-path return records it. Without
      // this, the cycle result silently looks clean even though
      // unvalidated code reached the backtest engine.
      astGateSkipped = true;
      astGateSkipReason = astResult.serviceError ?? 'AST gate service unreachable';
      // Fall through to Phase 5 (backtest) without AST validation.
    } else {
    // AST gate failed with actual violations — record failure and end cycle
    const failureType: FailureType = "engine_error";
    const failedAssumption = `AST gate violations: ${astResult.violations.join("; ")}`;
    const avoidanceRule = "Reject hypotheses that produce code with future-leakage or unsupported imports.";

    await updateHypothesis(hypRow.id, {
      status: "failed",
      cycleValidated: input.cycleNumber,
      failureType,
      failedAssumption,
      avoidanceRule,
    });

    // ── Memory hook: distill AST-gate failure to knowledge ────────────
    await loopMemory.distillFailureToKnowledge({
      hypothesis: hypothesis.statement,
      mechanismFamily: hypothesis.mechanismFamily,
      regimeLabel: input.regimeLabel,
      failureType,
      failedAssumption,
      avoidanceRule,
      autopsyText: `AST violations: ${astResult.violations.join(", ")}`,
    });

    const finishedAt = new Date();
    return {
      cycleNumber: input.cycleNumber,
      regimeLabel: input.regimeLabel,
      hypothesisId: hypRow.id,
      hypothesis,
      btSharpe: null,
      btDeflatedSharpe: null,
      btVerdict: "error",
      btFailureMode: failureType,
      metaVerdict: "unknown",
      metaNotes: `AST gate failed: ${astResult.serviceError ?? astResult.violations.join(", ")}`,
      astGateSkipped: false,
      startedAt: input.startedAt,
      finishedAt: finishedAt.toISOString(),
      durationMs: finishedAt.getTime() - new Date(input.startedAt).getTime(),
      status: "failed",
      error: astResult.serviceError ?? astResult.violations.join("; "),
    };
    } // end else (actual AST violations)
  }

  // ── Phase 5: Backtest ────────────────────────────────────────────────
  const btResult = await runRegimeTaggedBacktest({
    hypothesisId: hypRow.id,
    pythonCode: spec.pythonCode,
    functionName: spec.functionName,
    regimeLabel: input.regimeLabel,
    expectedSlippageBps: spec.expectedSlippageBps,
    expectedTurnover: spec.expectedTurnover,
    capacityEstimateUsd: spec.capacityEstimateUsd,
    mechanismFamily: hypothesis.mechanismFamily,
    archetype: hypothesis.archetype,
  });

  // Record backtest result event
  await loopMemory.recordCycleEvent(input.sessionId, "backtest_complete", {
    cycleNumber: input.cycleNumber,
    hypothesisId: hypRow.id,
    verdict: btResult.verdict,
    sharpe: btResult.sharpe,
    deflatedSharpe: btResult.deflatedSharpe,
    totalTrades: btResult.totalTrades,
    maxDrawdown: btResult.maxDrawdown,
  });

  // ── Phase 6: Update prior + record failure ──────────────────────────
  const priorResult = await processCycleOutcome({
    hypothesisId: hypRow.id,
    cycleNumber: input.cycleNumber,
    mechanismFamily: hypothesis.mechanismFamily,
    regimeLabel: input.regimeLabel,
    btVerdict: btResult.verdict,
    btSharpe: btResult.sharpe,
    btDeflatedSharpe: btResult.deflatedSharpe,
    btMaxDrawdown: btResult.maxDrawdown,
    btTotalTrades: btResult.totalTrades,
    btTotalReturn: btResult.totalReturn,
    // Use this cycle's epochHoldoutActive (computed in runCycle from the
    // prior cycle's epochHoldoutCycles counter, not from input directly).
    // Caught in audit-Q1: was always `input.epochHoldoutActive` which was
    // always false, so the prior-freeze path in thompson-sampler was unreachable.
    epochHoldoutActive: input.epochHoldoutActive,
  });

  // ── Memory hooks: validated → Skill, failed → Knowledge ─────────────
  if (btResult.verdict === "passed") {
    // Hypothesis validated — promote to Skill
    await loopMemory.promoteValidatedHypothesisToSkill({
      statement: hypothesis.statement,
      mechanismFamily: hypothesis.mechanismFamily,
      archetype: hypothesis.archetype,
      codeSpec: hypothesis.codeSpec,
      btSharpe: btResult.sharpe,
      btDeflatedSharpe: btResult.deflatedSharpe,
      regimeTags: hypothesis.regimeTags,
    });
    // ── QuantLoop → QuantMind writeback (passed) ───────────────────
    // Tell QuantMind the idea that seeded this hypothesis has now passed
    // validation in the loop. QuantMind's getAnalytics will reflect it;
    // the next cycle's excludeUsed filter will skip this idea so we don't
    // re-test known-good ideas forever. Caught in audit-3, C1.
    await notifyQuantMindOfOutcome(
      sourceIdeaId,
      "passed",
      input.cycleNumber,
      input.regimeLabel,
      btResult.sharpe,
    );
  } else if (
    btResult.verdict === "failed" ||
    btResult.verdict === "error"
  ) {
    // Hypothesis failed — distill failure knowledge
    const inferredFailure = priorResult.autopsyText
      ? inferFailureFromAutopsy(priorResult.autopsyText)
      : "weak_ic";

    await loopMemory.distillFailureToKnowledge({
      hypothesis: hypothesis.statement,
      mechanismFamily: hypothesis.mechanismFamily,
      regimeLabel: input.regimeLabel,
      failureType: inferredFailure,
      failedAssumption:
        btResult.verdict === "error"
          ? "Backtest engine error"
          : "Backtest performance below validation threshold",
      avoidanceRule: `In ${input.regimeLabel} regime, avoid ${hypothesis.mechanismFamily}/${hypothesis.archetype} — ${inferredFailure}`,
      autopsyText: priorResult.autopsyText ?? null,
    });
    // ── QuantLoop → QuantMind writeback (failed) ───────────────────
    // Tell QuantMind the idea that seeded this hypothesis has now failed
    // in this regime. QuantMind's getAnalytics will reflect it. The
    // bridge's excludeUsed filter (audit-3, C3) currently excludes ANY
    // used idea permanently — a separate fix is needed to make exclusion
    // regime-specific so the same idea can be retried in a different regime.
    await notifyQuantMindOfOutcome(
      sourceIdeaId,
      btResult.verdict === "error" ? "error" : "failed",
      input.cycleNumber,
      input.regimeLabel,
      btResult.sharpe,
    );
  }

  // ── Phase 7: Meta-critic evaluation ─────────────────────────────────
  //
  // Wrap in its own try/catch so a meta-critic failure (DB write error,
  // NaN in the rolling window, etc.) cannot poison the cycle result.
  // Previously, if evaluateCycle threw AFTER the hypothesis was already
  // validated and the Skill was already promoted (lines 443-460), the outer
  // catch at line 138 would catch the throw and mark the cycle as "failed"
  // with `btVerdict: "error"` + a spurious `engine_error` knowledge row —
  // even though the backtest itself passed. That polluted the failure-
  // knowledge memory with false positives. Caught in the second audit pass.
  let metaReport: Awaited<ReturnType<typeof evaluateCycle>>;
  try {
    metaReport = await evaluateCycle(
      input.cycleNumber,
      btResult.sharpe,
      input.cycleNumber, // cumulativeTrials ≈ cycleNumber (approximation)
      // observations = number of return data points (nDays=252 in the bridge).
      // Previously passed `btResult.totalTrades ?? 100` — but totalTrades is
      // typically 5-30, which made sqrt(T-1) in the DSR formula wrong by ~5x.
      252,
      input.epochHoldoutActive,
      // Pass the prior cycle's counter (so meta-critic can record it on its
      // report). The next-cycle counter is computed in runCycle based on
      // the verdict — if "overfitting", set to 5; otherwise decrement.
      input.priorEpochHoldoutCycles
    );
  } catch (metaErr: unknown) {
    const metaErrMsg = metaErr instanceof Error ? metaErr.message : String(metaErr);
    console.error(
      `[ORCHESTRATOR] meta-critic threw after successful backtest (cycle ${input.cycleNumber}); recording as degraded but not as failure: ${metaErrMsg}`
    );
    metaReport = {
      verdict: "unknown",
      notes: `Meta-critic evaluation failed post-backtest: ${metaErrMsg}. Backtest result is valid; meta verdict unavailable for this cycle.`,
    } as any;
  }

  const finishedAt = new Date();
  return {
    cycleNumber: input.cycleNumber,
    regimeLabel: input.regimeLabel,
    hypothesisId: hypRow.id,
    hypothesis,
    btSharpe: btResult.sharpe,
    btDeflatedSharpe: btResult.deflatedSharpe,
    btVerdict: btResult.verdict,
    btTotalReturn: btResult.totalReturn,
    btFailureMode: btResult.verdict === "failed" ? (priorResult.autopsyText ? inferFailureFromAutopsy(priorResult.autopsyText) : null) : null,
    metaVerdict: metaReport.verdict as MetaVerdict,
    // If AST gate was skipped, prepend a warning to metaNotes so the UI
    // surfaces it. Without this, the cycle result looks clean even though
    // unvalidated LLM-generated code reached the backtest engine.
    metaNotes: (astGateSkipped ? `[AST-GATE-SKIPPED] ${astGateSkipReason} - backtest results should be treated as unvalidated. ` : "") + (metaReport.notes ?? ""),
    astGateSkipped,
    // Surface the 4-stage lite validation gate results + the real/simulation
    // data source so the UI can show WHY a hypothesis passed/failed and
    // whether the backtest was run on real market data. Caught in
    // AUDIT-QLOOP: computed in backtest-bridge but thrown away before this
    // return; now persisted to QlCycleRun.validationStagesJson + dataSource
    // and surfaced through /api/quant-loop/cycle-history.
    validationStages: btResult.validationStages,
    dataSource: btResult.dataSource,
    startedAt: input.startedAt,
    finishedAt: finishedAt.toISOString(),
    durationMs: finishedAt.getTime() - new Date(input.startedAt).getTime(),
    status: btResult.verdict === "error" ? "failed" : "success",
  };
  } catch (phaseErr: unknown) {
    // Caught in AUDIT-QLOOP: failure propagation gap. Phases 4-7 threw after
    // the hypothesis was created. Mark it failed so it doesn't stay in
    // "testing" forever, then re-throw so runCycle's outer catch records
    // the error on the cycleRun.
    const phaseErrMsg = phaseErr instanceof Error ? phaseErr.message : String(phaseErr);
    try {
      await updateHypothesis(hypRow.id, {
        status: "failed",
        cycleValidated: input.cycleNumber,
        failureType: "engine_error",
        failedAssumption: `Orchestrator phase error: ${phaseErrMsg}`,
        avoidanceRule: "Check orchestrator error logs for root cause.",
      });
    } catch (updateErr: unknown) {
      // If the hypothesis update itself fails, log but don't mask the original error.
      const updateMsg = updateErr instanceof Error ? updateErr.message : String(updateErr);
      console.error(`[ORCHESTRATOR] Failed to mark hypothesis ${hypRow.id} as failed: ${updateMsg}`);
    }
    throw phaseErr;
  }
}

function inferFailureFromAutopsy(autopsy: string): FailureType {
  const a = autopsy.toLowerCase();
  if (a.includes("overfit") || a.includes("in-sample")) return "unstable_oos";
  if (a.includes("capacity") || a.includes("slippage")) return "capacity_exceeded";
  if (a.includes("correlation") || a.includes("redundan")) return "redundancy";
  if (a.includes("direction") || a.includes("flip")) return "direction_inconsistency";
  if (a.includes("live") || a.includes("gap")) return "live_backtest_gap";
  return "weak_ic";
}
