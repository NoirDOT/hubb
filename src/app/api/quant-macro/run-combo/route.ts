import { NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { runFeatureComboBacktest } from "@/lib/quant-macro/backtest-combo";
import {
  getFeatureEdgeResults,
  saveComboResult,
  type PythonComboPayload,
} from "@/lib/quant-macro/backtest-persist";

export const dynamic = "force-dynamic";
export const maxDuration = 300; // 5 minutes

// Backtest service base URL. Honors BACKTEST_SVC_URL from .env (default:
// http://localhost:8002 — matches mini-services/backtest-svc/app/main.py
// `uvicorn.run(..., port=8002)` and docker-compose.yml `ports: ["8002:8002"]`).
// Previously this was hardcoded to port 3031 (Caddy gateway port) — nothing
// serves backtest routes there, so the orchestrator's AST gate would
// ECONNREFUSE and silently fall back to the TS implementation. Caught in
// the second audit pass.
const BACKTEST_SVC_URL = process.env.BACKTEST_SVC_URL ?? 'http://localhost:8002';

/**
 * Hybrid combo backtest route.
 *
 * Same pattern as /run-edge:
 *   1. Try the Python service at /run-combo (gateway + ?XTransformPort=8002).
 *      If it responds, persist its JSON payload via saveComboResult().
 *   2. Fall back to the TS port (runFeatureComboBacktest) which writes to
 *      Prisma directly.
 *
 * Note: the TS-port version requires edge results to be in the DB first
 * (it reads them to decide which pairs/features to combine). The Python
 * service handles this dependency itself (it imports the edge backtest's
 * output file).
 */
export async function POST(req: Request) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }

  // BATCH-QMACRO fix: rate limit — 3 combo backtests/minute per IP. Each
  // run can take up to 5 minutes (Python service or TS fallback) and burns
  // Alpaca/Gemini quota. A runaway script could lock the backtest service.
  const ip =
    (req.headers.get("x-forwarded-for") || "").split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "unknown";
  const rl = rateLimit(`post:run-combo:${ip}`, 3);
  if (!rl.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: `Rate limit: max 3 combo backtests/minute. Retry in ${Math.ceil(rl.retryAfterMs / 1000)}s.`,
      },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) },
      }
    );
  }

  // ── Pre-flight: for the TS fallback path we need edge results in DB ──
  // (We check here so we can give a clean 400 to the user *before* trying
  // the Python service — the Python service handles its own deps.)
  const edgeResults = await getFeatureEdgeResults();
  if (!edgeResults) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "No edge backtest results in DB. Run /api/quant-macro/run-edge first.",
      },
      { status: 400 }
    );
  }

  // ── Step 1: try the Python hybrid service ──────────────────────────────
  const pythonStartedAt = Date.now();
  try {
    const url = `${BACKTEST_SVC_URL}/run-combo`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 280_000); // 4m40s cap
    const res = await fetch(url, {
      method: "POST",
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    clearTimeout(timeout);

    if (res.ok) {
      const body = await res.json();
      if (body?.ok && body?.payload) {
        const payload = body.payload as PythonComboPayload;
        const { persisted, runId } = await saveComboResult(payload);
        const pyMs = Date.now() - pythonStartedAt;
        console.log(
          `[run-combo] Python service OK in ${pyMs}ms — persisted ${persisted} rows, runId=${runId}`
        );
        return NextResponse.json({
          ok: true,
          engine: "python",
          totalCombos: payload.total_combos_tested ?? persisted,
          confirmedEdges: payload.confirmed_edges ?? 0,
          improvementRate: payload.improvement_rate ?? 0,
          durationMs: pyMs,
          persisted,
          runId,
          message: `Combo backtest complete (Python engine). ${
            payload.total_combos_tested ?? persisted
          } combos tested, ${payload.confirmed_edges ?? 0} confirmed edges.`,
        });
      }
      console.warn(
        `[run-combo] Python service responded ${res.status} but body shape unexpected — falling back to TS port`
      );
    } else {
      console.warn(
        `[run-combo] Python service responded ${res.status} ${res.statusText} — falling back to TS port`
      );
    }
  } catch (e: unknown) {
    console.warn(
      `[run-combo] Python service unreachable: ${(e instanceof Error ? e.name : "Error")}: ${(e instanceof Error ? e.message : String(e))} — falling back to TS port`
    );
  }

  // ── Step 2: fall back to the TS port ──────────────────────────────────
  console.log("[run-combo] Running TS-port backtest (fallback)…");
  const tsStartedAt = Date.now();
  try {
    const result = await runFeatureComboBacktest(edgeResults);
    const tsMs = Date.now() - tsStartedAt;
    return NextResponse.json({
      ok: true,
      engine: "typescript",
      totalCombos: result.total_combos_tested,
      confirmedEdges: result.confirmed_edges,
      improvementRate: result.improvement_rate,
      durationMs: tsMs,
      message: `Combo backtest complete (TS fallback). ${result.total_combos_tested} combos tested, ${result.confirmed_edges} confirmed edges, ${(result.improvement_rate * 100).toFixed(1)}% beat single features.`,
    });
  } catch (e: unknown) {
    return NextResponse.json(
      { ok: false, error: (e instanceof Error ? e.message : "Combo backtest failed") },
      { status: 500 }
    );
  }
}
