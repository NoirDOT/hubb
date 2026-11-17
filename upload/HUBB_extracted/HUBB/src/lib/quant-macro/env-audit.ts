// ─── Env audit — comprehensive check of all env vars the macro pipeline uses ─
//
// The previous design silently fell back to hardcoded KNOWN_RATES / empty
// arrays when an API key was missing OR a fetch failed. This made stale data
// look like real data. Now this module is the single source of truth for
// "is the pipeline fully connected?" — every caller checks this before
// running, and the UI surfaces a clear ERROR when anything is missing.
//
// Three categories:
//   - required: missing/invalid → the feature is BROKEN, show a red error
//   - optional: missing → the feature degrades (e.g. no Telegram), show amber
//   - flags:    boolean-ish (AUTO_NOTIFY, QUANT_LOOP_AST_GATE_REQUIRED)

export type EnvKeyStatus = "ok" | "missing" | "invalid" | "placeholder";

export interface EnvKeyCheck {
  name: string;
  envVar: string;
  category: "required" | "optional" | "flag";
  /** What this key gates (shown in the UI). */
  feature: string;
  status: EnvKeyStatus;
  /** Present but format-mismatched / placeholder, etc. */
  detail?: string;
  /** Where to get a key if missing. */
  docsUrl?: string;
  /** Whether the value is set (true even if invalid format). */
  present: boolean;
}

export interface EnvAuditResult {
  keys: EnvKeyCheck[];
  allRequiredConfigured: boolean;
  generatedAt: string;
  summary: {
    ok: number;
    missing: number;
    invalid: number;
    placeholder: number;
  };
}

// ── Validators (per key kind) ──────────────────────────────────────────────
function isPlaceholder(v: string): boolean {
  const t = v.trim().toLowerCase();
  if (!t) return true;
  return [
    "your_key", "your_key_here", "key_here", "xxx", "change_me", "changeme",
    "<your_key>", "placeholder", "todo", "tbd", "replace_me", "your-key",
  ].some((p) => t === p || t.includes(p));
}

function validateFred(v: string): { ok: boolean; detail?: string } {
  // FRED keys are 32 uppercase alphanumeric
  if (!/^[A-Z0-9]{32}$/.test(v)) {
    return { ok: false, detail: "FRED keys are 32 uppercase alphanumeric chars (e.g. abc123...). Yours doesn't match." };
  }
  return { ok: true };
}

function validateGemini(v: string): { ok: boolean; detail?: string } {
  // Google AI Studio keys start with AIzaSy and are ~39-40 chars.
  // Z-AI/ZhipuAI keys start with "AQ." — those work via the Z-AI SDK fallback
  // but NOT with the Gemini API directly. Flag them so the user knows.
  if (v.startsWith("AIzaSy") && v.length >= 35) return { ok: true };
  if (v.startsWith("AQ.")) {
    return {
      ok: false,
      detail: "This is a Z-AI/ZhipuAI key (AQ. prefix), not a Google AI Studio key. The LLM router will fall back to the Z-AI SDK on every call (slower, noisier). Get a real Gemini key at https://aistudio.google.com/app/apikey.",
    };
  }
  return { ok: false, detail: "Gemini keys start with 'AIzaSy' and are ~39 chars. Yours doesn't match." };
}

function validateAlpacaKey(v: string): { ok: boolean; detail?: string } {
  if (!/^[A-Z0-9]{20,30}$/.test(v)) {
    return { ok: false, detail: "Alpaca keys are 20-30 uppercase alphanumeric chars." };
  }
  return { ok: true };
}

function validateAlpacaSecret(v: string): { ok: boolean; detail?: string } {
  if (v.length < 16) {
    return { ok: false, detail: "Alpaca secret is too short (expect ≥16 chars)." };
  }
  return { ok: true };
}

function validateDiscordWebhook(v: string): { ok: boolean; detail?: string } {
  if (!v.startsWith("https://discord.com/api/webhooks/") && !v.startsWith("https://discordapp.com/api/webhooks/")) {
    return { ok: false, detail: "Discord webhook must start with https://discord.com/api/webhooks/..." };
  }
  return { ok: true };
}

function validateUrl(v: string): { ok: boolean; detail?: string } {
  try {
    const u = new URL(v);
    if (!u.protocol.startsWith("http")) throw new Error("must be http(s)");
    return { ok: true };
  } catch {
    return { ok: false, detail: "Must be a valid http(s) URL." };
  }
}

function validateTelegramToken(v: string): { ok: boolean; detail?: string } {
  // Format: <bot_id>:<token>  e.g. 123456789:ABCdef...
  if (!/^\d{6,12}:[A-Za-z0-9_-]{30,}$/.test(v)) {
    return { ok: false, detail: "Telegram bot tokens look like '123456789:ABCdef...'. Yours doesn't match." };
  }
  return { ok: true };
}

// ── The complete key registry ─────────────────────────────────────────────
// Every env var the macro pipeline uses. Add new keys here.
const ENV_REGISTRY: Array<{
  name: string;
  envVar: string;
  category: "required" | "optional" | "flag";
  feature: string;
  docsUrl?: string;
  validate?: (v: string) => { ok: boolean; detail?: string };
}> = [
  {
    name: "FRED API key",
    envVar: "FRED_API_KEY",
    category: "required",
    feature: "Policy rates, CPI, GDP, unemployment, yield curve, HY OAS",
    docsUrl: "https://fredaccount.stlouisfed.org/apikeys",
    validate: validateFred,
  },
  {
    name: "Gemini API key",
    envVar: "GEMINI_API_KEY",
    category: "required",
    feature: "AI briefings (5-pass LLM), idea extraction, scenario triggers",
    docsUrl: "https://aistudio.google.com/app/apikey",
    validate: validateGemini,
  },
  {
    name: "Alpaca API key",
    envVar: "ALPACA_API_KEY",
    category: "required",
    feature: "Paper trading (live order submission + position sync)",
    docsUrl: "https://app.alpaca.markets/paper/dashboard/overview",
    validate: validateAlpacaKey,
  },
  {
    name: "Alpaca API secret",
    envVar: "ALPACA_API_SECRET",
    category: "required",
    feature: "Paper trading (secret half of the Alpaca keypair)",
    docsUrl: "https://app.alpaca.markets/paper/dashboard/overview",
    validate: validateAlpacaSecret,
  },
  {
    name: "Discord webhook",
    envVar: "DISCORD_WEBHOOK_URL",
    category: "optional",
    feature: "Discord notifications (macro run summaries, alerts)",
    docsUrl: "https://support.discord.com/hc/en-us/articles/22884618779543-Webhooks-Usage-101",
    validate: validateDiscordWebhook,
  },
  {
    name: "Crawler webhook",
    envVar: "CRAWLER_WEBHOOK_URL",
    category: "optional",
    feature: "Article crawler notifications (QuantMind idea pipeline)",
    validate: validateDiscordWebhook,
  },
  {
    name: "Telegram bot token",
    envVar: "TELEGRAM_BOT_TOKEN",
    category: "optional",
    feature: "Telegram notifications (macro run summaries)",
    docsUrl: "https://core.telegram.org/bots#creating-a-new-bot",
    validate: validateTelegramToken,
  },
  {
    name: "Telegram chat ID",
    envVar: "TELEGRAM_CHAT_ID",
    category: "optional",
    feature: "Telegram notifications (destination chat)",
  },
  {
    name: "Alpha Vantage key",
    envVar: "ALPHA_VANTAGE_KEY",
    category: "optional",
    feature: "COT data fallback (Source 5 — FRED + cot-reports.com are primary)",
    docsUrl: "https://www.alphavantage.co/support/#api-key",
  },
  {
    name: "Trading Economics key",
    envVar: "TRADING_ECONOMICS_KEY",
    category: "optional",
    feature: "Trading Economics calendar (unused in TS port — notifier config only)",
    docsUrl: "https://docs.tradingeconomics.com/",
  },
  {
    name: "Nasdaq Data Link key",
    envVar: "NASDAQ_DATA_LINK_KEY",
    category: "optional",
    feature: "Nasdaq Data Link (unused in TS port — notifier config only)",
    docsUrl: "https://data.nasdaq.com/",
  },
  {
    name: "Backtest service URL",
    envVar: "BACKTEST_SVC_URL",
    category: "required",
    feature: "Python backtest-svc (edge + combo backtests, quant-loop AST gate)",
    validate: validateUrl,
  },
  {
    name: "MT5 bridge URL",
    envVar: "MT5_BRIDGE_URL",
    category: "optional",
    feature: "MT5 trade bridge (live position ingest)",
    validate: validateUrl,
  },
  {
    name: "Auto-notify after macro run",
    envVar: "AUTO_NOTIFY_AFTER_MACRO_RUN",
    category: "flag",
    feature: "Set to 'true' to auto-send Discord + Telegram after every macro run",
  },
  {
    name: "QuantLoop AST gate required",
    envVar: "QUANT_LOOP_AST_GATE_REQUIRED",
    category: "flag",
    feature: "Set to 'true' to reject LLM-generated Python that fails the backtest-svc AST gate (recommended)",
  },
];

// ── The audit function ─────────────────────────────────────────────────────
function getEnv(name: string): string {
  // Strip surrounding quotes + whitespace
  const v = process.env[name] ?? "";
  return v.trim().replace(/^["']|["']$/g, "");
}

export function auditEnv(): EnvAuditResult {
  const keys: EnvKeyCheck[] = [];
  for (const entry of ENV_REGISTRY) {
    const raw = getEnv(entry.envVar);
    const present = raw.length > 0;
    let status: EnvKeyStatus = "ok";
    let detail: string | undefined;

    if (!present) {
      status = "missing";
    } else if (isPlaceholder(raw)) {
      status = "placeholder";
      detail = "Value is a placeholder (e.g. 'your_key_here'). Replace with a real key.";
    } else if (entry.validate) {
      const v = entry.validate(raw);
      if (!v.ok) {
        status = "invalid";
        detail = v.detail;
      }
    }

    keys.push({
      name: entry.name,
      envVar: entry.envVar,
      category: entry.category,
      feature: entry.feature,
      status,
      detail,
      docsUrl: entry.docsUrl,
      present,
    });
  }

  const summary = {
    ok: keys.filter((k) => k.status === "ok").length,
    missing: keys.filter((k) => k.status === "missing").length,
    invalid: keys.filter((k) => k.status === "invalid").length,
    placeholder: keys.filter((k) => k.status === "placeholder").length,
  };

  const allRequiredConfigured = keys
    .filter((k) => k.category === "required")
    .every((k) => k.status === "ok");

  return {
    keys,
    allRequiredConfigured,
    generatedAt: new Date().toISOString(),
    summary,
  };
}

// ── Convenience: throw a clear error if a required key is missing ──────────
// Used by the macro pipeline to fail FAST with a clear message instead of
// silently degrading.
export class MissingEnvError extends Error {
  constructor(
    public readonly envVar: string,
    public readonly feature: string,
    public readonly docsUrl?: string,
  ) {
    super(
      `Missing required env var ${envVar} (gates: ${feature}).` +
        (docsUrl ? ` Get a key at ${docsUrl}` : "") +
        ` — add it to .env, restart the dev server, then re-run.`,
    );
    this.name = "MissingEnvError";
  }
}

export class InvalidEnvError extends Error {
  constructor(
    public readonly envVar: string,
    public readonly detail: string,
  ) {
    super(
      `Invalid env var ${envVar}: ${detail} — fix the value in .env, restart the dev server, then re-run.`,
    );
    this.name = "InvalidEnvError";
  }
}

/**
 * Assert that a required env var is present + valid. Throws MissingEnvError
 * or InvalidEnvError with a clear, actionable message.
 */
export function requireEnv(envVar: string, feature: string, opts: { validate?: (v: string) => { ok: boolean; detail?: string }; docsUrl?: string } = {}): string {
  const raw = getEnv(envVar);
  if (!raw || isPlaceholder(raw)) {
    throw new MissingEnvError(envVar, feature, opts.docsUrl);
  }
  if (opts.validate) {
    const v = opts.validate(raw);
    if (!v.ok) {
      throw new InvalidEnvError(envVar, v.detail || "invalid format");
    }
  }
  return raw;
}
