// ─── Gemini free-tier model rotation (port of gemini_rotation.py) ────────────
//
//   const modelId = geminiRotator.acquire("extraction");
//   ... make the ZAI call with `model: modelId` ...
//   geminiRotator.recordSuccess(modelId)   // or
//   geminiRotator.recordFailure(modelId, /* rateLimited */ true);
//
// Tracks daily RPD usage per model against known free-tier caps and picks
// the best available model on every call. When a model hits its daily cap
// it's skipped until the next UTC day rollover. Persists usage to a local
// JSON file so it survives process restarts.
//
// Three pools are tracked separately:
// - "chat": USER-FACING interactive AI (AI Coach, strategy generator).
//   gemini-2.5-flash is RESERVED here (tier 0) so background tasks can't
//   day-exhaust it — the user's AI Coach always has at least one model.
//   3.1-flash-lite and 3.5-flash-lite follow as overflow.
// - "extraction": background reasoning-heavy tasks (paper_flow, idea
//   extraction, macro briefings). 3.1-flash-lite first (best RPD), then
//   3.5-flash-lite. 2.5-flash is NOT in this pool — it's reserved for chat.
// - "lightweight": tagging, dedup checks, short classification. 3.5-flash-lite
//   absorbs this volume so it doesn't compete with extraction's budget.
//
// NOTE on ZAI gateway: z-ai-web-dev-sdk's `CreateChatCompletionBody` accepts
// an optional `model` field. We pass the rotator's chosen modelId straight
// through. Whether the ZAI gateway actually honors these specific Gemini /
// Gemma slugs (or silently routes to its own default) is gateway-dependent
// and untestable from this sandbox — but the rotator's value here is the
// daily RPD budget tracking, exhaustion detection on 429 errors, and
// fail-over to the next model when one is exhausted. The actual model used
// by ZAI may differ if the gateway ignores the `model` field; that's fine.

import fs from "node:fs";
import path from "node:path";

// ─── Types ──────────────────────────────────────────────────────────────────

export type Pool = "chat" | "extraction" | "lightweight";

export interface ModelBudget {
  /** Identifier passed to z-ai-web-dev-sdk's `model` field. */
  modelId: string;
  /** Requests per minute cap. */
  rpm: number;
  /** Requests per day cap. */
  rpd: number;
  /** Lower tier = preferred (tried first) within a pool. */
  tier: number;
  /** Which pool this model serves. */
  pool: Pool;
}

export interface ModelStatus {
  used: number;
  rpdCap: number;
  remaining: number;
}

interface UsageState {
  /** YYYY-MM-DD UTC string — used to roll over the day. */
  date: string;
  /** modelId → today's call count. */
  calls: Record<string, number>;
  /** modelId → Date.now() ms of last call (NOT persisted; pacing resets on restart). */
  lastCallTs: Record<string, number>;
  /** modelId → Date.now() ms until which the model is in cooldown (NOT persisted).
   *  Set when a per-MINUTE 429 is received — the model is skipped for
   *  COOLDOWN_MS but NOT marked day-exhausted, so a brief RPM burst doesn't
   *  take the model offline for the whole day. */
  cooldowns: Record<string, number>;
}

// ─── Static budget table ───────────────────────────────────────────────────
//
// Direct Google Gemini API slugs (no litellm prefix). These hit
// https://generativelanguage.googleapis.com/v1beta/models/{slug}:generateContent
// using GEMINI_API_KEY from .env. Free-tier rate limits per Google AI Studio
// docs (verified Aug 2026):
//   • gemini-2.5-flash:          5 RPM,  20 RPD  (best quality, reserved for chat)
//   • gemini-3.1-flash-lite:    15 RPM, 500 RPD  (high RPD, good for background)
//   • gemini-3.5-flash-lite:    15 RPM, 500 RPD  (high RPD, fast & lightweight)
//
// The "chat" pool serves user-facing interactive AI (AI Coach). The
// "extraction" pool serves background reasoning-heavy tasks (idea extraction,
// paper analysis). The "lightweight" pool absorbs high-volume tasks (tagging,
// dedup checks). All pools use real Google Gemini models — no ZAI gateway.
//
// KEY DESIGN: gemini-2.5-flash is RESERVED for the "chat" pool only. This
// means background extraction tasks can NEVER day-exhaust 2.5-flash, so the
// user's AI Coach always has at least one model available even when the
// background scheduler has burned through 3.1-flash-lite and 3.5-flash-lite.

export const DEFAULT_BUDGETS: ModelBudget[] = [
  // ── chat pool — USER-FACING interactive AI (AI Coach, strategy generator).
  //    3.8-flash is the reserved tier-0 model (background never touches it).
  //    Previous-gen Flash models follow as overflow, each with its own 20 RPD.
  //    Total chat pool: 80 RPD across 4 models.
  {
    modelId: "gemini-3.8-flash",
    rpm: 5,
    rpd: 20,
    tier: 0,
    pool: "chat",
  },
  {
    modelId: "gemini-3.7-flash",
    rpm: 5,
    rpd: 20,
    tier: 1,
    pool: "chat",
  },
  {
    modelId: "gemini-3.6-flash",
    rpm: 5,
    rpd: 20,
    tier: 2,
    pool: "chat",
  },
  {
    modelId: "gemini-3.5-flash",
    rpm: 5,
    rpd: 20,
    tier: 3,
    pool: "chat",
  },
  {
    modelId: "gemini-3.5-flash-lite",
    rpm: 15,
    rpd: 500,
    tier: 4,
    pool: "chat",
  },

  // ── extraction pool — background reasoning-heavy tasks (idea extraction,
  //    macro briefings). 3.5-flash-lite has the highest RPD (500).
  {
    modelId: "gemini-3.5-flash-lite",
    rpm: 15,
    rpd: 500,
    tier: 0,
    pool: "extraction",
  },

  // ── lightweight pool — tagging, dedup checks, short classification.
  {
    modelId: "gemini-3.5-flash-lite",
    rpm: 15,
    rpd: 500,
    tier: 0,
    pool: "lightweight",
  },
];

// ─── Helpers ─────────────────────────────────────────────────────────────────

function todayUtc(): string {
  const d = new Date();
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

const DEFAULT_STATE_PATH = path.join(
  process.cwd(),
  "db",
  "gemini-rotation-state.json"
);

const DEFAULT_RPD_SAFETY_MARGIN = 0.9;

/** How long (ms) to skip a model after a per-MINUTE 429. Gemini's free-tier
 *  RPM limits reset after ~60s, so 75s gives a safe buffer. Daily-quota 429s
 *  bypass this and mark the model day-exhausted (wait for UTC rollover). */
const DEFAULT_COOLDOWN_MS = 75_000;

// ─── GeminiRotator ──────────────────────────────────────────────────────────

export class GeminiRotator {
  private budgets: ModelBudget[];
  private statePath: string;
  /** Leave headroom under the hard cap so a burst doesn't 429 you right at the boundary. */
  readonly rpdSafetyMargin: number;
  /** Per-minute 429 cooldown duration. */
  readonly cooldownMs: number;
  private state: UsageState;

  constructor(opts?: {
    budgets?: ModelBudget[];
    statePath?: string;
    rpdSafetyMargin?: number;
    cooldownMs?: number;
  }) {
    this.budgets = opts?.budgets ?? DEFAULT_BUDGETS;
    this.statePath = opts?.statePath ?? DEFAULT_STATE_PATH;
    this.rpdSafetyMargin = opts?.rpdSafetyMargin ?? DEFAULT_RPD_SAFETY_MARGIN;
    this.cooldownMs = opts?.cooldownMs ?? DEFAULT_COOLDOWN_MS;
    this.state = this.loadState();
  }

  // ── Public API ────────────────────────────────────────────────────────────

  /**
   * Return the model id to use for the next call in the given pool.
   *
   * Picks the lowest-tier model that hasn't exhausted its daily RPD budget
   * (with the 0.9 safety margin) AND isn't in a per-minute cooldown. RPM
   * pacing is advisory — see `paceIfNeeded()` — since Next.js API routes
   * shouldn't sleep.
   *
   * Throws if every model in the pool is either day-exhausted or cooling down.
   * The error message distinguishes the two cases so the caller can decide
   * whether to retry shortly (cooldown) or wait for UTC rollover (exhausted).
   *
   * @param pool "chat" (user-facing) | "extraction" (background reasoning)
   *            | "lightweight" (tag/dedup)
   */
  acquire(pool: Pool = "extraction"): string {
    this.rollDayIfNeeded();
    const now = Date.now();

    // First pass: find an available model (not day-exhausted, not in cooldown).
    const budget = this.pickModel(pool, now);
    if (budget) {
      this.state.lastCallTs[budget.modelId] = now;
      return budget.modelId;
    }

    // No model available. Figure out WHY so the error message is actionable.
    const candidates = this.budgets
      .filter((b) => b.pool === pool)
      .sort((a, b) => a.tier - b.tier);
    const coolingDown: string[] = [];
    const dayExhausted: string[] = [];
    const seen = new Set<string>();
    for (const b of candidates) {
      if (seen.has(b.modelId)) continue;
      seen.add(b.modelId);
      const cd = this.state.cooldowns[b.modelId];
      if (cd && cd > now) {
        coolingDown.push(`${b.modelId} (${Math.ceil((cd - now) / 1000)}s)`);
        continue;
      }
      const used = this.state.calls[b.modelId] ?? 0;
      const cap = Math.floor(b.rpd * this.rpdSafetyMargin);
      if (used >= cap) {
        dayExhausted.push(b.modelId);
      }
    }

    if (coolingDown.length > 0 && dayExhausted.length === 0) {
      // All in cooldown — transient. Caller should retry in ~max(cooldowns) seconds.
      throw new Error(
        `All Gemini models in pool=${JSON.stringify(pool)} are in a per-minute ` +
          `cooldown (rate-limited): ${coolingDown.join(", ")}. ` +
          `Retry in ~75s — these are RPM limits, not daily quotas.`
      );
    }
    if (dayExhausted.length > 0 && coolingDown.length > 0) {
      throw new Error(
        `All Gemini models in pool=${JSON.stringify(pool)} are unavailable: ` +
          `day-exhausted [${dayExhausted.join(", ")}] and cooling-down [${coolingDown.join(", ")}]. ` +
          `Wait for UTC rollover for the day-exhausted models.`
      );
    }
    throw new Error(
      `All Gemini free-tier models in pool=${JSON.stringify(
        pool
      )} have exhausted their daily RPD budget. ` +
        `Wait for UTC rollover or add more models to DEFAULT_BUDGETS.`
    );
  }

  /** Call after a successful request to increment the daily counter. */
  recordSuccess(modelId: string): void {
    this.state.calls[modelId] = (this.state.calls[modelId] ?? 0) + 1;
    this.state.lastCallTs[modelId] = Date.now();
    this.saveState();
  }

  /**
   * Call after a failed request.
   *
   * DEPRECATED for rate-limit handling — prefer `recordRateLimit()` which
   * distinguishes per-minute (RPM) from per-day (RPD) 429s. This method is
   * kept for backward compatibility and treats every `rateLimited=true` as a
   * DAILY quota hit (the old behaviour), which is overly aggressive for
   * Gemini's free tier where most 429s are per-MINUTE.
   */
  recordFailure(modelId: string, rateLimited = false): void {
    if (rateLimited) {
      this.recordRateLimit(modelId, true);
    } else {
      this.saveState();
    }
  }

  /**
   * Record a rate-limit (429) on `modelId`.
   *
   * Gemini's free tier has TWO independent limits that both return HTTP 429:
   *
   *   • Per-MINUTE (RPM): e.g. 15 req/min for gemini-3.1-flash-lite. Resets after
   *     ~60s. This is the COMMON case — a burst of requests trips it.
   *
   *   • Per-DAY (RPD): e.g. 1500 req/day. Resets at UTC midnight. This only
   *     fires when you've genuinely exhausted the daily quota.
   *
   * The old behaviour marked the model day-exhausted on ANY 429, which meant
   * a brief RPM burst took all 3 extraction models offline for the rest of
   * the day — the user would see "all exhausted" and have no recourse but to
   * wait for UTC rollover, even though the models would work again 60s later.
   *
   * The fix: if `dailyQuotaHit` is true (the 429 body explicitly mentions a
   * daily / per-day / RPD quota), mark the model day-exhausted. Otherwise
   * apply a short cooldown (default 75s) and leave the daily counter alone —
   * the model becomes available again once the RPM window resets.
   *
   * @param modelId The model slug that returned 429.
   * @param dailyQuotaHit True ONLY when the 429 response body indicates the
   *   per-DAY quota (not the per-minute RPM limit) was exceeded. The caller
   *   (gemini-client.ts) parses the error body to decide.
   */
  recordRateLimit(modelId: string, dailyQuotaHit: boolean): void {
    if (dailyQuotaHit) {
      const budget = this.budgetFor(modelId);
      if (budget) {
        // Force day-exhausted.
        this.state.calls[modelId] = budget.rpd;
      }
      // Clear any stale cooldown — the model is now fully offline for the day.
      delete this.state.cooldowns[modelId];
    } else {
      // Per-minute RPM limit — cool down briefly, don't touch the daily counter.
      this.state.cooldowns[modelId] = Date.now() + this.cooldownMs;
    }
    this.saveState();
  }

  /**
   * Snapshot of today's usage per model, for logging / debugging / UI.
   *
   * @param pool If given, only include models in that pool. Otherwise
   *   every model across both pools (deduplicated by modelId, since
   *   Flash-Lite appears in both).
   */
  status(pool?: Pool): Record<string, ModelStatus> {
    this.rollDayIfNeeded();
    const out: Record<string, ModelStatus> = {};
    const seen = new Set<string>();
    for (const b of this.budgets) {
      if (pool && b.pool !== pool) continue;
      if (seen.has(b.modelId)) continue;
      seen.add(b.modelId);
      const used = this.state.calls[b.modelId] ?? 0;
      out[b.modelId] = {
        used,
        rpdCap: b.rpd,
        remaining: Math.max(
          0,
          Math.floor(b.rpd * this.rpdSafetyMargin) - used
        ),
      };
    }
    return out;
  }

  /**
   * Returns the number of ms the caller SHOULD wait before issuing the
   * next call to `modelId`, based on the model's RPM cap and the
   * last-call timestamp. Always returns 0 or a positive number.
   *
   * Advisory only — does NOT sleep. Logs a warning when the wait is > 0
   * so server-side logs surface the pacing concern. Next.js API routes
   * shouldn't sleep; the caller can decide whether to await a delay
   * themselves (the value returned is the recommended wait).
   */
  paceIfNeededMs(modelId: string): number {
    const b = this.budgetFor(modelId);
    if (!b) return 0;
    const minIntervalMs = Math.floor(60_000 / b.rpm);
    const last = this.state.lastCallTs[modelId];
    if (!last) return 0;
    const elapsed = Date.now() - last;
    const remaining = minIntervalMs - elapsed;
    if (remaining > 0) {
      console.warn(
        `[gemini-rotator] pacing warning: ${modelId} RPM cap is ${b.rpm}/min; ` +
          `last call was ${elapsed}ms ago, minimum interval is ${minIntervalMs}ms. ` +
          `(advisory only — not sleeping in Next.js API route)`
      );
      return remaining;
    }
    return 0;
  }

  /** Force a day rollover — resets all counters (useful for admin reset). */
  forceRollover(): void {
    this.state = { date: todayUtc(), calls: {}, lastCallTs: {}, cooldowns: {} };
    this.saveState();
  }

  /** Reset a single model's daily counter (useful after a transient 429
   *  wrongly marked it exhausted). */
  resetModel(modelId: string): void {
    delete this.state.calls[modelId];
    delete this.state.cooldowns[modelId];
    this.saveState();
  }

  // ── Internals ─────────────────────────────────────────────────────────────

  private pickModel(pool: Pool, now: number = Date.now()): ModelBudget | null {
    const candidates = this.budgets
      .filter((b) => b.pool === pool)
      .sort((a, b) => a.tier - b.tier);
    const seen = new Set<string>();
    for (const b of candidates) {
      // Same modelId can appear in both pools (e.g. flash-lite). Within a
      // single pool we only need to consider it once.
      if (seen.has(b.modelId)) continue;
      seen.add(b.modelId);
      const used = this.state.calls[b.modelId] ?? 0;
      const cap = Math.floor(b.rpd * this.rpdSafetyMargin);
      if (used >= cap) continue; // day-exhausted
      const cd = this.state.cooldowns[b.modelId];
      if (cd && cd > now) continue; // in per-minute cooldown
      return b;
    }
    return null;
  }

  private budgetFor(modelId: string): ModelBudget | null {
    return this.budgets.find((b) => b.modelId === modelId) ?? null;
  }

  private rollDayIfNeeded(): void {
    const today = todayUtc();
    if (this.state.date !== today) {
      // New UTC day — reset daily counters. Cooldowns are in-memory only and
      // almost certainly expired by now, but clear them for cleanliness.
      this.state = { date: today, calls: {}, lastCallTs: {}, cooldowns: {} };
      this.saveState();
    }
  }

  private loadState(): UsageState {
    try {
      if (fs.existsSync(this.statePath)) {
        const raw = fs.readFileSync(this.statePath, "utf-8");
        const parsed = JSON.parse(raw) as Partial<UsageState> | null;
        return {
          date: parsed?.date ?? todayUtc(),
          calls:
            parsed?.calls && typeof parsed.calls === "object"
              ? (parsed.calls as Record<string, number>)
              : {},
          // last_call_ts + cooldowns are intentionally NOT persisted —
          // pacing and per-minute cooldowns reset on every process restart
          // (a stale cooldown from a killed process would needlessly block
          // a model that's been idle for hours).
          lastCallTs: {},
          cooldowns: {},
        };
      }
    } catch (err) {
      // Corrupt or unreadable state file — start fresh. Don't crash the call.
      console.warn(
        `[gemini-rotator] failed to read state file ${this.statePath}: ${
          (err as Error)?.message ?? err
        }`
      );
    }
    return { date: todayUtc(), calls: {}, lastCallTs: {}, cooldowns: {} };
  }

  private saveState(): void {
    try {
      // Ensure parent dir exists (the db/ folder is created at init, but be safe).
      const dir = path.dirname(this.statePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(
        this.statePath,
        JSON.stringify(
          { date: this.state.date, calls: this.state.calls },
          null,
          2
        )
      );
    } catch (err) {
      // Persistence failure must not crash the call — the in-memory state
      // is still valid for this process; next restart will lose the count.
      console.warn(
        `[gemini-rotator] failed to persist state file ${this.statePath}: ${
          (err as Error)?.message ?? err
        }`
      );
    }
  }
}

// ─── Standalone RPM-pacing helper (delegates to the singleton) ──────────────
//
// Convenience export so call-sites can `await paceIfNeeded(modelId)` without
// importing the singleton. Returns the recommended wait in ms (0 = no wait
// needed). Advisory only — does NOT sleep.

export async function paceIfNeeded(modelId: string): Promise<number> {
  return geminiRotator.paceIfNeededMs(modelId);
}

// ─── Singleton (module-level — survives across requests within one process) ──

export const geminiRotator = new GeminiRotator();
