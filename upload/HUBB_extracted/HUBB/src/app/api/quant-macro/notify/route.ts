// ─── /api/quant-macro/notify ──────────────────────────────────────────────
//
// POST { channel: "discord"|"telegram"|"both", type: "full"|"alert"|"summary" }
//
// Hybrid notifier route:
//   1. Try the Python service at /notify/discord (or /notify/telegram), passing
//      the latest macro snapshot in the body so the Python script reads it
//      from disk (it expects app/public/data/macro_data.json). On success,
//      return the Python response.
//   2. On any failure (network error / non-2xx / timeout), fall back to the
//      TS notifiers (`DiscordFXNotifier` / `TelegramNotifier`) with the same
//      macro snapshot.
//
// Returns `{ ok, channel, type, engine?, discord?, telegram?, logId }`.

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { DiscordFXNotifier } from "@/lib/quant-macro/notifier-discord";
import { TelegramNotifier } from "@/lib/quant-macro/notifier-telegram";
import { getMacroSnapshot } from "@/lib/quant-macro/persist";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Backtest service base URL. Honors BACKTEST_SVC_URL from .env (default:
// http://localhost:8002 — matches mini-services/backtest-svc/app/main.py
// `uvicorn.run(..., port=8002)` and docker-compose.yml `ports: ["8002:8002"]`).
// Previously this was hardcoded to port 3031 (Caddy gateway port) — nothing
// serves backtest routes there, so the orchestrator's AST gate would
// ECONNREFUSE and silently fall back to the TS implementation. Caught in
// the second audit pass.
const BACKTEST_SVC_URL = process.env.BACKTEST_SVC_URL ?? 'http://localhost:8002';
// 30s timeout — the Python notifier posts embeds/messages to Discord/Telegram
// synchronously, so a single call shouldn't take more than ~10s even with
// rate-limit pacing. 30s gives a comfortable margin.
const PYTHON_PROXY_TIMEOUT_MS = 30_000;

type Channel = "discord" | "telegram" | "both";
type MsgType = "full" | "alert" | "summary";

interface NotifyRequestBody {
  channel?: Channel;
  type?: MsgType;
}

interface PythonNotifyResponse {
  ok: boolean;
  engine?: string;
  type?: string;
  delta_only?: boolean;
  webhook_configured?: boolean;
  bot_configured?: boolean;
  chat_configured?: boolean;
  macro_data_present?: boolean;
  started_at?: string;
  finished_at?: string;
  detail?: string; // present on FastAPI HTTPException responses
}

/**
 * Try a single Python notifier endpoint (/notify/discord or /notify/telegram)
 * with a 30s timeout. Returns the parsed JSON response on success, or `null`
 * if the Python service is unreachable / returned a non-2xx status / the
 * response body shape is unexpected. Never throws.
 */
async function tryPythonNotify(
  path: "/notify/discord" | "/notify/telegram",
  body: { macroData: unknown; type: MsgType }
): Promise<PythonNotifyResponse | null> {
  const url = `${BACKTEST_SVC_URL}${path}`;
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    PYTHON_PROXY_TIMEOUT_MS
  );
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!res.ok) {
      console.warn(
        `[notify] Python ${path} responded ${res.status} ${res.statusText} — falling back to TS`
      );
      return null;
    }
    const data = (await res.json()) as PythonNotifyResponse;
    if (!data || typeof data.ok !== "boolean") {
      console.warn(
        `[notify] Python ${path} returned unexpected body shape — falling back to TS`
      );
      return null;
    }
    return data;
  } catch (e: unknown) {
    // Network error / connection refused / abort — Python service isn't running.
    console.warn(
      `[notify] Python ${path} unreachable: ${(e instanceof Error ? e.name : "Error")}: ${(e instanceof Error ? e.message : String(e))} — falling back to TS`
    );
    return null;
  } finally {
    clearTimeout(timeout);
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

  // BATCH-QMACRO fix: rate limit — 5 notifies/minute per IP. Each notify
  // posts to Discord + Telegram (external side effects), so a runaway
  // script could spam the channels.
  const ip =
    (req.headers.get("x-forwarded-for") || "").split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "unknown";
  const { rateLimit } = await import("@/lib/rate-limit");
  const rl = rateLimit(`post:quant-macro-notify:${ip}`, 5);
  if (!rl.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: `Rate limit: max 5 notifies/minute. Retry in ${Math.ceil(rl.retryAfterMs / 1000)}s.`,
      },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) },
      }
    );
  }

  let body: NotifyRequestBody = {};
  try {
    body = (await req.json()) as NotifyRequestBody;
  } catch {
    // allow empty body
    body = {};
  }

  const channel: Channel = body.channel || "both";
  const type: MsgType = body.type || "full";

  if (!["discord", "telegram", "both"].includes(channel)) {
    return NextResponse.json(
      { ok: false, error: `Invalid channel: ${channel}` },
      { status: 400 }
    );
  }
  if (!["full", "alert", "summary"].includes(type)) {
    return NextResponse.json(
      { ok: false, error: `Invalid type: ${type}` },
      { status: 400 }
    );
  }

  const payload = await getMacroSnapshot();
  if (!payload) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "No macro snapshot found — run /api/quant-macro/run-macro first.",
      },
      { status: 404 }
    );
  }

  // ── Step 1: try the Python hybrid service ──────────────────────────────
  // Run /notify/discord and /notify/telegram in parallel when channel="both",
  // otherwise just the one we need.
  const wantDiscord = channel === "discord" || channel === "both";
  const wantTelegram = channel === "telegram" || channel === "both";

  const pythonDiscordPromise = wantDiscord
    ? tryPythonNotify("/notify/discord", { macroData: payload, type })
    : Promise.resolve(null);
  const pythonTelegramPromise = wantTelegram
    ? tryPythonNotify("/notify/telegram", { macroData: payload, type })
    : Promise.resolve(null);

  const [pythonDiscord, pythonTelegram] = await Promise.all([
    pythonDiscordPromise,
    pythonTelegramPromise,
  ]);

  // We only consider the Python path "successful" if every channel we asked
  // for returned a truthy ok=true response. If any channel failed, we fall
  // through to the TS fallback for BOTH channels (so the user gets a
  // consistent experience — half-Python / half-TS would be confusing).
  const discordOk = !wantDiscord || (pythonDiscord?.ok ?? false);
  const telegramOk = !wantTelegram || (pythonTelegram?.ok ?? false);

  if (discordOk && telegramOk) {
    const logId =
      (pythonDiscord?.webhook_configured ? "discord:" : "") +
      (pythonTelegram?.bot_configured ? "telegram:" : "") +
      (pythonDiscord?.finished_at || pythonTelegram?.finished_at || "");

    return NextResponse.json({
      ok: true,
      engine: "python",
      channel,
      type,
      discord: pythonDiscord
        ? {
            ok: true,
            webhook: "python",
            engine: pythonDiscord.engine,
            deltaOnly: pythonDiscord.delta_only,
            webhookConfigured: pythonDiscord.webhook_configured,
            macroDataPresent: pythonDiscord.macro_data_present,
            startedAt: pythonDiscord.started_at,
            finishedAt: pythonDiscord.finished_at,
          }
        : undefined,
      telegram: pythonTelegram
        ? {
            ok: true,
            webhook: "python",
            engine: pythonTelegram.engine,
            botConfigured: pythonTelegram.bot_configured,
            chatConfigured: pythonTelegram.chat_configured,
            macroDataPresent: pythonTelegram.macro_data_present,
            startedAt: pythonTelegram.started_at,
            finishedAt: pythonTelegram.finished_at,
          }
        : undefined,
      logId,
    });
  }

  // ── Step 2: fall back to the TS notifiers ──────────────────────────────
  console.warn(
    `[notify] Python notifier incomplete (discord=${pythonDiscord?.ok}, telegram=${pythonTelegram?.ok}) — falling back to TS`
  );

  const discord = new DiscordFXNotifier();
  const telegram = new TelegramNotifier();

  const discordPromise =
    channel === "discord" || channel === "both"
      ? type === "alert"
        ? discord.sendAlert(payload)
        : type === "summary"
        ? discord.sendSummary(payload)
        : discord.sendFullReport(payload)
      : null;

  const telegramPromise =
    channel === "telegram" || channel === "both"
      ? type === "alert"
        ? telegram.sendAlert(payload)
        : telegram.sendMacroReport(payload) // summary falls back to full brief
      : null;

  const [discordResult, telegramResult] = await Promise.all([
    discordPromise,
    telegramPromise,
  ]);

  // Pull a logId from whichever notifier reported one.
  const logId =
    discordResult?.webhook || telegramResult?.webhook || "";

  return NextResponse.json({
    ok: true,
    engine: "typescript",
    channel,
    type,
    discord: discordResult ?? undefined,
    telegram: telegramResult ?? undefined,
    logId,
  });
}
