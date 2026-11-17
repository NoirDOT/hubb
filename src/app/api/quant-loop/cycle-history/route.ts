// ─── GET /api/quant-loop/cycle-history — Past cycle runs ──────────────────────
//
// Query params:
//   ?limit=20       — max cycles to return (default 20)
//   ?status=success — filter by status
//
// Returns: { cycles: CycleRunRow[], total: number }
//
// AUTO-BOOTSTRAP: if the DB has 0 cycles AND we haven't auto-bootstrapped in
// the last hour, fire-and-forget a stub cycle (no LLM call, instant). This
// gives the QuantLoop page something to render on first load instead of an
// empty state. The stub is marked with `metaNotes: "[STUB] ..."` so the UI
// can show a "click Run Cycle for a real one" banner.

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { db } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Module-level timestamp - prevents re-firing the auto-bootstrap within
// the same process lifetime. Combined with the DB check (0 cycles), this
// means the stub only fires ONCE per process start (or until the user
// deletes all cycles).
let _lastAutoBootstrapAt = 0;
const AUTO_BOOTSTRAP_COOLDOWN_MS = 60 * 60 * 1000; // 1 hour

// BATCH-QLOOP-2 (Fix 3e): parse the validationStagesJson column defensively.
// Older rows + stub cycles have null; corrupt JSON returns [] rather than
// throwing so a single bad row can't break the whole cycle-history response.
function safeParseValidationStages(json: string): Array<{
  name: string;
  passed: boolean;
  value: number;
  threshold: number;
  dataSource: string;
  notes?: string;
}> {
  try {
    const parsed = JSON.parse(json);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (s): s is {
        name: string;
        passed: boolean;
        value: number;
        threshold: number;
        dataSource: string;
        notes?: string;
      } =>
        s &&
        typeof s === "object" &&
        typeof s.name === "string" &&
        typeof s.passed === "boolean" &&
        typeof s.value === "number" &&
        typeof s.threshold === "number" &&
        typeof s.dataSource === "string",
    );
  } catch {
    return [];
  }
}

export async function GET(req: NextRequest) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  try {
    const url = new URL(req.url);
    const limit = parseInt(url.searchParams.get("limit") ?? "20", 10);
    const status = url.searchParams.get("status") ?? undefined;

    const where: any = {};
    if (status) where.status = status;

    const [cycles, total] = await Promise.all([
      db.qlCycleRun.findMany({
        where,
        orderBy: { cycleNumber: "desc" },
        take: limit,
      }),
      db.qlCycleRun.count({ where }),
    ]);

    // ── Auto-bootstrap: if DB is empty + cooldown elapsed, fire-and-forget
    // a stub cycle so the QuantLoop page isn't blank on first load. The stub
    // uses no LLM calls - it's a placeholder the user can replace by clicking
    // "Run Cycle" in the UI.
    if (
      total === 0 &&
      Date.now() - _lastAutoBootstrapAt > AUTO_BOOTSTRAP_COOLDOWN_MS
    ) {
      _lastAutoBootstrapAt = Date.now();
      // Fire-and-forget - don't block the response. The frontend's 30s
      // auto-refresh will pick up the stub cycle once it completes.
      void (async () => {
        try {
          const { runCycle } = await import("@/lib/quant-loop/orchestrator");
          await runCycle({ stub: true, dryRun: true });
          console.info("[cycle-history] Auto-bootstrap stub cycle completed");
        } catch (e: unknown) {
          console.warn("[cycle-history] Auto-bootstrap stub cycle failed:", (e instanceof Error ? e.message : undefined));
        }
      })();
    }

    return NextResponse.json({
      cycles: cycles.map((c) => ({
        id: c.id,
        cycleNumber: c.cycleNumber,
        status: c.status,
        regimeLabel: c.regimeLabel,
        hypothesisId: c.hypothesisId,
        btSharpe: c.btSharpe,
        btDeflatedSharpe: c.btDeflatedSharpe,
        btVerdict: c.btVerdict,
        btFailureMode: c.btFailureMode,
        promotedToLive: c.promotedToLive,
        metaVerdict: c.metaVerdict,
        metaNotes: c.metaNotes,
        // Surface the AST-gate-skip flag (now that the column exists). When true,
        // the cycle's backtest ran on unvalidated LLM-generated Python code
        // because the backtest-svc /ast-gate endpoint was unreachable. The UI
        // shows a warning badge so the user knows the result is unvalidated.
        astGateSkipped: c.astGateSkipped ?? false,
        // BATCH-QLOOP-2 (Fix 3e): surface the 4-stage lite validation gate
        // results + data source so the UI can render WHY a hypothesis
        // passed/failed + whether the backtest was real or simulated.
        // validationStagesJson is a JSON string; parse defensively — older
        // rows + stub cycles won't have it.
        validationStages: c.validationStagesJson
          ? safeParseValidationStages(c.validationStagesJson)
          : [],
        dataSource: c.dataSource ?? null,
        // Epoch-holdout counter stored on this cycle (set by the prior cycle's
        // meta-critic when it emitted "overfitting"). Used by the UI to render
        // a "HOLDOUT N/5" badge so the user knows the prior was frozen.
        epochHoldoutCycles: c.epochHoldoutCycles ?? 0,
        cumulativeTrials: c.cumulativeTrials,
        cumulativeLivePnl: c.cumulativeLivePnl,
        cumulativeBtPnl: c.cumulativeBtPnl,
        durationMs: c.durationMs,
        startedAt: c.startedAt?.toISOString() ?? null,
        finishedAt: c.finishedAt?.toISOString() ?? null,
        error: c.error,
      })),
      total,
      _autoBootstrapTriggered: total === 0,
    });
  } catch (e: unknown) {
    console.error("[/api/quant-loop/cycle-history] failed:", e);
    return NextResponse.json(
      { error: (e instanceof Error ? e.message : "Cycle history query failed") },
      { status: 500 }
    );
  }
}
