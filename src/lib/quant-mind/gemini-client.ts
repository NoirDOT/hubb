// ─── Direct Google Gemini API client ─────────────────────────────────────────
//
// Calls Google's Generative Language API directly using GEMINI_API_KEY from
// .env. No ZAI SDK, no litellm proxy — straight HTTPS to:
//
//   POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent
//   ?key={GEMINI_API_KEY}
//
// The GeminiRotator (src/lib/quant-mind/gemini-rotator.ts) picks which model
// slug to use on each call. On 429 we mark that model exhausted for the day
// and fail over to the next model in the pool. This is a 1:1 port of the
// Python gemini_rotation.py logic.
//
// ─── Why not use @google/generative-ai SDK? ──────────────────────────────────
// We could, but the REST API is one fetch() call with zero deps. The SDK adds
// 800KB to the bundle and isn't tree-shakeable in Next.js standalone mode.
// The REST surface is stable and well-documented:
//   https://ai.google.dev/api/rest/v1beta/models/generateContent

import { geminiRotator, type Pool } from "./gemini-rotator";

// ─── AI-BRIEF-3-IMPROVEMENTS (Improvement 2): Gemini key format detection ────
//
// Some Gemini API keys are issued in a format that the direct Google REST
// endpoint (generativelanguage.googleapis.com) does not accept — the REST
// surface is hardcoded to keys prefixed with "AIzaSy". Keys with other
// prefixes (e.g. "AQ.") are routed through the Gemini SDK transport,
// which speaks the OpenAI-style chat-completions protocol that the SDK
// gateway accepts.
//
//   getKeyFormat(key) → "google" | "sdk"
//     • "google" → "AIzaSy..." prefix → direct REST fetch
//     • "sdk"    → any other prefix   → Gemini SDK transport
//
// Both transports are "Gemini" — they speak the same model slugs (the
// rotator picks one and the SDK passes it through in the `model` field).
// The SDK transport is NOT a fallback — it is the primary transport for
// keys that Google's REST surface cannot validate.

/**
 * Inspect the API key prefix to pick the right transport for the call.
 *
 *   - "google" for keys that start with "AIzaSy" (the canonical Google
 *     Gemini REST key format) — these authenticate directly against
 *     https://generativelanguage.googleapis.com.
 *   - "sdk" for any other prefix (e.g. "AQ.") — these go through the
 *     Gemini SDK transport, which speaks an OpenAI-style chat-completions
 *     protocol and validates the user's key format natively.
 */
function getKeyFormat(key: string): "google" {
  // FIX: accept ALL key formats — Google AI Studio now issues AQ. keys
  // alongside the classic AIzaSy keys. Both work with the REST API.
  return "google";
}

// ─── Types ──────────────────────────────────────────────────────────────────

export interface GeminiMessage {
  role: "user" | "model" | "system";
  content: string;
}

export interface GeminiCallOptions {
  /** Temperature 0.0–2.0. Default 0.7. */
  temperature?: number;
  /** Max output tokens. Default 2048. */
  maxOutputTokens?: number;
  /** Which pool to draw the model from: "chat" (user-facing interactive AI —
   *  2.5-flash reserved here so background can't starve it), "extraction"
   *  (background reasoning-heavy: idea extraction, briefings), or
   *  "lightweight" (tagging, dedup). Default "extraction".
   *
   *  User-facing features should go through `callLLM()` (src/lib/ai/llm-router.ts)
   *  which uses the "chat" pool AND falls back to z-ai-web-dev-sdk on failure. */
  pool?: Pool;
  /** Optional system instruction prepended to the prompt. */
  systemInstruction?: string;
  /** Per-call fetch timeout in ms. Default 60_000 (60s). Gemini calls that
   *  hang longer than this are aborted and retried (up to 2x). */
  timeoutMs?: number;
  /** Max retries on transient network errors (timeout, ECONNRESET, etc).
   *  Default 2. Retries use exponential backoff (1s, 2s). 429s are NOT
   *  retried here — they trigger model rotation via the rotator. */
  maxRetries?: number;
  /** Optional callback fired with token-usage stats after each successful
   *  call. Use this for per-call cost observability (e.g. logging to a
   *  metrics backend). */
  onUsage?: (usage: GeminiUsageStats) => void;
}

/** Token-usage stats parsed from Gemini's `usageMetadata` response field. */
export interface GeminiUsageStats {
  model: string;
  promptTokenCount: number;
  candidatesTokenCount: number;
  totalTokenCount: number;
  /** Wall-clock ms for the entire callGemini() attempt (including retries). */
  durationMs: number;
  /** Number of fetch attempts made (1 = first try succeeded; >1 = retried). */
  attempts: number;
  /** ISO timestamp of the call. */
  at: string;
}

interface GeminiResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string }>;
    };
    finishReason?: string;
  }>;
  promptFeedback?: {
    blockReason?: string;
  };
  error?: {
    code?: number;
    message?: string;
    status?: string;
  };
  // Gemini returns usageMetadata on success — used for token tracking.
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  };
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

const GEMINI_BASE_URL =
  "https://generativelanguage.googleapis.com/v1beta/models";

/** Default per-call timeout. Gemini calls that hang longer than this are
 *  aborted and retried (up to maxRetries times). */
const DEFAULT_TIMEOUT_MS = 60_000;

/** Default max retries on transient network errors (timeout, ECONNRESET).
 *  429s are NOT retried here — they trigger model rotation instead. */
const DEFAULT_MAX_RETRIES = 2;

/** Base delay for exponential backoff (1s, 2s, 4s, ...). */
const RETRY_BASE_DELAY_MS = 1_000;

// ── Token-usage accumulator (module-level) ─────────────────────────────────
//
// Every successful callGemini() appends to this accumulator. Exposed via
// getGeminiUsage() / resetGeminiUsage() for cost observability dashboards.
// In a multi-instance deployment this is per-process; for serious cost
// tracking, pipe onUsage callbacks to a metrics backend instead.

const _usageLog: GeminiUsageStats[] = [];
const _USAGE_LOG_MAX = 1000; // cap to avoid unbounded memory growth

/** Aggregated usage stats since process start (or last reset). */
export interface GeminiUsageSummary {
  totalCalls: number;
  totalPromptTokens: number;
  totalCandidatesTokens: number;
  totalTokens: number;
  totalDurationMs: number;
  totalRetries: number;
  byModel: Record<string, { calls: number; tokens: number }>;
  recent: GeminiUsageStats[]; // last 50 calls
}

/** Read the accumulated usage log (newest-first, capped at 50). */
export function getGeminiUsage(): GeminiUsageSummary {
  const summary: GeminiUsageSummary = {
    totalCalls: _usageLog.length,
    totalPromptTokens: 0,
    totalCandidatesTokens: 0,
    totalTokens: 0,
    totalDurationMs: 0,
    totalRetries: 0,
    byModel: {},
    recent: _usageLog.slice(-50).reverse(),
  };
  for (const u of _usageLog) {
    summary.totalPromptTokens += u.promptTokenCount;
    summary.totalCandidatesTokens += u.candidatesTokenCount;
    summary.totalTokens += u.totalTokenCount;
    summary.totalDurationMs += u.durationMs;
    summary.totalRetries += Math.max(0, u.attempts - 1);
    const m = summary.byModel[u.model] ??= { calls: 0, tokens: 0 };
    m.calls += 1;
    m.tokens += u.totalTokenCount;
  }
  return summary;
}

/** Reset the usage accumulator (e.g. at the start of a scheduler run). */
export function resetGeminiUsage(): void {
  _usageLog.length = 0;
}

/** Internal: record a usage entry (capped at _USAGE_LOG_MAX entries). */
function recordUsage(entry: GeminiUsageStats): void {
  _usageLog.push(entry);
  if (_usageLog.length > _USAGE_LOG_MAX) {
    _usageLog.splice(0, _usageLog.length - _USAGE_LOG_MAX);
  }
}

/** fetch with an AbortController timeout. Returns the Response or throws
 *  an Error whose message contains "timeout" so the retry loop can detect
 *  it. */
function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, { ...init, signal: controller.signal }).finally(() =>
    clearTimeout(timer)
  );
}

/** Sleep helper for exponential backoff. */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** True if the error looks like a transient network failure worth retrying
 *  (timeout, ECONNRESET, socket hang up, fetch failed). False for 429s and
 *  HTTP error statuses — those are handled by the model-rotation loop. */
function looksLikeTransientNetworkError(err: any): boolean {
  const msg: string = String(err?.message ?? err ?? "").toLowerCase();
  if (!msg) return false;
  if (msg.includes("timeout")) return true;
  if (msg.includes("aborted")) return true;
  if (msg.includes("econnreset")) return true;
  if (msg.includes("socket hang up")) return true;
  if (msg.includes("fetch failed")) return true;
  if (msg.includes("etimedout")) return true;
  if (msg.includes("enotfound")) return true; // DNS hiccup
  if (msg.includes("network")) return true;
  return false;
}

function getApiKey(): string {
  const key = process.env.GEMINI_API_KEY;
  if (!key) {
    throw new Error(
      "GEMINI_API_KEY is not set. Add it to your .env file — get one at " +
        "https://aistudio.google.com/app/apikey"
    );
  }
  return key;
}

function looksLikeRateLimitError(err: any): boolean {
  const msg: string = String(err?.message ?? err ?? "").toLowerCase();
  if (!msg) return false;
  if (msg.includes("429")) return true;
  if (msg.includes("rate limit")) return true;
  if (msg.includes("rate-limit")) return true;
  if (msg.includes("too many requests")) return true;
  if (msg.includes("resource_exhausted")) return true;
  return false;
}

function looksLikeInvalidModelError(err: any): boolean {
  const msg: string = String(err?.message ?? err ?? "").toLowerCase();
  if (!msg) return false;
  if (msg.includes("404")) return true;
  if (msg.includes("not found")) return true;
  if (msg.includes("does not exist")) return true;
  if (msg.includes("not_supported")) return true;
  if (msg.includes("no longer available")) return true;
  return false;
}

/**
 * Inspect a Gemini 429 response body to decide whether the per-DAY quota
 * (RPD) or the per-MINUTE quota (RPM) was hit. Both return HTTP 429, but they
 * have very different recovery semantics:
 *
 *   • RPM (per-minute): resets after ~60s. Apply a short cooldown.
 *   • RPD (per-day):   resets at UTC midnight. Mark day-exhausted.
 *
 * Gemini's error body typically looks like:
 *   { "error": { "code": 429, "message": "...quota metric 'GenerateContent
 *     Requests per Minute'...", "status": "RESOURCE_EXHAUSTED" } }
 *
 * We grep the message for the distinguishing phrases. When in doubt we assume
 * per-MINUTE (the common case) — a false "per-minute" verdict only costs a
 * 75s cooldown, whereas a false "per-day" verdict takes the model offline
 * until UTC rollover.
 */
function isDailyQuota429(body: any): boolean {
  const msg: string = String(
    body?.error?.message ?? body?.message ?? ""
  ).toLowerCase();
  if (!msg) return false;
  if (msg.includes("per day")) return true;
  if (msg.includes("per-day")) return true;
  if (msg.includes("daily quota")) return true;
  if (msg.includes("requests per day")) return true;
  if (msg.includes("generatecontent requests per day")) return true;
  // Explicit per-minute → definitely NOT daily.
  if (msg.includes("per minute")) return false;
  if (msg.includes("per-minute")) return false;
  if (msg.includes("requests per minute")) return false;
  // Ambiguous — assume per-minute (the common, recoverable case).
  return false;
}

// ─── Core call ──────────────────────────────────────────────────────────────

/**
 * Drive a single Gemini generateContent call through the rotator.
 *
 * Acquires a model from the given pool, calls the Gemini API directly, and
 * on success records the win. On a 429-style rate-limit error, marks the
 * model as exhausted for the day and tries the next available model.
 *
 * Returns the concatenated text from `candidates[0].content.parts[*].text`.
 *
 * Throws if:
 *   • GEMINI_API_KEY is missing
 *   • Every model in the pool is exhausted (acquire() raises)
 *   • A non-rate-limit, non-404 error occurs (propagated)
 */
// ─── AI-BRIEF-3-IMPROVEMENTS (Improvement 2): Gemini SDK transport ──────
//
// Mirror of the REST branch's model-rotation loop, but the wire call goes
// through the Gemini SDK transport (z-ai-web-dev-sdk). The SDK speaks an
// OpenAI-style chat-completions protocol that accepts the user's key
// format directly. The rotator's chosen model slug is threaded through
// unchanged in the `model` field.
//
// The SDK's response shape is OpenAI-compatible:
//   { choices: [{ message: { role, content } }], ... }
// We coerce Gemini-style {role: "model"} messages to {role: "assistant"}
// for the SDK, and thread `systemInstruction` in as a leading system
// message (the SDK supports the system role natively — no need for the
// REST-only `systemInstruction` body field).
//
// Error handling: SDK errors are wrapped to look like the REST branch's
// shapes — 429-shaped errors trigger model rotation via
// `looksLikeRateLimitError()`, 404-shaped errors mark the model
// ─── Dead code removed ─────────────────────────────────────────────────────
// The old callGeminiSdkTransport() function (lines 340-492) has been removed.
// It referenced `zai` (z-ai-web-dev-sdk) which is no longer installed.
// The function threw an error before ever reaching the zai.chat.completions
// call, so it was dead code. The getKeyFormat() now always returns "google"
// and the REST API handles all key formats (AIzaSy + AQ.).
// ──────────────────────────────────────────────────────────────────────────

export async function callGemini(
  messages: GeminiMessage[],
  options: GeminiCallOptions = {}
): Promise<{ content: string; modelUsed: string }> {
  const apiKey = getApiKey();
  const pool: Pool = options.pool ?? "extraction";
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
  const triedModels = new Set<string>();
  let lastErr: any;
  const callStartedAt = Date.now();

  // Improvement 2 — pick the transport based on key format. The SDK
  // branch is a peer of the REST branch (not a fallback): keys that
  // don't match the Google REST prefix simply cannot be sent to
  // generativelanguage.googleapis.com — they require the Gemini SDK
  // transport. The model slug chosen by the rotator is threaded
  // through unchanged.
  // getKeyFormat now always returns "google" — all key formats (AIzaSy + AQ.)
  // are accepted by the REST API. The old SDK transport path is removed.
  const keyFormat = getKeyFormat(apiKey);
  // keyFormat is always "google" now — no SDK transport fallback needed.
  // All keys go through the REST API below.

  for (;;) {
    let modelId: string;
    try {
      modelId = geminiRotator.acquire(pool);
    } catch (acquireErr: any) {
      throw acquireErr;
    }

    if (triedModels.has(modelId)) {
      throw new Error(
        `Gemini rotator returned already-tried model "${modelId}" — giving up. ` +
          `Last error: ${lastErr?.message ?? lastErr ?? "unknown"}`
      );
    }
    triedModels.add(modelId);

    // ─── Build the Gemini REST request body ────────────────────────────────
    const contents = messages
      .filter((m) => m.role !== "system")
      .map((m) => ({
        role: m.role === "model" ? "model" : "user",
        parts: [{ text: m.content }],
      }));

    const body: any = {
      contents,
      generationConfig: {
        temperature: options.temperature ?? 0.7,
        maxOutputTokens: options.maxOutputTokens ?? 2048,
        topP: 0.95,
      },
    };

    if (options.systemInstruction) {
      body.systemInstruction = {
        parts: [{ text: options.systemInstruction }],
      };
    }

    const url = `${GEMINI_BASE_URL}/${modelId}:generateContent?key=${apiKey}`;

    // ── Per-model retry loop for transient NETWORK errors ──────────────────
    // (timeouts, ECONNRESET, fetch failed). 429s and 404s break out of this
    // inner loop and trigger model rotation in the outer loop.
    let attempts = 0;
    let networkLastErr: any;
    for (;;) {
      attempts += 1;
      try {
        const res = await fetchWithTimeout(
          url,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          },
          timeoutMs
        );

        // 429 → rate limited. Break to outer loop for model rotation.
        if (res.status === 429) {
          const errBody429 = (await res.json().catch(() => ({}))) as GeminiResponse;
          const daily = isDailyQuota429(errBody429);
          geminiRotator.recordRateLimit(modelId, daily);
          lastErr = new Error(
            `Gemini API returned 429 (${daily ? "daily quota" : "per-minute"} rate limit) for model "${modelId}"`
          );
          console.warn(
            `[gemini-client] 429 on "${modelId}" (${daily ? "daily quota — day-exhausted" : "per-minute — 75s cooldown"}) — trying next model in pool.`
          );
          break; // → outer loop picks next model
        }

        // 404 / 400 with NOT_FOUND → model slug invalid. Break to outer loop.
        if (res.status === 404 || res.status === 400) {
          const errBody = (await res.json().catch(() => ({}))) as GeminiResponse;
          const errMsg = String(errBody?.error?.message ?? "").toLowerCase();
          if (
            errMsg.includes("not found") ||
            errMsg.includes("not_supported") ||
            errMsg.includes("does not exist") ||
            errMsg.includes("no longer available")
          ) {
            geminiRotator.recordRateLimit(modelId, true);
            lastErr = new Error(
              `Gemini model "${modelId}" is not available: ${errBody?.error?.message}`
            );
            console.warn(
              `[gemini-client] model "${modelId}" not available — marking exhausted and trying next.`
            );
            break; // → outer loop picks next model
          }
        }

        // 5xx → transient server error. Retry with backoff before giving up
        // on this model (don't rotate — the model is fine, the server is
        // just overloaded). After maxRetries, break to outer loop.
        if (res.status >= 500 && res.status < 600) {
          const errBody = (await res.json().catch(() => ({}))) as GeminiResponse;
          networkLastErr = new Error(
            `Gemini API server error ${res.status}: ${errBody?.error?.message ?? res.statusText}`
          );
          if (attempts > maxRetries) {
            console.warn(
              `[gemini-client] ${res.status} on "${modelId}" after ${attempts} attempts — trying next model.`
            );
            lastErr = networkLastErr;
            break; // → outer loop picks next model
          }
          const delay = RETRY_BASE_DELAY_MS * Math.pow(2, attempts - 1);
          console.warn(
            `[gemini-client] ${res.status} on "${modelId}" — retrying in ${delay}ms (attempt ${attempts}/${maxRetries})`
          );
          await sleep(delay);
          continue; // retry same model
        }

        if (!res.ok) {
          const errBody = (await res.json().catch(() => ({}))) as GeminiResponse;
          const rawMsg = String(errBody?.error?.message ?? res.statusText);
          const keyProblem =
            res.status === 401 ||
            /api key not valid|api_key_invalid|invalid api key/i.test(rawMsg);
          const err = new Error(
            keyProblem
              ? `GEMINI_API_KEY is invalid or revoked (Google: ${rawMsg}). Replace the key in Settings → Secrets and restart the app.`
              : `Gemini API request failed with status ${res.status}: ${rawMsg}`
          );
          // Non-recoverable error — propagate to caller
          throw err;
        }

        const data = (await res.json()) as GeminiResponse;

        // Check for blocked prompts
        if (data.promptFeedback?.blockReason) {
          // Still record usage (prompt tokens were consumed even though no
          // output was generated).
          const usage = data.usageMetadata ?? {};
          const stats: GeminiUsageStats = {
            model: modelId,
            promptTokenCount: usage.promptTokenCount ?? 0,
            candidatesTokenCount: usage.candidatesTokenCount ?? 0,
            totalTokenCount: usage.totalTokenCount ?? 0,
            durationMs: Date.now() - callStartedAt,
            attempts,
            at: new Date().toISOString(),
          };
          recordUsage(stats);
          options.onUsage?.(stats);
          return { content: "", modelUsed: modelId };
        }

        // Extract text from candidates[0].content.parts[*].text
        const parts = data.candidates?.[0]?.content?.parts ?? [];
        const text = parts
          .map((p) => p.text ?? "")
          .filter((t) => t.length > 0)
          .join("\n");

        // ── Token usage tracking ─────────────────────────────────────────
        const usage = data.usageMetadata ?? {};
        const stats: GeminiUsageStats = {
          model: modelId,
          promptTokenCount: usage.promptTokenCount ?? 0,
          candidatesTokenCount: usage.candidatesTokenCount ?? 0,
          totalTokenCount: usage.totalTokenCount ?? 0,
          durationMs: Date.now() - callStartedAt,
          attempts,
          at: new Date().toISOString(),
        };
        recordUsage(stats);
        options.onUsage?.(stats);

        geminiRotator.recordSuccess(modelId);
        return { content: text, modelUsed: modelId };
      } catch (e: unknown) {
        // ── Network error handling ───────────────────────────────────────
        // Rate-limit-shaped errors (429 in the message) → break to outer
        // loop for model rotation.
        if (looksLikeRateLimitError(e) || looksLikeInvalidModelError(e)) {
          const msgStr = String((e instanceof Error ? e.message : "")).toLowerCase();
          const daily =
            msgStr.includes("per day") ||
            msgStr.includes("daily quota") ||
            msgStr.includes("requests per day");
          geminiRotator.recordRateLimit(modelId, daily);
          lastErr = e;
          console.warn(
            `[gemini-client] transient error on "${modelId}" — trying next model. (${(e instanceof Error ? e.message : undefined)})`
          );
          break; // → outer loop picks next model
        }
        // Transient network error (timeout, ECONNRESET, fetch failed) →
        // retry with exponential backoff before rotating models.
        if (looksLikeTransientNetworkError(e)) {
          networkLastErr = e;
          if (attempts > maxRetries) {
            console.warn(
              `[gemini-client] network error on "${modelId}" after ${attempts} attempts — trying next model. (${(e instanceof Error ? e.message : undefined)})`
            );
            lastErr = e;
            break; // → outer loop picks next model
          }
          const delay = RETRY_BASE_DELAY_MS * Math.pow(2, attempts - 1);
          console.warn(
            `[gemini-client] network error on "${modelId}" — retrying in ${delay}ms (attempt ${attempts}/${maxRetries}). (${(e instanceof Error ? e.message : undefined)})`
          );
          await sleep(delay);
          continue; // retry same model
        }
        // Non-recoverable error — propagate to caller
        throw e;
      }
    }
    // If we broke out of the inner loop with a lastErr, the outer loop will
    // acquire the next model and retry. If there are no more models, acquire()
    // throws and the caller sees the error.
  }
}

/**
 * Convenience: single-prompt call. Uses the "extraction" pool by default.
 *
 *   const { content } = await callGeminiPrompt("Summarize this article...");
 */
export async function callGeminiPrompt(
  prompt: string,
  options?: GeminiCallOptions
): Promise<string> {
  const { content } = await callGemini(
    [{ role: "user", content: prompt }],
    options
  );
  return content;
}
