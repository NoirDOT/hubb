import { NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { runFeatureEdgeBacktest } from "@/lib/quant-macro/backtest-edge";
import {
  saveEdgeResult,
  type PythonEdgePayload,
} from "@/lib/quant-macro/backtest-persist";

export const dynamic = "force-dynamic";
export const maxDuration = 300; // 5 minutes — Python service can take a while

// Backtest service base URL. Honors BACKTEST_SVC_URL from .env (default:
// http://localhost:8002 — matches mini-services/backtest-svc/app/main.py
// `uvicorn.run(..., port=8002)` and docker-compose.yml `ports: ["8002:8002"]`).
// Previously this was hardcoded to port 3031 (Caddy gateway port) — nothing
// serves backtest routes there, so the orchestrator's AST gate would
// ECONNREFUSE and silently fall back to the TS implementation. Caught in
// the second audit pass.
const BACKTEST_SVC_URL = process.env.BACKTEST_SVC_URL ?? 'http://localhost:8002';

/**
 * Hybrid edge backtest route.
 *
 * 1. Try the Python service at /run-edge (via the gateway with
 *    ?XTransformPort=8002). If it responds, persist its JSON payload to
 *    Prisma via saveEdgeResult().
 * 2. If the Python service is unreachable (network error / non-2xx / 503),
 *    fall back to the TS port (runFeatureEdgeBacktest) which writes to
 *    Prisma directly.
 *
 * Either path leaves a fresh snapshot in the DB for /api/quant-macro/feature-edge
 * to read on the next request.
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

  // BATCH-QMACRO fix: rate limit — 3 edge backtests/minute per IP. Each
  // run can take up to 5 minutes (Python service or TS fallback) and burns
  // Alpaca/Gemini quota. A runaway script could lock the backtest service.
  const ip =
    (req.headers.get("x-forwarded-for") || "").split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "unknown";
  const rl = rateLimit(`post:run-edge:${ip}`, 3);
  if (!rl.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: `Rate limit: max 3 edge backtests/minute. Retry in ${Math.ceil(rl.retryAfterMs / 1000)}s.`,
      },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) },
      }
    );
  }

  // ── Step 1: try the Python hybrid service ──────────────────────────────
  const pythonStartedAt = Date.now();
  try {
    const url = `${BACKTEST_SVC_URL}/run-edge`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 280_000); // 4m40s hard cap
    const res = await fetch(url, {
      method: "POST",
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    clearTimeout(timeout);

    if (res.ok) {
      const body = await res.json();
      if (body?.ok && body?.payload) {
        const payload = body.payload as PythonEdgePayload;
        const { persisted, runId } = await saveEdgeResult(payload);
        const pyMs = Date.now() - pythonStartedAt;
        console.log(
          `[run-edge] Python service OK in ${pyMs}ms — persisted ${persisted} rows, runId=${runId}`
        );
        return NextResponse.json({
          ok: true,
          engine: "python",
          totalTests: payload.total_tests,
          edgeCount: payload.edge_count,
          generatedAt: payload.generated_at,
          durationMs: pyMs,
          persisted,
          runId,
          message: `Edge backtest complete (Python engine). ${payload.total_tests} tests, ${payload.edge_count} confirmed edges.`,
        });
      }
      console.warn(
        `[run-edge] Python service responded ${res.status} but body shape unexpected — falling back to TS port`
      );
    } else {
      console.warn(
        `[run-edge] Python service responded ${res.status} ${res.statusText} — falling back to TS port`
      );
    }
  } catch (e: unknown) {
    // Network error / connection refused / abort — Python service isn't running.
    console.warn(
      `[run-edge] Python service unreachable: ${(e instanceof Error ? e.name : "Error")}: ${(e instanceof Error ? e.message : String(e))} — falling back to TS port`
    );
  }

  // ── Step 2: fall back to the TS port ──────────────────────────────────
  console.log("[run-edge] Running TS-port backtest (fallback)…");
  const tsStartedAt = Date.now();
  try {
    const result = await runFeatureEdgeBacktest();
    const tsMs = Date.now() - tsStartedAt;
    return NextResponse.json({
      ok: true,
      engine: "typescript",
      totalTests: result.total_tests,
      edgeCount: result.edge_count,
      generatedAt: result.generated_at,
      durationMs: tsMs,
      message: `Edge backtest complete (TS fallback). ${result.total_tests} tests, ${result.edge_count} confirmed edges.`,
    });
  } catch (e: unknown) {
    return NextResponse.json(
      { ok: false, error: (e instanceof Error ? e.message : "Edge backtest failed") },
      { status: 500 }
    );
  }
}
