/**
 * GET /api/platform/key-status
 *
 * Returns the configuration status of the API keys the Hub's data pipelines
 * depend on:
 *   - GEMINI_API_KEY        (AI briefings, Mind Pipeline idea extraction, QuantLoop research agent)
 *   - FRED_API_KEY          (yield curve, HY OAS, regime classification)
 *   - ALPACA_API_KEY        (paper trading, live backtests, bot deployment)
 *   - ALPACA_API_SECRET     (paper trading, live backtests, bot deployment)
 *   - DISCORD_WEBHOOK_URL   (async notifications from pipelines)
 *   - CRAWLER_WEBHOOK_URL   (crawler/scraper status pings)
 *
 * Note: NEXTAUTH_SECRET and REALTIME_INTERNAL_TOKEN are intentionally NOT
 * checked here. Auth is disabled by default in the sandbox (no
 * ADMIN_PASSWORD_HASH), and the realtime-svc gracefully degrades when its
 * internal token is unset, so these never block the user-facing Hub. Surfacing
 * them in the Key Missing banner only creates noise the user can't act on.
 *
 * For each key, the response includes:
 *   - present        true if the env var is set to a non-empty, non-placeholder value
 *   - likelyValid    true if the value passes a per-key-type format check
 *   - hint           a short human-readable note on what's wrong (or null)
 *   - likelyReason   a technical reason string when likelyValid is false (or null)
 *   - docsUrl        where the user can obtain a real key
 *
 * The validators are now format-aware: each key kind has its own regex / shape
 * check that matches the real provider's key format. Placeholder values (e.g.
 * "your_key_here", "xxx", "change_me") are detected both as anchored prefix
 * patterns (which mark the key as not present at all) and as substrings inside
 * an otherwise well-shaped value (which marks the key as present but invalid
 * format). This catches the common copy/paste mistake of leaving the .env.example
 * placeholder text in the actual .env file.
 *
 * This endpoint is read-only - it never echoes the key values themselves,
 * only their presence/shape.
 */
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

type KeyKind =
  | "alpaca" // ALPACA_API_KEY / ALPACA_API_SECRET — 20-30 char alphanumeric
  | "gemini" // GEMINI_API_KEY — AIzaSy... (40) or AQ.... (40+)
  | "fred" // FRED_API_KEY — 32 char uppercase alphanumeric
  | "discord-webhook" // DISCORD_WEBHOOK_URL / CRAWLER_WEBHOOK_URL
  | "secret"; // NEXTAUTH_SECRET / REALTIME_INTERNAL_TOKEN — generic ≥16 char secret

interface KeyStatus {
  name: string;
  envVar: string;
  present: boolean;
  likelyValid: boolean;
  hint: string | null;
  likelyReason: string | null;
  docsUrl: string;
}

// Common placeholder values users sometimes leave in .env when they copy
// .env.example without filling it in. If we see one of these (as an anchored
// prefix), treat the key as not present at all.
const PLACEHOLDER_PATTERNS = [
  /^your[_-]?/i,
  /^xxx+$/i,
  /^changeme$/i,
  /^todo$/i,
  /^<.+>$/, // <your-key-here>
  /^replace[_-]?me$/i,
  /^put[_-]?your[_-]?/i,
  /^insert[_-]?your[_-]?/i,
];

// Substring patterns that, if found anywhere inside an otherwise well-shaped
// value, mark the value as a placeholder rather than a real key. These catch
// the common copy/paste mistake where the user pastes the entire
// `ALPACA_API_KEY=alpaca_key_here` line as the value.
const PLACEHOLDER_SUBSTRINGS = [
  "your_",
  "key_here",
  "placeholder",
  "xxx",
  "change_me",
  "changeme",
  "<",
  ">",
];

function isPlaceholder(v: string): boolean {
  return PLACEHOLDER_PATTERNS.some((re) => re.test(v));
}

function containsPlaceholderSubstring(v: string): boolean {
  const lower = v.toLowerCase();
  return PLACEHOLDER_SUBSTRINGS.some((s) => lower.includes(s));
}

/**
 * Per-kind format validator. Returns `{ likelyValid, likelyReason }`.
 * `likelyReason` is null when the value passes the format check, or a short
 * machine-friendly string explaining the format mismatch otherwise.
 *
 * `present` (whether the value is non-empty AND not an obvious placeholder) is
 * computed separately by `checkKey` — this function is only called for values
 * that are already `present === true`.
 */
function validateByKind(
  kind: KeyKind,
  stripped: string
): { likelyValid: boolean; likelyReason: string | null } {
  // First: substring placeholder check applies to ALL kinds. A value that
  // contains "your_", "key_here", "xxx", etc. is never a real key.
  if (containsPlaceholderSubstring(stripped)) {
    return {
      likelyValid: false,
      likelyReason: "value contains a placeholder substring (your_/key_here/xxx/...)",
    };
  }

  switch (kind) {
    case "alpaca": {
      // Real Alpaca keys: 20 chars (historical) or 24-30 chars (new format),
      // alphanumeric. Accept `/^[A-Z0-9]{20,30}$/i` after stripping whitespace.
      if (!/^[A-Za-z0-9]{20,30}$/.test(stripped)) {
        return {
          likelyValid: false,
          likelyReason:
            "format mismatch: expected 20-30 alphanumeric chars for Alpaca key",
        };
      }
      return { likelyValid: true, likelyReason: null };
    }
    case "gemini": {
      // Real Gemini keys: AIzaSy prefix (40 chars total: AIzaSy + 34 chars) OR
      // AQ. prefix (newer format, AQ. + 30+ chars).
      const isAIzaSy = /^AIzaSy[A-Za-z0-9_-]{34}$/.test(stripped);
      const isAQ = /^AQ\.[A-Za-z0-9_-]{30,}$/.test(stripped);
      if (!isAIzaSy && !isAQ) {
        return {
          likelyValid: false,
          likelyReason:
            "format mismatch: expected AIzaSy... (40 chars) or AQ.... (40+ chars) for Gemini key",
        };
      }
      return { likelyValid: true, likelyReason: null };
    }
    case "fred": {
      // Real FRED keys: 32 chars, alphanumeric uppercase.
      if (!/^[A-Z0-9]{32}$/.test(stripped)) {
        return {
          likelyValid: false,
          likelyReason:
            "format mismatch: expected 32 uppercase alphanumeric chars for FRED key",
        };
      }
      return { likelyValid: true, likelyReason: null };
    }
    case "discord-webhook": {
      // Must start with https://discord.com/api/webhooks/ or
      // https://discordapp.com/api/webhooks/
      const ok =
        stripped.startsWith("https://discord.com/api/webhooks/") ||
        stripped.startsWith("https://discordapp.com/api/webhooks/");
      if (!ok) {
        return {
          likelyValid: false,
          likelyReason:
            "format mismatch: expected URL starting with https://discord.com/api/webhooks/ or https://discordapp.com/api/webhooks/",
        };
      }
      return { likelyValid: true, likelyReason: null };
    }
    case "secret": {
      // Generic secret: non-empty + ≥16 chars + not a known placeholder.
      // (Placeholder check already done above.)
      if (stripped.length < 16) {
        return {
          likelyValid: false,
          likelyReason:
            "format mismatch: expected at least 16 chars for secret value",
        };
      }
      return { likelyValid: true, likelyReason: null };
    }
  }
}

function checkKey(envVar: string, docsUrl: string, kind: KeyKind): KeyStatus {
  // Read the raw value, then strip:
  //   - Leading/trailing whitespace (PowerShell paste often leaves \r\n)
  //   - Surrounding double quotes (when .env values are quoted like FOO="bar")
  //   - Surrounding single quotes (rare but happens with bash-style export)
  // Otherwise even a valid key fails the length / shape check.
  const rawValue = process.env[envVar] ?? "";
  const stripped = rawValue
    .trim()
    .replace(/^["']/, "") // leading quote
    .replace(/["']$/, "") // trailing quote
    .trim();

  const present = stripped.length > 0 && !isPlaceholder(stripped);

  let likelyValid = false;
  let likelyReason: string | null = null;

  if (present) {
    const result = validateByKind(kind, stripped);
    likelyValid = result.likelyValid;
    likelyReason = result.likelyReason;
  }

  let hint: string | null = null;
  if (!present) {
    hint = `${envVar} is not set in .env — this feature will not work.`;
  } else if (!likelyValid) {
    // Don't show the raw value (security). Show length + first 4 chars so the
    // user can sanity-check what they pasted without us leaking the key.
    const masked =
      stripped.length > 8
        ? `${stripped.slice(0, 4)}...${stripped.slice(-4)} (${stripped.length} chars)`
        : `(${stripped.length} chars)`;
    hint = `${envVar} is set (value: ${masked}) but doesn't match the expected ${kind} format. ${likelyReason ?? ""}`.trim();
  }

  return {
    name: envVar,
    envVar,
    present,
    likelyValid,
    hint,
    likelyReason,
    docsUrl,
  };
}

export async function GET() {
  const keys: KeyStatus[] = [
    checkKey(
      "GEMINI_API_KEY",
      "https://aistudio.google.com/app/apikey",
      "gemini"
    ),
    checkKey("FRED_API_KEY", "https://fredaccount.stlouisfed.org/apikeys", "fred"),
    checkKey(
      "ALPACA_API_KEY",
      "https://app.alpaca.markets/paper/dashboard/overview",
      "alpaca"
    ),
    checkKey(
      "ALPACA_API_SECRET",
      "https://app.alpaca.markets/paper/dashboard/overview",
      "alpaca"
    ),
    checkKey(
      "DISCORD_WEBHOOK_URL",
      "https://support.discord.com/hc/en-us/articles/228383668-Intro-to-Webhooks",
      "discord-webhook"
    ),
    checkKey(
      "CRAWLER_WEBHOOK_URL",
      "https://support.discord.com/hc/en-us/articles/228383668-Intro-to-Webhooks",
      "discord-webhook"
    ),
    // NEXTAUTH_SECRET and REALTIME_INTERNAL_TOKEN intentionally omitted —
    // see the header comment above. They never block the user-facing Hub.
  ];

  return NextResponse.json({
    keys,
    allConfigured: keys.every((k) => k.likelyValid),
    generatedAt: new Date().toISOString(),
  });
}
