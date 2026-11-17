// ─── SetupCard → QmIdea converter ──────────────────────────────────────────
//
// Closes the macro→idea→backtest loop.
//
//   Pass 5 (runSynthesis in ai-briefing.ts) extracts 2-3 structured
//   `SetupCard[]` per briefing — each with `pair`, `direction`, `timeHorizon`,
//   `confidence`, `thesis`, `entryRationale`, `keyLevels`, `riskFlags`. These
//   currently live only inside the briefing's `setupsJson` column.
//
//   `setupCardToIdeaFields(setup, briefing)` converts one SetupCard into the
//   Prisma `QmIdea` create fields (camelCase, JSON-stringified arrays — the
//   shape `ideaToDb()` in `src/lib/quant-mind/persist.ts` produces) so the
//   route handler can call `db.qmIdea.create({ data: { id, ...fields } })`
//   directly.
//
// Every normalization decision (time-horizon remap, asset-class guess,
// confidence rescale, default exit conditions, etc.) is recorded in
// `warnings[]` so the UI can surface them in the success toast and the
// persisted `notes` column can be mined later by the learning loop.

import type { Prisma } from "@prisma/client";
import type { SetupCard } from "./ai-briefing";
import type { BriefingRecord } from "./ai-briefing-persist";

/** Convenience alias — the loaded briefing row from `getBriefing()`. */
export type BriefingRow = BriefingRecord;

// ─── Indicator name extraction ─────────────────────────────────────────────
//
// Regex-matches common indicator names from the thesis + entry rationale.
// Order matters only for readability — we dedupe by canonical name.

const INDICATOR_PATTERNS: Array<{ name: string; regex: RegExp }> = [
  { name: "RSI", regex: /\bRSI\b/ },
  { name: "MACD", regex: /\bMACD\b/ },
  { name: "EMA", regex: /\bEMA\b/ },
  { name: "SMA", regex: /\bSMA\b/ },
  { name: "Bollinger", regex: /\bBollinger\b/i },
  { name: "ATR", regex: /\bATR\b/ },
  { name: "Fibonacci", regex: /\bFibonacci\b|\bFib\b/i },
  { name: "PDH", regex: /\bPDH\b/ },
  { name: "PDL", regex: /\bPDL\b/ },
  { name: "Asia high", regex: /\bAsia\s+high\b/i },
  { name: "Asia low", regex: /\bAsia\s+low\b/i },
];

// ─── Helpers ───────────────────────────────────────────────────────────────

/**
 * Map a SetupCard.timeHorizon (free-form string from the LLM, e.g.
 * "swing" / "intraday" / "position" / "short" / "medium" / "long" / "scalp")
 * onto the QmIdea `TimeHorizon` enum (`"intraday" | "swing" | "position"`).
 *
 * The QmIdea enum doesn't have a `"scalp"` value — scalping is essentially
 * very-short-term intraday trading — so `"scalp"` and `"short"` both map to
 * `"intraday"`. Any unrecognized value defaults to `"swing"` with a warning.
 */
function mapTimeHorizon(input: string, warnings: string[]): string {
  const v = (input ?? "").trim().toLowerCase();
  if (v === "intraday" || v === "swing" || v === "position") {
    return v;
  }
  if (v === "scalp" || v === "short") {
    if (v === "scalp") {
      warnings.push(
        "Setup timeHorizon 'scalp' mapped to 'intraday' (QmIdea enum has no 'scalp' value)."
      );
    } else {
      warnings.push(
        "Setup timeHorizon 'short' mapped to 'intraday' (closest valid enum)."
      );
    }
    return "intraday";
  }
  if (v === "medium") {
    return "swing";
  }
  if (v === "long") {
    return "position";
  }
  // Fuzzy contains-based detection (handles e.g. "medium-term", "intraday only").
  if (v.includes("intraday") || v.includes("scalp") || v.includes("short")) {
    return "intraday";
  }
  if (v.includes("swing") || v.includes("medium")) {
    return "swing";
  }
  if (v.includes("position") || v.includes("long")) {
    return "position";
  }
  warnings.push(`Unknown timeHorizon '${input}' defaulted to 'swing'.`);
  return "swing";
}

/**
 * Derive `assetClasses` from the setup.pair string.
 *
 *   - Crypto: contains `"BTC"` or `"ETH"` (case-insensitive, no word-boundary
 *     requirement so `"BTCUSD"`, `"ETH/USD"`, `"BTC-USDT"` all match)
 *   - Commodities: contains `"XAU"` or `"Gold"`
 *   - Forex: 6-letter uppercase (`"EURUSD"`) OR contains `"/"` (`"EUR/USD"`)
 *   - Equities: 1-5 letter uppercase ticker (`"AAPL"`, `"TSLA"`)
 *   - Default: `["forex"]` (the macro engine is FX-first)
 */
function deriveAssetClasses(pair: string): string[] {
  const p = pair ?? "";
  if (/BTC|ETH/i.test(p)) return ["crypto"];
  if (/XAU|Gold/i.test(p)) return ["commodities"];
  if (/^[A-Z]{6}$/.test(p) || p.includes("/")) return ["forex"];
  if (/^[A-Z]{1,5}$/.test(p)) return ["equities"];
  return ["forex"];
}

/** Regex-match common indicator names from one or more free-text fields. */
function extractKeyIndicators(...texts: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const text of texts) {
    if (!text) continue;
    for (const { name, regex } of INDICATOR_PATTERNS) {
      if (regex.test(text) && !seen.has(name)) {
        seen.add(name);
        out.push(name);
      }
    }
  }
  return out;
}

/** Split a free-text block into discrete conditions (by sentence or comma). */
function splitConditions(text: string): string[] {
  if (!text) return [];
  return text
    .split(/(?<=[.!?])\s+|,|\n/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/**
 * Derive `complexity` from the number of risk flags. The QmIdea enum is
 * `"low" | "medium" | "high"` — note the task spec's `"moderate"` wording
 * maps to `"medium"` (the actual enum value).
 */
function deriveComplexity(risksCount: number): string {
  if (risksCount <= 1) return "low";
  if (risksCount <= 3) return "medium";
  return "high";
}

/** Clamp a number into the 0-1 range (QmIdea.confidence is a 0-1 Float). */
function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  if (n < 0) return 0;
  if (n > 1) return 1;
  return n;
}

/**
 * Normalize SetupCard.confidence (0-100 per the synthesis prompt) into the
 * QmIdea 0-1 Float range. If the value already looks like it's in 0-1 range
 * (≤ 1), it's passed through unchanged.
 */
function normalizeConfidence(raw: number, warnings: string[]): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) {
    warnings.push(
      `Setup confidence '${raw}' is not a finite number — defaulted to 0.`
    );
    return 0;
  }
  if (n > 1) {
    const scaled = clamp01(n / 100);
    return scaled;
  }
  return clamp01(n);
}

// ─── Main converter ────────────────────────────────────────────────────────

/**
 * Convert one SetupCard (from a briefing's `setups[]` array) into the Prisma
 * `QmIdea` create fields, ready for `db.qmIdea.create({ data: { id, ...fields } })`.
 *
 * `briefing` provides the surrounding context (id, lens, regime label, the
 * original question) used to populate `tags`, `notes`, and `sourceTitle`.
 *
 * Returns:
 *   - `fields`: Partial<Prisma.QmIdeaUncheckedCreateInput> — every field
 *     except `id` and `createdAt` (the route handler chooses those).
 *   - `warnings`: human-readable notes about any normalization decision
 *     (time-horizon remap, confidence rescale, unknown-pair default, etc.).
 */
export function setupCardToIdeaFields(
  setup: SetupCard,
  briefing: BriefingRow
): {
  fields: Partial<Prisma.QmIdeaUncheckedCreateInput>;
  warnings: string[];
} {
  const warnings: string[] = [];

  const pair = setup.pair ?? "";
  const direction = setup.direction ?? "";
  const timeHorizonRaw = setup.timeHorizon ?? "";
  const regimeLabel = briefing.regime?.primary ?? "unknown";

  const confidence = normalizeConfidence(setup.confidence, warnings);
  const timeHorizon = mapTimeHorizon(timeHorizonRaw, warnings);
  const assetClasses = deriveAssetClasses(pair);
  const keyIndicators = extractKeyIndicators(
    setup.thesis ?? "",
    setup.entryRationale ?? "",
    setup.keyLevels ?? ""
  );

  // entryConditions: split entryRationale by sentence/comma, then append the
  // raw levels string (entry/stop/target) as a separate condition so the
  // backtest translator can find numeric levels.
  const entryConditions: string[] = [];
  for (const c of splitConditions(setup.entryRationale ?? "")) {
    entryConditions.push(c);
  }
  const levelsText = (setup.keyLevels ?? "").trim();
  if (levelsText.length > 0) {
    entryConditions.push(`Levels: ${levelsText}`);
  }

  // exitConditions: try to extract a take-profit number from the levels text
  // (e.g. "entry 0.6650 / stop 0.6600 / target 0.6750" → "Take profit at 0.6750").
  // If no TP is parseable, fall back to a generic next-major-level exit.
  const exitConditions: string[] = [];
  const tpMatch = levelsText.match(
    /(?:take\s*profit|target|TP)[^\d]*([\d.,]+)/i
  );
  if (tpMatch) {
    exitConditions.push(`Take profit at ${tpMatch[1]}`);
  }
  if (exitConditions.length === 0) {
    exitConditions.push("Take profit at next major level");
  }

  // riskConsiderations: pass through riskFlags verbatim (it's already an array).
  const riskConsiderations: string[] = Array.isArray(setup.riskFlags)
    ? setup.riskFlags
        .map((r) => (typeof r === "string" ? r.trim() : ""))
        .filter((r) => r.length > 0)
    : [];

  const complexity = deriveComplexity(riskConsiderations.length);

  // tags: macro-setup + direction + lens + regime:<label>
  const tags: string[] = [
    "macro-setup",
    (direction || "").toLowerCase(),
    briefing.lens ?? "",
    `regime:${regimeLabel}`,
  ].filter((t) => t.length > 0);

  const notes =
    `Generated from AI Briefing ${briefing.id ?? "(no id)"} ` +
    `(lens: ${briefing.lens ?? "?"}, regime: ${regimeLabel}) ` +
    `at ${new Date().toISOString()}. ` +
    `Setup pair: ${pair}, direction: ${direction}, ` +
    `timeHorizon: ${timeHorizonRaw}, confidence: ${setup.confidence}.`;

  // sourceTitle: prefix + first 80 chars of the briefing question
  const questionExcerpt = (briefing.question ?? "").slice(0, 80);
  const sourceTitle = `AI Briefing: ${questionExcerpt}`;

  // sourceUrl: the Prisma column is non-nullable String, so null → "".
  // (Record this as a warning so callers know.)
  warnings.push(
    "sourceUrl set to empty string (QmAiBriefing has no canonical URL; Prisma QmIdea.sourceUrl is non-nullable)."
  );

  const fields: Partial<Prisma.QmIdeaUncheckedCreateInput> = {
    title: `${pair} ${direction} (${timeHorizonRaw || timeHorizon})`.trim(),
    description: setup.thesis ?? "",
    ideaType: "strategy_hypothesis",
    confidence,
    complexity,
    timeHorizon,
    assetClasses: JSON.stringify(assetClasses),
    keyIndicators: JSON.stringify(keyIndicators),
    entryConditions: JSON.stringify(entryConditions),
    exitConditions: JSON.stringify(exitConditions),
    riskConsiderations: JSON.stringify(riskConsiderations),
    tags: JSON.stringify(tags),
    notes,
    backtestStatus: "not_tested",
    sourceUrl: "",
    sourceTitle,
  };

  return { fields, warnings };
}
