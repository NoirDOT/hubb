import { NextResponse } from "next/server";
import { getMacroSnapshot } from "@/lib/quant-macro/persist";
import {
  runBriefingPipeline,
  type LensId,
  type PromptVariant,
  LENSES,
  normalizePromptVariant,
} from "@/lib/quant-macro/ai-briefing";
import { saveBriefing, listBriefings } from "@/lib/quant-macro/ai-briefing-persist";
import { notify } from "@/lib/quant-mind/notifications";
import { emitProgress } from "@/lib/quant-mind/realtime-client";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";

// Always run dynamically — this endpoint invokes a live LLM (Gemini direct).
export const dynamic = "force-dynamic";
// Allow up to 90s for the multi-pass LLM pipeline on Vercel-style platforms.
export const maxDuration = 90;

const VALID_LENS = new Set<string>(LENSES.map((l) => l.id));

// GET /api/quant-macro/ai-brief  — recent briefing history (lightweight list)
//
// BATCH-QMACRO fix: removed the `triggerIfStale("ai-brief", ...)` auto-run
// hook — anonymous visitors could trigger a 30-90s multi-pass LLM pipeline
// just by hitting GET /ai-brief when the latest briefing was >24h old. The
// briefing pipeline should only run via the authenticated POST handler or
// via the scheduler. Also removed the `macroData` sample-JSON import —
// when no snapshot exists, the POST handler returns 404 (the UI shows an
// empty state with a "Generate briefing" button).
export async function GET() {
  try {
    const items = await listBriefings(30);
    return NextResponse.json({ items, _source: "live" });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: (e instanceof Error ? e.message : "failed to list briefings"), items: [] },
      { status: 500 }
    );
  }
}

// POST /api/quant-macro/ai-brief
//   body: { lens?: LensId, question?: string }
//   header: x-qm-client-id — the browser tab's realtime room id (used to
//           broadcast briefing:stage / briefing:complete / briefing:error
//           events via the realtime-svc mini-service on port 3030).
//   → runs the 5-pass pipeline, persists, returns the full result
export async function POST(req: Request) {
  // ── Auth gate (no-op when auth disabled) ────────────────────────────────
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }

  // ── Rate limit: 5/min per IP (5-pass LLM briefing pipeline is expensive) ─
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anonymous";
  const rl = rateLimit(`post:ai-brief:${ip}`, 5);
  if (!rl.ok) {
    return NextResponse.json(
      { error: "Rate limit exceeded. Retry shortly." },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) },
      }
    );
  }

  const startedAt = Date.now();
  // Read the per-tab realtime clientId from the request header. The browser
  // sends this so we know which socket.io room to broadcast progress events
  // to. Missing/empty → skip realtime (the UI has a 5s timer fallback).
  const clientId = (req.headers.get("x-qm-client-id") || "").trim();

  // Helper: emit a progress event if we have a clientId. Best-effort —
  // emitProgress already swallows errors internally, so we don't need
  // another try/catch here.
  const emit = (event: string, data: unknown) => {
    if (clientId) void emitProgress(clientId, event, data);
  };

  // Tell the client the pipeline has started. This gives the UI an
  // immediate "stage 0 running" beat before pass 2 finishes — useful
  // feedback for the user even before any LLM call completes.
  emit("briefing:stage", {
    stage: "pattern_discovery",
    progress: 0,
    message: "Pipeline started — building macro context.",
  });

  try {
    const body = await req.json().catch(() => ({} as any));
    const lensRaw = String(body?.lens ?? "general");
    const lens = (VALID_LENS.has(lensRaw) ? lensRaw : "general") as LensId;
    const question = String(body?.question ?? "").trim();
    // Normalize the A/B prompt variant. Unknown / missing values default
    // to "balanced" so legacy callers (and the existing AiAnalysisPage if
    // it doesn't send the field) keep getting the historical prompt.
    const variant: PromptVariant = normalizePromptVariant(body?.promptVariant);
    // Time horizon: daily / weekly / monthly. The user complained that all
    // three tabs gave the same info — this threads the active tab through
    // to the LLM prompt so the briefing + setups are tailored to the
    // selected timeframe (intraday/scalp for daily, swing for weekly,
    // position for monthly).
    const timeHorizonRaw = String(body?.timeHorizon ?? "daily").toLowerCase();
    const timeHorizon: "daily" | "weekly" | "monthly" =
      timeHorizonRaw === "weekly" ? "weekly" :
      timeHorizonRaw === "monthly" ? "monthly" : "daily";

    // Read the latest macro snapshot from Prisma. BATCH-QMACRO fix: removed
    // the `?? macroData` sample-JSON fallback — when no live snapshot exists,
    // return a 404 so the user knows to run the macro pipeline first. The
    // AI briefing pipeline needs real macro data (regime, composite, attribution)
    // to produce a meaningful briefing; fabricating one from a stale sample
    // would mislead the user.
    const liveSnapshot = await getMacroSnapshot();
    if (!liveSnapshot) {
      return NextResponse.json(
        {
          error:
            "No macro snapshot in DB. Run the macro pipeline first (POST /api/quant-macro/run-macro or the Refresh Macro scheduler job), then retry.",
        },
        { status: 404 }
      );
    }
    const d = liveSnapshot as any;
    const dataSource: "live" = "live";

    // Run the pipeline, passing an onStage callback that forwards each
    // pass-boundary event to the realtime service. The callback is invoked
    // at the end of each of the 4 LLM passes (pattern discovery,
    // regime classification, engine validation, synthesis) with the
    // appropriate stage id + progress percentage + message. The 6th arg
    // threads the A/B prompt variant through to the synthesis pass; the
    // 7th threads the timeHorizon.
    const result = await runBriefingPipeline(
      d,
      lens,
      question,
      dataSource,
      async (info) => {
        emit("briefing:stage", info);
      },
      variant,
      timeHorizon
    );

    // persist — best-effort, don't fail the response if DB write hiccups
    let id: string | null = null;
    try {
      id = await saveBriefing(result);
    } catch (persistErr: any) {
      console.error("[ai-brief] saveBriefing failed:", persistErr?.message);
    }

    // ── In-app notification: success path ─────────────────────────────────
    // 5-pass pipeline finished (whether or not the DB write succeeded). Use
    // the AI-classified regime primary label for the message; fall back to
    // "unknown" if the regime pass came back empty.
    try {
      const regimeLabel =
        result.regime?.primary?.trim() || "unknown";
      await notify({
        type: "macro",
        title: `AI Briefing ready (${lens})`,
        message: `Regime: ${regimeLabel}`,
        entityType: "macro",
        entityId: id ?? undefined,
      });
    } catch {
      /* swallow — notification failure must never break the briefing response */
    }

    // ── Auto-fire Discord webhook summary (if DISCORD_WEBHOOK_URL is set)
    // Sends a short 3-embed summary (regime + setups + monitor summary) to
    // the user's Discord channel. Best-effort — failure here must not break
    // the briefing response. The webhook URL is read from .env; if it's not
    // set, sendSummary() logs a "skipped" entry and returns.
    void (async () => {
      try {
        const { DiscordFXNotifier } = await import("@/lib/quant-macro/notifier-discord");
        const { getMacroSnapshot } = await import("@/lib/quant-macro/persist");
        const snapshot = await getMacroSnapshot();
        const notifier = new DiscordFXNotifier();
        const r = await notifier.sendSummary(snapshot ?? null);
        if (r.ok) {
          console.info(`[ai-brief] Discord summary sent (${r.embeds} embeds, webhook=${r.webhook})`);
        } else if (r.reason === "no webhook configured") {
          // Silent — user hasn't set DISCORD_WEBHOOK_URL. Don't log spam.
        } else {
          console.warn(`[ai-brief] Discord summary failed: ${r.error || r.reason}`);
        }
      } catch (e: unknown) {
        console.warn("[ai-brief] Discord summary dispatch error:", (e instanceof Error ? e.message : undefined));
      }
    })();

    const totalMs = Date.now() - startedAt;
    // Broadcast completion so the UI can fetch the result + dismiss the
    // progress UI. We send the briefingId + totalMs so the client doesn't
    // have to wait for the response body to start fetching the result.
    emit("briefing:complete", { briefingId: id, totalMs });

    return NextResponse.json({
      id,
      ...result,
      totalMs,
    });
  } catch (e: unknown) {
    // ── In-app notification: error path ───────────────────────────────────
    const errMsg = (e instanceof Error ? e.message : "LLM pipeline failed");
    try {
      await notify({
        type: "error",
        title: "AI Briefing failed",
        message: errMsg,
        severity: "high",
        entityType: "macro",
      });
    } catch {
      /* swallow */
    }
    // Broadcast the error event so the UI can render its error card the
    // instant the pipeline fails, without waiting for the HTTP response.
    emit("briefing:error", { error: errMsg });
    return NextResponse.json(
      {
        error: errMsg,
        briefing: "",
        patterns: [],
        regime: null,
        validations: [],
        setups: [],
        passes: [],
        totalMs: Date.now() - startedAt,
      },
      { status: 500 }
    );
  }
}
