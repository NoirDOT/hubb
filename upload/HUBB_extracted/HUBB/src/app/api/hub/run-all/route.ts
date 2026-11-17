// ─── POST /api/hub/run-all — Run every workspace pipeline in one shot ────────
//
// Orchestrates the three "runnable" workspaces in sequence:
//   1. QuantMacro  → runMacroPipeline()        (regime + macro data refresh)
//   2. QuantMind   → runFullPipeline()         (crawl + extract ideas + report)
//   3. QuantLoop   → runCycle()                (hypothesis → backtest → autopsy)
//
// Streams progress back to the browser as Server-Sent Events so the Hub's
// RUN ALL button can show per-workspace status live (running → done/failed).
//
// Event format (text/event-stream):
//   event: step
//   data: {"workspace":"macro","status":"running"}
//
//   event: step
//   data: {"workspace":"macro","status":"done","durationMs":1234,"summary":{...}}
//
//   event: step
//   data: {"workspace":"macro","status":"failed","error":"...","durationMs":1234}
//
//   event: complete
//   data: {"totalMs":12345,"results":{...}}
//
// Why sequential (not parallel):
//   • QuantLoop's regime detection benefits from the freshly-computed macro
//     regime, so macro must finish first.
//   • Sequential gives the user clear, monotonic progress (one bar filling
//     at a time) instead of three spinners resolving simultaneously.
//   • The LLM router (z-ai-web-dev-sdk fallback) is a shared resource —
//     serializing LLM-heavy workspaces avoids thundering-herd rate limits.
//
// Auth is disabled by default (no ADMIN_PASSWORD_HASH). Each workspace call
// is wrapped in its own try/catch so a single failure doesn't abort the run.

import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { runMacroPipeline } from "@/lib/quant-macro/engine";
import { runFullPipeline } from "@/lib/quant-mind/engine";
import { runCycle } from "@/lib/quant-loop/orchestrator";
import type { CycleInput } from "@/lib/quant-loop/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 600; // 10 min — three pipelines back-to-back

// ─── Workspace descriptors ──────────────────────────────────────────────────
// Drives the run loop + the SSE events. `id` matches the ProjectId used by
// the Hub's navigation so the UI can deep-link into each workspace's results.

type WorkspaceId = "quantmacro" | "quantmind" | "quantloop";

interface WorkspaceStep {
  id: WorkspaceId;
  label: string;
  run: () => Promise<Record<string, unknown>>;
}

const WORKSPACES: WorkspaceStep[] = [
  {
    id: "quantmacro",
    label: "QuantMacro",
    run: async () => {
      const result = await runMacroPipeline();
      const regime = result.payload.regime?.regime_label ?? "UNKNOWN";
      const news = result.payload.news?.length ?? 0;
      const calendar = result.payload.calendar?.length ?? 0;
      return {
        runId: result.runId,
        source: result.source,
        regime,
        newsItems: news,
        calendarEvents: calendar,
        message: `Regime: ${regime} · ${news} news · ${calendar} calendar events`,
      };
    },
  },
  {
    id: "quantmind",
    label: "QuantMind",
    run: async () => {
      const result = await runFullPipeline();
      const reportId =
        (result.report as { report_id?: string; id?: string })
          ?.report_id ??
        (result.report as { id?: string })?.id ??
        "—";
      return {
        newArticles: result.articles.length,
        totalIdeas: result.ideas.length,
        reportId: String(reportId),
        message: `${result.articles.length} articles · ${result.ideas.length} ideas · report ${reportId}`,
      };
    },
  },
  {
    id: "quantloop",
    label: "QuantLoop",
    run: async () => {
      // dryRun=false so the cycle actually generates + validates a hypothesis.
      // regimeLabel is left unset so the orchestrator uses the freshly-run
      // macro regime (or its own detection if macro failed).
      const input: CycleInput = { dryRun: false };
      const out = await runCycle(input);
      return {
        cycleNumber: out.cycleNumber,
        regimeLabel: out.regimeLabel,
        hypothesisId: out.hypothesisId,
        metaVerdict: out.metaVerdict,
        status: out.status,
        message:
          (out.status as string) === "ok"
            ? `Cycle #${out.cycleNumber} · ${out.regimeLabel} · meta=${out.metaVerdict}`
            : `Cycle ${out.status}${out.error ? ": " + out.error : ""}`,
      };
    },
  },
];

// ─── SSE helpers ────────────────────────────────────────────────────────────

function sseEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

export async function POST(req: Request) {
  // ── Auth gate (no-op when auth disabled) ────────────────────────────────
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return new Response(
        JSON.stringify({ error: e.message }),
        { status: e.statusCode, headers: { "Content-Type": "application/json" } }
      );
    }
    throw e;
  }

  // ── Rate limit: 1 run-all / 90s per IP ──────────────────────────────────
  // Each run-all kicks off 3 full pipelines (macro + mind + loop) which
  // together can burn significant LLM tokens + crawl bandwidth. Cap at one
  // concurrent run per IP with a 90-second cooldown.
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "unknown";
  const rl = rateLimit(`post:run-all:${ip}`, 1);
  if (!rl.ok) {
    return new Response(
      JSON.stringify({
        ok: false,
        error: `Rate limit: RUN ALL is limited to 1 run per 90s. Retry in ${Math.ceil(
          rl.retryAfterMs / 1000
        )}s.`,
      }),
      {
        status: 429,
        headers: {
          "Content-Type": "application/json",
          "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)),
        },
      }
    );
  }

  const runStartedAt = Date.now();
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const results: Record<
        string,
        { status: "done" | "failed"; durationMs: number; summary?: unknown; error?: string }
      > = {};

      for (const ws of WORKSPACES) {
        const stepStart = Date.now();
        // Emit "running" so the UI can flip this workspace's tile to a spinner.
        controller.enqueue(
          encoder.encode(
            sseEvent("step", { workspace: ws.id, label: ws.label, status: "running" })
          )
        );

        try {
          const summary = await ws.run();
          const durationMs = Date.now() - stepStart;
          results[ws.id] = { status: "done", durationMs, summary };
          controller.enqueue(
            encoder.encode(
              sseEvent("step", {
                workspace: ws.id,
                label: ws.label,
                status: "done",
                durationMs,
                summary,
              })
            )
          );
        } catch (e: unknown) {
          const durationMs = Date.now() - stepStart;
          const error = e instanceof Error ? e.message : String(e);
          results[ws.id] = { status: "failed", durationMs, error };
          controller.enqueue(
            encoder.encode(
              sseEvent("step", {
                workspace: ws.id,
                label: ws.label,
                status: "failed",
                durationMs,
                error,
              })
            )
          );
          // Continue to the next workspace — one failure must not abort the run.
        }
      }

      const totalMs = Date.now() - runStartedAt;
      const okCount = Object.values(results).filter((r) => r.status === "done").length;
      const failCount = Object.values(results).filter((r) => r.status === "failed").length;

      controller.enqueue(
        encoder.encode(
          sseEvent("complete", {
            totalMs,
            okCount,
            failCount,
            results,
            message: `${okCount}/${WORKSPACES.length} workspaces completed${
              failCount > 0 ? ` (${failCount} failed)` : ""
            }`,
          })
        )
      );
      controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      // Disable Next.js's response buffering so chunks flush immediately.
      "X-Accel-Buffering": "no",
    },
  });
}
