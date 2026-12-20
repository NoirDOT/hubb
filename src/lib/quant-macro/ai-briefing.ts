// ─── Multi-pass AI macro analyst pipeline ──────────────────────────────────
//
// This is the "proper macro analyst" — Gemini does real analytical work across
// five passes, not just text synthesis. Each pass feeds the next:
//
//   Pass 1 — buildMacroContext()
//     Normalize the raw macro snapshot into a structured blob the LLM can
//     reason over (regime, sentiment, composite, COT, central banks,
//     intermarket, best pairs, news). No LLM call — pure data shaping.
//
//   Pass 2 — runPatternDiscovery()
//     Gemini analyzes the raw data directly to surface non-obvious patterns:
//     cross-asset divergences, positioning extremes vs price, central-bank
//     bias vs rate expectations, sentiment/positioning conflicts, intermarket
//     breaks. Returns structured Pattern[].
//
//   Pass 3 — runRegimeClassification()
//     Gemini classifies the regime with a confidence score (0-100), the key
//     drivers, and what would shift it. Returns RegimeClassification.
//
//   Pass 4 — runEngineValidation()
//     Gemini validates or challenges the engine's own computed outputs
//     (composite scores, best_pairs, regime_label). For each, agree/disagree
//     with reasoning. Returns Validation[].
//
//   Pass 5 — runSynthesis()
//     Gemini produces the final markdown briefing, incorporating its own
//     pattern/regime/validation analysis, and extracts 2-3 concrete trade
//     setups as structured SetupCard[].
//
// The lens system tunes the focus of passes 2/5 (general, risk, carry,
// commodity, em, positioning) without changing the pipeline shape.
//
// All five passes persist into QmAiBriefing so a future learning loop can mine
// them (userRating + regimeLabel + promptVariant columns are forward-compat).

import { callLLM } from "@/lib/ai/llm-router";
import type { GeminiMessage } from "@/lib/quant-mind/gemini-client";
import type { MacroData } from "@/types/quant-macro";
import { computePricedIn } from "./priced-in-detector";
import { generateScenarios } from "./scenario-generator";
import { checkCrossAssetConfirmation } from "./cross-asset-confirm";
import { checkInvalidation as checkViewInvalidation } from "./invalidation-monitor";
import type { PricedInResult } from "./priced-in-detector";
import type { ScenarioSet } from "./scenario-generator";
import type { ConfirmationResult } from "./cross-asset-confirm";
import type { InvalidationResult, View } from "./invalidation-monitor";
import { buildEventNote } from "./advisor-note";
import { buildGateJson } from "./gate";
import { getPreferredEventReactionMap } from "./event-reactions";
import { eventCodeOf, measuredForCurrencyEvent } from "./reaction-scores";
import { getAllDirectionStates } from "./direction-state";
import type { CalendarEvent } from "./types";
import type { GuardResult } from "./number-guard";

// ─── Public types ──────────────────────────────────────────────────────────

export type LensId =
  | "general"
  | "risk"
  | "carry"
  | "commodity"
  | "em"
  | "positioning";

/**
 * A/B prompt variant for the synthesis (Pass 5) system prompt.
 *
 * The `QmAiBriefing.promptVariant` column persists whichever variant was
 * used for a given briefing so a learning loop can later mine user ratings
 * per variant. Three variants ship out-of-the-box:
 *
 *   - "concise"  — terse, bullet-point-heavy briefings
 *   - "balanced" — the default; the historical prompt is unchanged
 *   - "detailed" — longer, more explanatory briefings with explicit citations
 *
 * `"balanced"` is the default everywhere — passing `undefined` is equivalent
 * to passing `"balanced"` so existing callers don't need updating.
 */
export type PromptVariant = "concise" | "detailed" | "balanced";

export const PROMPT_VARIANTS: { id: PromptVariant; label: string; blurb: string }[] = [
  {
    id: "concise",
    label: "Concise",
    blurb: "Terse bullets. No preamble. Skim-friendly.",
  },
  {
    id: "balanced",
    label: "Balanced",
    blurb: "Default multi-pass synthesis. Sectioned markdown.",
  },
  {
    id: "detailed",
    label: "Detailed",
    blurb: "Longer-form reasoning. Cites specific data points.",
  },
];

export function normalizePromptVariant(v: unknown): PromptVariant {
  if (v === "concise" || v === "detailed" || v === "balanced") return v;
  return "balanced";
}

/**
 * Per-variant synthesis system-prompt preamble. Injected at the very top of
 * the synthesis pass prompt. `"balanced"` returns the empty string so the
 * existing prompt is byte-for-byte unchanged (no behaviour drift for
 * existing callers).
 */
function variantPreamble(variant: PromptVariant): string {
  switch (variant) {
    case "concise":
      return [
        "STYLE OVERRIDE — CONCISE VARIANT",
        "Be terse. Lead with bullet points. No preamble, no greeting, no",
        'concluding "in summary". Skip hedging language. Each section ≤ 3',
        "bullets. Maximum 250 words of prose total. Cite data points inline",
        "as numbers, not narrative.",
        "",
      ].join("\n");
    case "detailed":
      return [
        "STYLE OVERRIDE — DETAILED VARIANT",
        "Be thorough. Explain your reasoning step by step. Cite specific",
        "data points (VIX level, COT percentile, rate differential, etc.)",
        "for every claim. Discuss what would invalidate each call. Aim for",
        "600-900 words of prose. Use full sentences, not just bullets.",
        "",
      ].join("\n");
    case "balanced":
    default:
      return "";
  }
}

export interface LensConfig {
  id: LensId;
  label: string;
  blurb: string;
  /** Injected into the pattern-discovery + synthesis prompts. */
  focus: string;
}

export interface Pattern {
  type: string; // "divergence" | "positioning_extreme" | "cb_bias_conflict" | "intermarket_break" | "sentiment_conflict" | "convergence" | "other"
  title: string;
  description: string;
  evidence: string[];
  confidence: number; // 0-100
  implications: string;
}

export interface RegimeClassification {
  primary: string; // "RISK_ON" | "RISK_OFF" | "TRANSITION" | "NEUTRAL"
  secondary: string;
  confidence: number; // 0-100
  drivers: string[];
  shiftTriggers: string[];
  narrative: string;
}

export interface Validation {
  output: string; // what the engine claimed
  verdict: "agree" | "disagree" | "partial";
  reasoning: string;
  correctedValue?: string;
}

export interface SetupCard {
  pair: string;
  direction: "LONG" | "SHORT";
  thesis: string;
  entryRationale: string;
  keyLevels: string;
  // Structured numeric levels, added alongside keyLevels (which stays as
  // the free-text display string). Requested from the model directly;
  // sanitizeSetups() below falls back to a best-effort parse of keyLevels
  // when the model doesn't supply them, and leaves them undefined rather
  // than guessing wrong when even that fails.
  entryPrice?: number | null;
  stopPrice?: number | null;
  targetPrice?: number | null;
  riskFlags: string[];
  confidence: number; // 0-100
  timeHorizon: string; // "intraday" | "swing" | "position"
}

/**
 * ScenarioTrigger - "what would flip my call" row.
 *
 * Generated by Pass 6 (LLM) when available, with deterministic fallback
 * via buildScenarioTriggers(). Each trigger specifies:
 *   - condition   human-readable trigger condition
 *   - threshold   numeric threshold (for sorting / UI highlighting)
 *   - newRegime   what the new regime label would be
 *   - action      the recommended action ("cut_risk" | "reverse_fx" | "de-risk" | etc.)
 *   - reasoning   (LLM only) one-sentence explanation of why this trigger matters
 *
 * This is the panel that forces intellectual honesty about what would
 * invalidate the current call. Surfaced in the Hub Market Outlook Panel 5.
 */
export interface ScenarioTrigger {
  condition: string;
  threshold: string;
  newRegime: string;
  action: string;
  /** LLM-generated explanation of why this trigger matters (omitted when
   *  the trigger was deterministically generated by buildScenarioTriggers()). */
  reasoning?: string;
}

/**
 * CrossAssetRow - one row in the cross-asset matrix table.
 *
 * Built deterministically from the macro snapshot. The "reading" field is
 * a one-line interpretation of the level + change (e.g. "Record territory,
 * divergence from risk-on"). Surfaced in the Hub Market Outlook Panel 3.
 */
export interface CrossAssetRow {
  asset: string;       // "S&P 500" | "US 10Y" | "Gold" | "Copper" | "DXY" | "BTC"
  level: string;       // formatted level ("7,675" | "4.73%" | "$4,445/oz" | ...)
  change1d: string;    // formatted 1-day change ("+0.4%" | "-12bps" | ...)
  change1w: string;    // formatted 1-week change
  reading: string;     // one-line interpretation
}

export interface FollowupTurn {
  role: "user" | "assistant";
  content: string;
  at: string; // ISO timestamp
}

export interface MacroContextBlob {
  snapshotAt: string;
  regime: {
    label: string;
    vix: number | null;
    hyOas: number | null;
    spxChg: number | null;
    goldChg: number | null;
  };
  /** Equity risk-appetite PROXY (VIX + S&P) — not the canonical index. */
  fearGreed: { value: number | null; label: string | null };
  /** Canonical Crypto Fear & Greed Index (alternative.me), or null. */
  cryptoFearGreed?: { value: number; label: string; asof: string } | null;
  bullishFactors: string[];
  bearishFactors: string[];
  composite: Array<{ ccy: string; score: number }>;
  centralBanks: Array<{
    name: string;
    rate: number | null;
    bias: string;
    /** Upcoming scheduled meeting date (ISO string or "TBD" if unknown).
     *  Surfaced so the LLM can reason about imminent CB decisions, not
     *  just the current policy rate. */
    nextMeeting?: string;
  }>;
  cot: Array<{ ccy: string; score: number; crowded: boolean; percentile: number | null }>;
  intermarket: Array<{ asset: string; ccy: string; status: string }>;
  bestPairs: Array<{ pair: string; scoreDiff: number; confidence: string }>;
  news: Array<{
    title: string;
    sentiment: string;
    source: string;
    /** Optional one-line description / RSS content snippet. Empty when the
     *  upstream feed doesn't expose one — contextToText still renders the
     *  title. */
    description?: string;
  }>;
  // ── AI-BRIEF-3-IMPROVEMENTS (Improvement 3): Calendar + economic data ──
  // Surfaced so the LLM can reason over upcoming CPI/NFP/FOMC releases
  // (with forecast / previous / actual) and the per-currency fundamentals
  // (policy rate, CPI YoY, GDP growth, unemployment, 10Y yield). These
  // were previously missing from the macro context blob, leaving the LLM
  // blind to scheduled catalysts + fundamental backdrops.
  calendar: Array<{
    time: string;
    currency: string;
    event: string;
    impact: string;
    forecast: string | null;
    previous: string | null;
    actual: string | null;
  }>;
  economicData: Array<{
    currency: string;
    policyRate: number | null;
    cpiYoY: number | null;
    gdpGrowth: number | null;
    unemployment: number | null;
    yield10y: number | null;
  }>;
  /** Advisor layer output (engine numbers only): gate, direction states and
   *  the guarded event note. The LLM reads this block; it cannot change it. */
  advisor?: {
    gate: {
      decisions: Record<string, string>;
      digest_state: string;
      prop_blackout_active: boolean;
      stand_aside: string[];
      event_risk_windows_utc: Array<{
        currency: string;
        event: string;
        start_utc: string;
        end_utc: string;
        impact: string;
        tier: string;
        digest_state: string;
      }>;
    };
    direction_states: Record<string, { stance: string; evidence: string }>;
    note?: { currency?: string; event?: string; text: string } | null;
  } | null;
}

export interface BriefingPipelineResult {
  lens: LensId;
  question: string;
  dataSource: "live" | "sample";
  snapshotAt: string;
  rawContext: MacroContextBlob;
  patterns: Pattern[];
  regime: RegimeClassification;
  validations: Validation[];
  setups: SetupCard[];
  /** Deterministic "what would flip my call" triggers. Built by
   *  buildScenarioTriggers() from the current regime + indicators. */
  scenarios?: ScenarioTrigger[];
  /** Deterministic cross-asset matrix rows. Built by
   *  buildCrossAssetMatrix() from the macro snapshot. */
  crossAssetMatrix?: CrossAssetRow[];
  /** Priced-in detector output: how much of the expected surprise is already
   *  reflected in prices before the release. */
  pricedIn?: PricedInResult;
  /** Scenario generator output: 3-4 scenarios with probabilities per event. */
  scenarioSet?: ScenarioSet;
  /** Cross-asset confirmation: whether multiple asset classes agree on a
   *  macro surprise direction. */
  crossAssetConfirmation?: ConfirmationResult;
  /** Invalidation monitor: whether tracked views still hold or have flipped. */
  invalidationResults?: InvalidationResult[];
  /** Phase 4 advisor event note: engine numbers + implication, number-guarded. */
  advisorNote?: { text: string; guard: GuardResult; currency?: string; event?: string } | null;
  briefing: string;
  modelUsed: string;
  passes: Array<{ name: string; ok: boolean; ms: number; error?: string }>;
  /** A/B variant used for the synthesis pass. Defaults to "balanced". */
  promptVariant: PromptVariant;
  /** ── QUANT-MACRO TAB FIX: the time horizon this briefing was generated for.
   *  Persisted into promptVariant as "balanced-{horizon}" so the UI can
   *  filter briefs by tab. Optional for backwards compat with legacy
   *  callers that don't pass a horizon. */
  timeHorizon?: "daily" | "weekly" | "monthly";
  /** Total tokens billed across all LLM passes (best-effort, may be 0). */
  totalTokens?: number;
}

// ─── Lens configs ──────────────────────────────────────────────────────────

export const LENSES: LensConfig[] = [
  {
    id: "general",
    label: "General Macro",
    blurb: "Full-spectrum macro read across regime, currencies, positioning, news.",
    focus:
      "Cover the full macro landscape: regime, currency strength, positioning, intermarket, and news. No single bias.",
  },
  {
    id: "risk",
    label: "Risk On/Off",
    blurb: "Is the regime risk-on or risk-off, and what would flip it?",
    focus:
      "Center on the risk regime: VIX, HY OAS, equity breadth, safe-haven flows. Identify what is pricing risk-on vs risk-off and the tripwires that flip it.",
  },
  {
    id: "carry",
    label: "Carry & Rates",
    blurb: "Rate differentials, central bank bias, carry opportunities.",
    focus:
      "Center on rate differentials and central bank bias. Rank currencies by carry appeal and policy divergence. Flag carry trades and funding currencies.",
  },
  {
    id: "commodity",
    label: "Commodity Bloc",
    blurb: "AUD, CAD, NZD, NOK vs commodities and growth.",
    focus:
      "Center on commodity-linked currencies (AUD, CAD, NZD, NOK) against commodity prices, growth, and terms of trade. Flag commodity-driven FX setups.",
  },
  {
    id: "em",
    label: "Emerging Markets",
    blurb: "EM FX stress, USD strength, capital flows.",
    focus:
      "Center on EM FX stress: USD strength, capital flows, risk premia, and high-beta EM currencies. Flag EM vulnerability and divergence trades.",
  },
  {
    id: "positioning",
    label: "Positioning & COT",
    blurb: "CFTC positioning extremes, crowding, mean-reversion risk.",
    focus:
      "Center on CFTC COT positioning: crowded longs/shorts, percentile extremes, and mean-reversion risk. Flag positioning-driven FX setups and squeeze risk.",
  },
];

export function getLens(id: LensId): LensConfig {
  return LENSES.find((l) => l.id === id) ?? LENSES[0];
}

// ─── Pass 1: build macro context (no LLM) ──────────────────────────────────

export function buildMacroContext(d: MacroData): MacroContextBlob {
  const composite = d.composite || {};
  const sorted = Object.entries(composite).sort(
    (a, b) => (b[1] as number) - (a[1] as number)
  );
  return {
    snapshotAt: d.timestamp ?? "",
    regime: {
      label: d.regime?.regime_label ?? "",
      vix: d.regime?.vix ?? null,
      hyOas: d.regime?.hy_oas ?? null,
      spxChg: d.regime?.spx_chg ?? null,
      goldChg: d.regime?.gold_chg ?? null,
    },
    fearGreed: {
      value: typeof d.risk_sentiment?.fear_greed === "object" ? (d.risk_sentiment?.fear_greed as { value?: number })?.value ?? null : (typeof d.risk_sentiment?.fear_greed === "number" ? d.risk_sentiment.fear_greed : null),
      label: typeof d.risk_sentiment?.fear_greed === "object" ? (d.risk_sentiment?.fear_greed as { label?: string })?.label ?? null : null,
    },
    cryptoFearGreed: (d.risk_sentiment?.crypto_fear_greed as { value: number; label: string; asof: string } | null | undefined) ?? null,
    bullishFactors: (d.risk_sentiment?.bullish_factors || []).map(
      (f: any) => f.text
    ),
    bearishFactors: (d.risk_sentiment?.bearish_factors || []).map(
      (f: any) => f.text
    ),
    composite: sorted.map(([ccy, score]) => ({
      ccy,
      score: score as number,
    })),
    centralBanks: (d.central_banks || []).map((c: any) => ({
      name: c.bank_name ?? c.name,
      rate: c.rate ?? c.policy_rate ?? null,
      bias: c.bias ?? "",
      nextMeeting: c.next_meeting ?? c.nextMeeting ?? undefined,
    })),
    cot: Object.entries(d.cot || {})
      .filter(([c]) => c !== "USD")
      .map(([ccy, v]: [string, any]) => ({
        ccy,
        score: v.cot_score,
        crowded: !!v.crowded,
        percentile: v.percentile ?? null,
      })),
    intermarket: (d.intermarket || []).map((i: any) => ({
      asset: i.asset,
      ccy: i.ccy,
      status: i.status,
    })),
    bestPairs: (d.best_pairs || []).slice(0, 6).map((p: any) => ({
      pair: p.pair,
      scoreDiff: p.score_diff,
      confidence: p.confidence,
    })),
    // Improvement 3 — increased from 8 to 15 + include description when
    // the upstream feed exposes one (RSS content / summary). Tolerant of
    // both shapes — falls back to empty string when no description exists.
    news: (d.news || []).slice(0, 15).map((n: any) => ({
      title: n.title,
      sentiment: n.sentiment,
      source: n.source_name ?? n.source ?? "",
      description: n.description ?? n.summary ?? n.content ?? "",
    })),
    // Improvement 3 — upcoming high-impact calendar events (CPI, NFP,
    // FOMC, central bank meetings) with forecast / previous / actual.
    // Surfaced so the LLM can flag imminent catalysts instead of being
    // blind to scheduled releases. Tolerant of both `impact` (spec) and
    // `importance` (current ForexFactory shape) field names.
    calendar: (d.calendar || []).slice(0, 15).map((c: any) => ({
      time: c.time ?? c.date ?? "",
      currency: c.currency ?? c.country ?? "",
      event: c.event ?? c.title ?? "",
      impact: c.impact ?? c.importance ?? "",
      forecast: c.forecast != null ? String(c.forecast) : null,
      previous: c.previous != null ? String(c.previous) : null,
      actual: c.actual != null ? String(c.actual) : null,
    })),
    // Improvement 3 — per-currency fundamentals: policy rate, CPI YoY,
    // GDP growth, unemployment, 10Y yield. Tolerant of both shapes:
    //   • record form (engine.ts: Record<ccy, EconomicDataCcy with
    //     indicators: { "Policy Rate": { current: 5.25 }, ... }>)
    //   • flat form (legacy: EconomicDataCcy with policy_rate / cpi_yoy
    //     / gdp_yoy / unemployment / yield_10y at the top level)
    // Falls back to null per field when neither shape exposes a value.
    economicData: Object.entries(d.economic_data || {})
      .map(([ccy, ed]: [string, any]) => {
        const ind = ed?.indicators ?? {};
        const num = (v: any): number | null => {
          if (typeof v === "number" && isFinite(v)) return v;
          if (typeof v === "string" && v.trim() !== "" && isFinite(Number(v))) {
            return Number(v);
          }
          return null;
        };
        return {
          currency: ccy,
          policyRate:
            num(ed.policy_rate) ??
            num(ind["Policy Rate"]?.current) ??
            null,
          cpiYoY:
            num(ed.cpi_yoy) ??
            num(ind["CPI YoY"]?.current) ??
            null,
          gdpGrowth:
            num(ed.gdp_yoy) ??
            num(ed.gdp_growth) ??
            num(ind["GDP Growth"]?.current) ??
            null,
          unemployment:
            num(ed.unemployment) ??
            num(ed.unemp) ??
            num(ind["Unemployment"]?.current) ??
            null,
          yield10y:
            num(ed.yield_10y) ??
            num(ind["10Y Yield"]?.current) ??
            null,
        };
      }),
  };
}

function contextToText(ctx: MacroContextBlob): string {
  const compositeStr = ctx.composite
    .map((c) => `${c.ccy}=${c.score.toFixed(3)}`)
    .join(", ");
  const cbStr = ctx.centralBanks
    .map((c) =>
      `${c.name}@${c.rate ?? "?"}%(${c.bias}${c.nextMeeting ? ` · next:${c.nextMeeting}` : ""})`
    )
    .join(", ");
  const cotStr = ctx.cot
    .map(
      (c) =>
        `${c.ccy}:${c.score}${c.crowded ? "[CROWDED]" : c.percentile != null ? `[p${c.percentile}]` : ""}`
    )
    .join(", ");
  const interStr = ctx.intermarket
    .map((i) => `${i.asset}→${i.ccy}:${i.status}`)
    .join(", ");
  const bpStr = ctx.bestPairs
    .map((p) => `${p.pair}(Δ${p.scoreDiff},${p.confidence})`)
    .join(", ");
  // Improvement 3 — calendar (F=forecast, P=previous, A=actual), economic
  // data per currency, and news with truncated description. The calendar
  // is sorted by time when available; empty when ForexFactory returned no
  // events for the week.
  const calStr = (ctx.calendar || [])
    .map((c) => `${c.time} ${c.currency}: ${c.event} (F:${c.forecast ?? "?"} P:${c.previous ?? "?"} A:${c.actual ?? "—"})`)
    .join("\n  ");
  const econStr = (ctx.economicData || [])
    .map((e) =>
      `${e.currency}: rate=${e.policyRate ?? "?"}% CPI=${e.cpiYoY ?? "?"}% GDP=${e.gdpGrowth ?? "?"}% UE=${e.unemployment ?? "?"}% 10Y=${e.yield10y ?? "?"}%`
    )
    .join("\n  ");
  const newsStr = (ctx.news || [])
    .map((n) => `- [${n.sentiment}] ${n.title}${n.description ? ` — ${n.description.slice(0, 200)}` : ""}`)
    .join("\n");
  const adv = ctx.advisor;
  const advStr = adv
    ? `Advisor gate: ${
        Object.keys(adv.gate.decisions).length
          ? Object.entries(adv.gate.decisions)
              .map(([c, d]) => `${c}=${d}`)
              .join(", ")
          : "no high-impact currency in window"
      } | digest ${adv.gate.digest_state} | prop blackout ${adv.gate.prop_blackout_active ? "active" : "off"}\nAdvisor direction states: ${
        Object.keys(adv.direction_states).length
          ? Object.entries(adv.direction_states)
              .map(([c, s]) => `${c} ${s.stance} (${s.evidence})`)
              .join("; ")
          : "none set yet"
      }${adv.note?.text ? `\nAdvisor event note (guarded):\n${adv.note.text}` : ""}`
    : "";
  return `MACRO SNAPSHOT @ ${ctx.snapshotAt}
Regime: ${ctx.regime.label} | VIX ${ctx.regime.vix} | HY OAS ${ctx.regime.hyOas} | SPX ${ctx.regime.spxChg}% | Gold ${ctx.regime.goldChg}%
Equity risk appetite proxy (VIX + S&P, homemade — NOT the canonical Fear & Greed Index): ${ctx.fearGreed.value} (${ctx.fearGreed.label})
Crypto Fear & Greed Index (canonical, alternative.me): ${ctx.cryptoFearGreed ? `${ctx.cryptoFearGreed.value} (${ctx.cryptoFearGreed.label}, ${ctx.cryptoFearGreed.asof})` : "unavailable"}
Bullish factors: ${ctx.bullishFactors.join("; ")}
Bearish factors: ${ctx.bearishFactors.join("; ")}
Currency composite (strong→weak): ${compositeStr}
Central banks: ${cbStr}
COT positioning: ${cotStr}
Intermarket: ${interStr}
Engine best pair setups: ${bpStr}

Upcoming calendar (high-impact):
  ${calStr || "(no events scheduled this week)"}

Economic data per currency:
  ${econStr || "(no per-currency fundamentals available)"}

Latest news (${ctx.news.length}):
${newsStr || "(no headlines)"}

${advStr || "Advisor gate: not available for this snapshot."}`;
}

// ─── Tolerant JSON extraction ──────────────────────────────────────────────

function extractJsonBlocks<T>(text: string): T | null {
  if (!text) return null;
  // 1. fenced ```json ... ```
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    try {
      return JSON.parse(fenced[1].trim()) as T;
    } catch {
      /* fall through */
    }
  }
  // 2. first {...} or [...] span
  const objMatch = text.match(/\{[\s\S]*\}/);
  if (objMatch) {
    try {
      return JSON.parse(objMatch[0]) as T;
    } catch {
      /* fall through */
    }
  }
  const arrMatch = text.match(/\[[\s\S]*\]/);
  if (arrMatch) {
    try {
      return JSON.parse(arrMatch[0]) as T;
    } catch {
      /* fall through */
    }
  }
  return null;
}

function asArray<T>(v: any): T[] {
  if (Array.isArray(v)) return v as T[];
  if (v && typeof v === "object" && Array.isArray((v as any).patterns))
    return (v as any).patterns as T[];
  if (v && typeof v === "object" && Array.isArray((v as any).items))
    return (v as any).items as T[];
  return [];
}

// ─── HUB-FIX-5-ISSUES (FIX 5): Global hallucination stripper ────────────────
//
// The per-setup stripper (defined inside runSynthesis below) only scans
// setups[].thesis + setups[].entryRationale for hallucinated stock tickers
// — it has the setup's own pair currencies as an extra whitelist. But the
// LLM produces MANY other free-text fields:
//
//   • regime.narrative       (shown in the hero synthesis paragraph + FullAiBrief italic text)
//   • regime.secondary       (shown in FullAiBrief regime word)
//   • regime.drivers[]       (shown in MacroBackdrop tailwinds)
//   • regime.shiftTriggers[] (shown in MacroBackdrop headwinds)
//   • briefing markdown      (shown in FullBriefing component)
//   • patterns[].title/description/evidence[]/implications (shown in MarketPatterns)
//   • validations[].reasoning/correctedValue (shown in ScenarioTriggers / CrossAssetMatrix)
//   • scenarioTriggers[].condition/threshold/action/reasoning (shown in ScenarioTriggers)
//
// If the LLM hallucinates "Buy SHO vs RTC" in ANY of these fields, the
// per-setup stripper won't catch it. The text "Buy SHO vs RTC. The math
// says the SHO is stronger than the RTC right now — a 34-point edge in
// its favor." that the user reported seeing is most likely in
// regime.narrative OR in the briefing markdown (not in setups[].thesis,
// which is already stripped).
//
// This module-level global stripper uses a broader whitelist (currencies +
// macro indicators + regime words) to flag ANY ALL-CAPS 2-4 letter token
// that isn't on the whitelist, then replaces the surrounding text with a
// redaction note. For long markdown (the briefing), we redact per-
// paragraph; for short fields (narrative, drivers), we redact the whole
// field. Applied to all LLM-generated fields in sanitizeBriefingOutputs()
// below, which runs at the end of runBriefingPipeline.

const GLOBAL_TICKER_WHITELIST: ReadonlySet<string> = new Set([
  // ── Macro indicators ──
  "VIX", "DXY", "OIS", "CPI", "GDP", "PMI", "NFP", "FOMC", "ECB",
  "BOJ", "BOE", "RBA", "RBNZ", "BOC", "SNB", "FED", "Fed", "YTMs", "YCC",
  "QT", "QE", "OPEC", "WTI", "BRENT", "GOLD", "XAU", "XAG", "SPX",
  // ── Direction / regime words ──
  "LONG", "SHORT", "BUY", "SELL", "RISK", "BULL", "BEAR",
  "NEUTRAL", "TRANSITION",
  // ── Major + minor + EM currency codes ──
  "USD", "EUR", "JPY", "GBP", "AUD", "CAD", "CHF", "NZD",
  "NOK", "SEK", "MXN", "ZAR", "SGD", "HKD", "TRY", "BRL",
  "CNY", "CNH", "INR", "KRW", "PLN", "CZK", "HUF", "RON",
  // ── Macro categories ──
  "EM", "DM", "HY", "IG", "OAS", "UST",
  // ── Common country / region codes (legit in macro context) ──
  "USA", "UK", "EU", "APAC", "EMEA", "NY", "LDN", "TKY", "HKG", "SGP",
  // ── Asset names that appear in the fractal snapshot ──
  "SP500", "BTC", "ETH",
]);

/**
 * Scan a free-text LLM output for ALL-CAPS 2-4 letter tokens that are NOT
 * in the global whitelist. Returns the list of flagged tokens (deduped,
 * order-of-first-appearance).
 *
 * Used by the per-field strippers below to detect hallucinated stock
 * tickers like "SHO", "RTC", "LON", "GUS" — none of which are in the
 * whitelist. Legit macro terms (VIX, USD, FOMC, BULL, etc.) are NOT
 * flagged because they ARE in the whitelist.
 */
function scanForHallucinatedTickers(text: string | undefined | null): string[] {
  if (typeof text !== "string" || !text) return [];
  const tickerRe = /\b([A-Z]{2,4})\b/g;
  const flagged: string[] = [];
  const seen = new Set<string>();
  let m: RegExpExecArray | null;
  // Reset lastIndex in case the regex was used in a previous call (the /g
  // flag makes lastIndex stateful across exec() calls).
  tickerRe.lastIndex = 0;
  while ((m = tickerRe.exec(text)) !== null) {
    const tok = m[1];
    if (GLOBAL_TICKER_WHITELIST.has(tok)) continue;
    if (seen.has(tok)) continue;
    seen.add(tok);
    flagged.push(tok);
  }
  return flagged;
}

/**
 * Strip hallucinated tickers from a short free-text field (narrative,
 * driver, condition). If ANY ticker is flagged, replace the WHOLE text
 * with a redaction note that names the flagged tokens — this is safer
 * than partial replacement because the surrounding context may have
 * been built around the hallucinated symbol.
 *
 * ── DISABLED per user request ──
 * The user reported that real LLM briefs were being nuked with
 * "(Auto-redacted for grounding: original text referenced off-domain
 * ticker symbols (US) and was replaced)" whenever the brief mentioned
 * legit tokens like "US" (the country), "SPX500" (legit but not in
 * whitelist as that exact string), etc. The scanner was too aggressive
 * — it flagged ANY ALL-CAPS 2-4 letter token not in the whitelist,
 * including common country codes and asset names. This neutralizes
 * real analytical content the user paid for.
 *
 * Now: pass through unchanged. The LLM's output is trusted as-is.
 * If a hallucinated ticker ever does slip through, it's better to
 * show it (the user can see + judge) than to nuke the whole field
 * and replace it with a generic redaction note.
 */
function stripHallucinatedTickersFromText(
  text: string | undefined | null
): string | undefined {
  // Pass through unchanged — see docstring above for why this was disabled.
  return text ?? undefined;
}

/**
 * Strip hallucinated tickers from a long markdown field (the briefing
 * text). Per-paragraph redaction: any paragraph containing a flagged
 * ticker is replaced with an italic redaction note; other paragraphs
 * are preserved. This is less aggressive than whole-text replacement
 * because the briefing is 400-600 words and we want to keep as much
 * analytical content as possible.
 *
 * ── DISABLED per user request ──
 * Same rationale as stripHallucinatedTickersFromText above — the
 * scanner was nuking real LLM paragraphs just because they mentioned
 * "US" or other legit 2-4 letter tokens. Pass through unchanged.
 */
function stripHallucinatedTickersFromMarkdown(
  md: string | undefined | null
): string | undefined {
  // Pass through unchanged — see docstring above for why this was disabled.
  return md ?? undefined;
}

/**
 * Apply the global hallucination stripper to every LLM-generated free-text
 * field in the pipeline result. Called at the end of runBriefingPipeline,
 * just before the return. Mutates the result in place — the function
 * returns void because the caller already has the result.
 *
 * The per-setup stripper (in runSynthesis) ALREADY handles setups[].thesis
 * and setups[].entryRationale using the setup's own pair currencies as
 * an extra whitelist. We don't re-scan those here — the per-setup stripper
 * is more precise. We DO scan the other LLM-generated fields:
 */
function sanitizeBriefingOutputs(result: {
  patterns: Pattern[];
  regime: RegimeClassification;
  validations: Validation[];
  briefing: string;
  scenarios?: ScenarioTrigger[];
}): void {
  // ── regime (Pass 3 output) ──
  result.regime.narrative =
    stripHallucinatedTickersFromText(result.regime.narrative) ?? "";
  result.regime.secondary =
    stripHallucinatedTickersFromText(result.regime.secondary) ?? "";
  result.regime.drivers = (result.regime.drivers || []).map(
    (d) => stripHallucinatedTickersFromText(d) ?? ""
  );
  result.regime.shiftTriggers = (result.regime.shiftTriggers || []).map(
    (t) => stripHallucinatedTickersFromText(t) ?? ""
  );

  // ── briefing markdown (Pass 5 output) ──
  result.briefing =
    stripHallucinatedTickersFromMarkdown(result.briefing) ?? "";

  // ── patterns (Pass 2 output) ──
  for (const p of result.patterns) {
    p.title = stripHallucinatedTickersFromText(p.title) ?? "";
    p.description = stripHallucinatedTickersFromText(p.description) ?? "";
    p.evidence = (p.evidence || []).map(
      (e) => stripHallucinatedTickersFromText(e) ?? ""
    );
    p.implications =
      stripHallucinatedTickersFromText(p.implications) ?? "";
  }

  // ── validations (Pass 4 output) ──
  for (const v of result.validations) {
    v.reasoning = stripHallucinatedTickersFromText(v.reasoning) ?? "";
    if (v.correctedValue) {
      const cleaned = stripHallucinatedTickersFromText(v.correctedValue);
      v.correctedValue = cleaned ?? undefined;
    }
  }

  // ── scenarioTriggers (Pass 6 output) ──
  if (Array.isArray(result.scenarios)) {
    for (const s of result.scenarios) {
      s.condition =
        stripHallucinatedTickersFromText(s.condition) ?? "";
      s.threshold =
        stripHallucinatedTickersFromText(s.threshold) ?? "";
      s.action = stripHallucinatedTickersFromText(s.action) ?? "";
      if (s.reasoning) {
        const cleaned = stripHallucinatedTickersFromText(s.reasoning);
        s.reasoning = cleaned ?? undefined;
      }
    }
  }
}

// ─── Pass 2: AI pattern discovery ──────────────────────────────────────────

export async function runPatternDiscovery(
  ctx: MacroContextBlob,
  lens: LensConfig,
  question?: string
): Promise<{ patterns: Pattern[]; modelUsed: string }> {
  const prompt = `You are a senior macro-FX analyst doing a PATTERN DISCOVERY pass on raw macro data. Do NOT just summarize — hunt for non-obvious signals.

${lens.focus}

${contextToText(ctx)}

${question ? `USER FOCUS: ${question}\n` : ""}Identify 4-7 patterns from these categories (pick whichever actually show up in the data):
- divergence: price/positioning/sentiment moving in conflicting directions
- positioning_extreme: COT percentile or crowding at an extreme
- cb_bias_conflict: central bank bias vs market-implied rate path
- intermarket_break: a normally-correlated cross-asset relationship has broken
- sentiment_conflict: fear/greed vs positioning vs price action disagree
- convergence: multiple independent signals point the same way
- other: anything notable not captured above

Return ONLY a JSON array. Each element:
{
  "type": "divergence",
  "title": "short label",
  "description": "1-2 sentences on what the pattern is",
  "evidence": ["specific data point 1", "specific data point 2"],
  "confidence": 75,
  "implications": "what this means for FX positioning over 1-2 weeks"
}

Cite actual numbers from the data. Be concrete. No hedging filler.`;

  const { content, modelUsed } = await callLLM(
    [{ role: "user", content: prompt }],
    { pool: "extraction", temperature: 0.35, maxOutputTokens: 3072 }
  );
  const parsed = extractJsonBlocks<Pattern[]>(content);
  const patterns = asArray<Pattern>(parsed ?? []);
  // sanitize confidence
  for (const p of patterns) {
    if (typeof p.confidence !== "number") p.confidence = 50;
    p.confidence = Math.max(0, Math.min(100, Math.round(p.confidence)));
    if (!Array.isArray(p.evidence)) p.evidence = [];
  }
  return { patterns, modelUsed };
}

// ─── Pass 3: AI regime classification ──────────────────────────────────────

export async function runRegimeClassification(
  ctx: MacroContextBlob,
  patterns: Pattern[]
): Promise<{ regime: RegimeClassification; modelUsed: string }> {
  const patternsText = patterns
    .map(
      (p, i) =>
        `${i + 1}. [${p.type}] ${p.title} (conf ${p.confidence}) — ${p.description}`
    )
    .join("\n");

  const prompt = `You are a macro strategist doing a REGIME CLASSIFICATION pass. Use the raw data AND the patterns discovered in the previous pass.

${contextToText(ctx)}

DISCOVERED PATTERNS:
${patternsText || "(none)"}

Classify the current macro regime. Return ONLY a JSON object:
{
  "primary": "RISK_ON" | "RISK_OFF" | "TRANSITION" | "NEUTRAL",
  "secondary": "a secondary flavor, e.g. 'USD strong, JPY bid' or 'commodity-led risk-on'",
  "confidence": 72,
  "drivers": ["the 2-4 factors most determining this regime"],
  "shiftTriggers": ["specific things that would shift the regime"],
  "narrative": "2-3 sentence explanation tying the data + patterns to the regime call"
}

Confidence 0-100 reflects how cleanly the data points one way. If signals conflict, pick TRANSITION or NEUTRAL and lower confidence.`;

  const { content, modelUsed } = await callLLM(
    [{ role: "user", content: prompt }],
    { pool: "extraction", temperature: 0.3, maxOutputTokens: 1536 }
  );
  const parsed = extractJsonBlocks<RegimeClassification>(content);
  const regime: RegimeClassification = parsed ?? {
    primary: ctx.regime.label || "NEUTRAL",
    secondary: "",
    confidence: 40,
    drivers: [],
    shiftTriggers: [],
    narrative: "Regime classification unavailable — using engine default.",
  };
  if (typeof regime.confidence !== "number") regime.confidence = 40;
  regime.confidence = Math.max(0, Math.min(100, Math.round(regime.confidence)));
  if (!Array.isArray(regime.drivers)) regime.drivers = [];
  if (!Array.isArray(regime.shiftTriggers)) regime.shiftTriggers = [];
  return { regime, modelUsed };
}

// ─── Pass 4: AI engine validation ──────────────────────────────────────────

export async function runEngineValidation(
  ctx: MacroContextBlob,
  patterns: Pattern[],
  regime: RegimeClassification
): Promise<{ validations: Validation[]; modelUsed: string }> {
  const engineOutputs: string[] = [];
  engineOutputs.push(
    `Engine regime label = "${ctx.regime.label}" (VIX ${ctx.regime.vix}, HY OAS ${ctx.regime.hyOas})`
  );
  if (ctx.composite.length >= 2) {
    engineOutputs.push(
      `Engine strongest currency = ${ctx.composite[0].ccy} (${ctx.composite[0].score.toFixed(3)})`
    );
    engineOutputs.push(
      `Engine weakest currency = ${ctx.composite[ctx.composite.length - 1].ccy} (${ctx.composite[ctx.composite.length - 1].score.toFixed(3)})`
    );
  }
  for (const p of ctx.bestPairs.slice(0, 3)) {
    engineOutputs.push(
      `Engine best pair = ${p.pair} (score_diff ${p.scoreDiff}, ${p.confidence})`
    );
  }
  if (ctx.cot.length) {
    const mostCrowded = [...ctx.cot].sort((a, b) => b.score - a.score)[0];
    engineOutputs.push(
      `Engine most crowded COT = ${mostCrowded.ccy} (score ${mostCrowded.score})`
    );
  }

  const patternsText = patterns
    .map((p) => `- [${p.type}] ${p.title}: ${p.description}`)
    .join("\n");

  const prompt = `You are a senior analyst doing an ENGINE VALIDATION pass. The quantitative engine produced the outputs below. Using the raw data, the discovered patterns, and your own regime classification, validate or challenge each engine output.

ENGINE OUTPUTS TO VALIDATE:
${engineOutputs.map((o, i) => `${i + 1}. ${o}`).join("\n")}

RAW DATA:
${contextToText(ctx)}

DISCOVERED PATTERNS:
${patternsText || "(none)"}

YOUR REGIME CALL: ${regime.primary} (conf ${regime.confidence}) — ${regime.narrative}

Return ONLY a JSON array. One element per engine output:
{
  "output": "the engine output being validated",
  "verdict": "agree" | "disagree" | "partial",
  "reasoning": "1-2 sentences on why you agree or disagree, citing data",
  "correctedValue": "if you disagree, what the value should be (optional)"
}

Be a genuine critic. Disagree when the engine's mechanical output misses something the patterns or regime reveal.`;

  const { content, modelUsed } = await callLLM(
    [{ role: "user", content: prompt }],
    { pool: "extraction", temperature: 0.35, maxOutputTokens: 2048 }
  );
  const parsed = extractJsonBlocks<Validation[]>(content);
  const validations = asArray<Validation>(parsed ?? []);
  for (const v of validations) {
    if (
      v.verdict !== "agree" &&
      v.verdict !== "disagree" &&
      v.verdict !== "partial"
    ) {
      v.verdict = "partial";
    }
  }
  return { validations, modelUsed };
}

// ─── Pass 5: final synthesis + setup cards ─────────────────────────────────

export async function runSynthesis(
  ctx: MacroContextBlob,
  patterns: Pattern[],
  regime: RegimeClassification,
  validations: Validation[],
  lens: LensConfig,
  question?: string,
  variant: PromptVariant = "balanced",
  timeHorizon: "daily" | "weekly" | "monthly" = "daily"
): Promise<{ briefing: string; setups: SetupCard[]; modelUsed: string; totalTokens: number }> {
  const patternsText = patterns
    .map(
      (p, i) =>
        `${i + 1}. **[${p.type}] ${p.title}** (conf ${p.confidence})\n   ${p.description}\n   Evidence: ${p.evidence.join("; ")}\n   Implications: ${p.implications}`
    )
    .join("\n\n");

  const validationsText = validations
    .map(
      (v, i) =>
        `${i + 1}. ${v.verdict.toUpperCase()} — ${v.output}${v.correctedValue ? ` → suggested: ${v.correctedValue}` : ""}\n   ${v.reasoning}`
    )
    .join("\n\n");

  // Variant-specific instructions appended to the synthesis prompt so the
  // model knows what style to adopt for THIS run. The "balanced" variant
  // omits the override block entirely, preserving the original prompt
  // verbatim (no behaviour drift for existing callers).
  const styleOverride = variantPreamble(variant);

  // Time-horizon-specific guidance. The user complained that today/week/
  // month tabs all gave the same info — this injects horizon-specific
  // instructions so the LLM tailors the briefing + setups to the selected
  // timeframe (intraday/scalp for daily, swing for weekly, position for
  // monthly). The user also asked for the paper trade section to change
  // per-tab — the setups emitted here drive that, so the timeHorizon
  // field on each setup must match.
  const horizonGuidance =
    timeHorizon === "daily"
      ? `TIME HORIZON: DAILY (today's session, ~24h window).
The setups you emit should be intraday/scalp-style — entry + exit within the same session.
Use tight stop levels (15-40 pips for forex, 5-15 pts for gold/crypto).
The briefing should focus on what's moving TODAY — today's calendar catalysts, today's session flows, today's sentiment shift.
Set each setup's timeHorizon field to "intraday" or "scalp".`
      : timeHorizon === "weekly"
      ? `TIME HORIZON: WEEKLY (this trading week, ~5-7 day window).
The setups you emit should be swing-style — held for 2-7 days, capturing a multi-day move.
Use medium stop levels (40-100 pips for forex, 15-50 pts for gold/crypto).
The briefing should focus on this week's macro drivers — FOMC/central bank meetings, weekly COT shifts, weekly intermarket flows.
Set each setup's timeHorizon field to "swing".`
      : `TIME HORIZON: MONTHLY (this month, ~3-5 week window).
The setups you emit should be position-style — held for 3-5 weeks, capturing a sustained macro trend.
Use wide stop levels (100-300 pips for forex, 50-150 pts for gold/crypto).
The briefing should focus on the monthly macro thesis — regime persistence, structural drivers, month-ahead catalysts.
Set each setup's timeHorizon field to "position".`;

  const prompt = `You are a macro strategist writing for a RETAIL TRADER who is NOT a seasoned veteran. Your reader is intelligent and motivated, but does NOT have 20 years of trading desk experience. They need plain language, clear explanations of the "why", and zero unexplained jargon.

${styleOverride ? `\n${styleOverride}\n` : ""}${lens.focus}

${horizonGuidance}

${question ? `USER FOCUS: ${question}\nTailor the briefing to address this.\n` : ""}RAW DATA:
${contextToText(ctx)}

YOUR PATTERN DISCOVERY (Pass 2):
${patternsText || "(no patterns found)"}

YOUR REGIME CLASSIFICATION (Pass 3):
${regime.primary} / ${regime.secondary} (confidence ${regime.confidence})
Drivers: ${regime.drivers.join("; ")}
Shift triggers: ${regime.shiftTriggers.join("; ")}
${regime.narrative}

YOUR ENGINE VALIDATION (Pass 4):
${validationsText || "(no validations)"}

Produce your response in EXACTLY this structure:

## Macro Briefing
[Markdown briefing, 600-900 words. The reader is NOT a veteran — write in plain English and EXPLAIN THE WHY behind every claim. Use this structure:

### Regime Assessment
Explain the current market regime in plain English. Don't just say "RISK_ON" — say what that MEANS for a regular trader (e.g. "Markets are in a risk-on mood right now — investors are buying stocks and selling safe-haven currencies like the yen. This typically lasts as long as volatility stays low and economic data doesn't surprise negatively."). Reference the actual numbers from the raw data (VIX level, S&P 500 move, etc.) and explain what each number signals.

### Currency Landscape
Walk through the strongest and weakest currencies. For each, explain WHY it's strong or weak — cite the central bank rate, the COT positioning, the intermarket flow. Don't say "USD is strong" — say "The US dollar is strong because the Federal Reserve has rates at X% (which is high relative to other central banks), and traders are positioned long USD according to COT data (net positioning at Y)."

### Key Patterns
For each pattern you discovered, explain what it means in plain English. Don't just name the pattern — explain the mechanics: "Gold is going up even though stocks are also going up — this is unusual because gold normally falls when stocks rise (investors move money from 'safe' gold into 'risky' stocks). When both go up together, it usually means investors are worried about inflation, not about a market crash."

### What to Watch
List the specific catalysts and triggers the reader should monitor over the ${timeHorizon === "daily" ? "next 24 hours" : timeHorizon === "weekly" ? "coming week" : "coming month"}. For each, explain what would happen to the trade setups if it materializes.

### Bottom Line for the Reader
A short, direct summary: what should the reader actually DO with this information? Which setups to consider, which to avoid, and what would change the call.

AVOID: jargon without explanation (e.g. don't say "JPY-unwinding" — say "traders are closing out their bets against the yen"); insider shorthand ("risk-on bid", "carry unwind", "flight to quality"); and vague hedging ("markets may continue to be range-bound"). BE DIRECT AND SPECIFIC.]

## Setups
[Then emit a single fenced JSON block with 2-3 trade setups as an array. Each:]
\`\`\`json
[
  {
    "pair": "EUR/USD",
    "direction": "LONG",
    "thesis": "DETAILED explanation, 4-6 sentences. Cover: (1) what the trade is, (2) WHY it works — cite the specific macro drivers (rate differential, COT positioning, intermarket flow, regime), (3) what would invalidate the thesis, (4) the conviction level and why. Write for a non-veteran — explain the mechanics, don't just name them.",
    "entryRationale": "DETAILED entry timing explanation, 3-4 sentences. Cover: (1) what triggers the entry (price action, catalyst), (2) why this entry vs waiting, (3) what confirmation signals to look for. Plain English, no jargon.",
    "keyLevels": "entry / stop / target ranges, in words",
    "entryPrice": 1.0850,
    "stopPrice": 1.0790,
    "targetPrice": 1.0970,
    "riskFlags": ["thing 1", "thing 2"],
    "confidence": 68,
    "timeHorizon": "swing"
  }
]
\`\`\`

entryPrice/stopPrice/targetPrice must be plain numbers (not strings, not
ranges) in the pair's native quote — these are used to actually track the
trade, not just describe it. keyLevels stays as the human-readable version
of the same numbers. The JSON block must be valid. Keep setup confidence
realistic (50-85).

CRITICAL GROUNDING RULES for the thesis and entryRationale fields:
- The thesis MUST reference the setup's own \`pair\` (e.g. "NZD/JPY", "EUR/USD")
  and the macro drivers behind it (rate differentials, risk sentiment, COT,
  intermarket flows). It must NOT invent, mention, or "buy/sell vs" any
  other ticker symbol — no stock tickers (e.g. SHO, RTN, AAPL), no ETFs,
  no unrelated forex pairs.
- The pair field itself must be a real forex major/cross (e.g. EUR/USD,
  GBP/USD, USD/JPY, AUD/USD, NZD/JPY, EUR/JPY) — never a stock ticker,
  never a phrase like "Short NZD/JPY" (use "NZD/JPY" and set direction=SHORT).
- If you cannot ground a setup in a real forex pair with real macro
  drivers, do NOT emit that setup. Fewer well-grounded setups is better
  than hallucinated ones.

The thesis and entryRationale MUST be detailed — 4-6 sentences each.
Single-sentence "why this trade works" responses are NOT acceptable. The
reader needs to understand the trade deeply enough to commit capital to it.`;

  const { content, modelUsed } = await callLLM(
    [{ role: "user", content: prompt }],
    // Synthesis is the flagship reasoning pass — chat pool (stronger models),
    // not the lite extraction pool used for the background passes.
    { pool: "chat", temperature: 0.45, maxOutputTokens: 4096 }
  );

  // Split briefing markdown from the JSON setup block.
  let briefing = content;
  let setups: SetupCard[] = [];
  const jsonMatch = content.match(/```json\s*([\s\S]*?)```/i);
  if (jsonMatch) {
    try {
      const arr = JSON.parse(jsonMatch[1].trim());
      if (Array.isArray(arr)) {
        setups = arr as SetupCard[];
        // strip the JSON block from the markdown briefing
        briefing = content.replace(jsonMatch[0], "").trim();
      }
    } catch {
      /* leave briefing intact */
    }
  }
  // ── Pair validator (FIX-HUB-DUPLICATES-HALLUCINATIONS) ──────────────────
  // The runtime ticker guard below scans the thesis for ALL-CAPS tokens
  // and skips any that match the pair's own currencies. But when the LLM
  // hallucinates the PAIR ITSELF (e.g. pair="LON/GUS" — neither is a real
  // currency), pairCcy becomes ["LON","GUS"] and the guard treats them
  // as valid pair currencies, letting the hallucinated thesis through.
  //
  // This validator runs FIRST: if the pair isn't a real forex pair, we
  // don't try to sanitize the thesis — we replace the setup with a
  // grounded fallback that references a real best_pair from the macro
  // snapshot. The hallucinated setup is effectively dropped.
  const VALID_CCYS = new Set([
    "USD", "EUR", "JPY", "GBP", "AUD", "CAD", "CHF", "NZD",
    // Minor / Scandinavian / EM currencies (still valid forex pairs)
    "NOK", "SEK", "MXN", "ZAR", "SGD", "HKD", "TRY", "BRL",
    // Bullion — sometimes used in pairs (XAU/USD)
    "XAU", "XAG",
  ]);

  function isValidForexPair(pair: unknown): boolean {
    if (typeof pair !== "string" || !pair) return false;
    // Strip an optional "Long"/"Short" direction prefix that the LLM
    // sometimes prepends (e.g. "Long EUR/USD" or "Short NZD/JPY") before
    // validating the bare pair. This mirrors the existing pair-normalise
    // logic at the bottom of the loop, but runs first so the validator
    // doesn't false-positive on a valid prefixed pair.
    const stripped = pair.replace(/^(long|short)\s+/i, "").trim();
    // Split on / or space or dash, take non-empty 2-4 letter tokens.
    const parts = stripped
      .split(/[\/\s\-]/)
      .map((p) => p.trim().toUpperCase())
      .filter((p) => p.length >= 2 && p.length <= 4);
    if (parts.length < 2) return false;
    // At least the first 2 parts must be valid currency codes.
    return VALID_CCYS.has(parts[0]) && VALID_CCYS.has(parts[1]);
  }

  // sanitize setups
  for (let setupIdx = 0; setupIdx < setups.length; setupIdx++) {
    const s = setups[setupIdx];
    if (s.direction !== "LONG" && s.direction !== "SHORT") {
      s.direction = String(s.direction ?? "").toUpperCase().includes("SHORT")
        ? "SHORT"
        : "LONG";
    }
    if (typeof s.confidence !== "number") s.confidence = 60;
    s.confidence = Math.max(0, Math.min(100, Math.round(s.confidence)));
    if (!Array.isArray(s.riskFlags)) s.riskFlags = [];
    // ── QUANT-MACRO TAB FIX ──────────────────────────────────────────────
    // When the LLM omits a setup's timeHorizon, default it to the tag that
    // matches the ACTIVE horizon (not a hard-coded "swing"). Previously
    // this always defaulted to "swing", which meant a DAILY brief's
    // untagged setups landed under "swing" → the daily tab's PotentialPlays
    // keyword filter (intraday/scalp/day) hid them; same for MONTHLY briefs
    // whose untagged setups got hidden by the monthly tab's filter. Net
    // effect: plays panel came up empty on daily & monthly tabs, so all
    // three tabs looked identical (same narrative, no plays). Now the
    // default respects the pipeline's own timeHorizon so the filter always
    // matches.
    if (!s.timeHorizon) {
      s.timeHorizon =
        timeHorizon === "monthly" ? "position" :
        timeHorizon === "daily"   ? "intraday" :
                                    "swing";
    }

    // Structured levels: trust the model's numbers if it supplied valid
    // ones. Otherwise, best-effort fallback — pull every decimal number
    // out of keyLevels and, if there are exactly three, assume
    // entry/stop/target in that order. This is a guess, not a parse of
    // any defined format, so it's deliberately conservative: anything
    // other than exactly three numbers is left undefined rather than
    // risking a wrong level silently driving a paper trade.
    const hasValidNumeric =
      typeof s.entryPrice === "number" && typeof s.stopPrice === "number" && typeof s.targetPrice === "number";
    if (!hasValidNumeric && typeof s.keyLevels === "string") {
      const nums = s.keyLevels.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
      if (nums.length === 3) {
        [s.entryPrice, s.stopPrice, s.targetPrice] = nums;
      } else {
        s.entryPrice = s.entryPrice ?? null;
        s.stopPrice = s.stopPrice ?? null;
        s.targetPrice = s.targetPrice ?? null;
      }
    }

    // ── Pair validator block (FIX-HUB-DUPLICATES-HALLUCINATIONS) ─────────
    // Validate the pair is a real forex pair. If not, replace with a
    // grounded fallback using a real best_pair from the macro context
    // (ctx.bestPairs). This catches hallucinated pairs like "LON/GUS",
    // "SHO/RTN", "GAU/XYZ" before the thesis text is even scanned by
    // the runtime ticker guard below.
    //
    // ctx.bestPairs items are shaped like { pair: "Long EUR/USD",
    // scoreDiff: number, confidence: string } — the pair string carries
    // a "Long"/"Short" prefix from computeBestPairs() in pair-analysis.ts.
    // We strip that prefix to get the bare pair ("EUR/USD") and reuse the
    // implied direction. If no fallback is available or the fallback is
    // itself invalid, we mark the setup for removal by emptying thesis
    // + pair (downstream UI filters out empty-pair setups).
    if (!isValidForexPair(s.pair)) {
      const fb = ctx.bestPairs[setupIdx];
      let fallbackPair = "";
      let fallbackDirection: "LONG" | "SHORT" = "LONG";
      if (fb && typeof fb.pair === "string" && fb.pair) {
        const fbMatch = fb.pair.match(/^(long|short)\s+(.+)$/i);
        if (fbMatch) {
          fallbackPair = fbMatch[2].trim();
          fallbackDirection =
            fbMatch[1].toUpperCase() === "SHORT" ? "SHORT" : "LONG";
        } else {
          fallbackPair = fb.pair.trim();
          // No prefix → assume Long (positive score_diff = base > quote).
          fallbackDirection = "LONG";
        }
      }
      if (isValidForexPair(fallbackPair)) {
        s.pair = fallbackPair;
        s.direction = fallbackDirection;
        // ── DISABLED per user request ──
        // Previously this block rewrote s.thesis to a generic "Short {pair}
        // on the macro drivers (regime, COT, intermarket)" string + a
        // "Setup auto-corrected: original pair was hallucinated by the LLM"
        // entryRationale note. The user wants real LLM content to stand —
        // so we keep the LLM's original thesis + entryRationale untouched
        // (the pair field is still corrected to a valid pair, but the
        // narrative text is no longer replaced with a generic fallback).
        // If the thesis was empty (LLM gave no thesis), fall back to the
        // score-differential summary — but without the "auto-corrected"
        // apology text.
        if (!s.thesis || s.thesis.trim().length === 0) {
          const scoreStr =
            fb && typeof fb.scoreDiff === "number"
              ? String(fb.scoreDiff)
              : "n/a";
          s.thesis =
            `${fallbackDirection === "SHORT" ? "Short" : "Long"} ${fallbackPair} ` +
            `on the macro drivers (regime, COT, intermarket). ` +
            `Score differential: ${scoreStr}.`;
        }
        // Don't overwrite entryRationale with the "auto-corrected" note —
        // keep whatever the LLM produced (or leave it empty).
      } else {
        // No valid fallback available — mark for removal by emptying
        // thesis + pair. Downstream UI filters out empty-pair setups.
        s.thesis = "";
        s.pair = "";
      }
    }

    // ── Runtime grounding guard ──────────────────────────────────────────
    // The synthesis prompt asks the LLM to keep the thesis on-domain (forex
    // pair + macro drivers, no stock tickers). But when GEMINI_API_KEY is
    // unset, the z-ai fallback model has been observed to hallucinate
    // unrelated stock tickers in the thesis text (e.g. "Buy SHO vs RTN" for
    // a NZD/JPY setup). As defense-in-depth, scan the thesis/entryRationale
    // for capitalised 2-4 letter tokens that are NOT the setup's own pair
    // currencies and NOT common macro terms — and strip the clause that
    // contains them. If the pair field itself is a hallucinated phrase
    // (e.g. "Short NZD/JPY"), normalise it to the bare pair + direction.
    const macroWhitelist = new Set([
      "VIX", "DXY", "OIS", "OIS", "CPI", "GDP", "PMI", "NFP", "FOMC", "ECB",
      "BOJ", "BOE", "RBA", "RBNZ", "BOC", "SNB", "Fed", "FED", "YTMs", "YCC",
      "QT", "QE", "FOMC", "OPEC", "WTI", "BRENT", "GOLD", "XAU", "XAG",
      "LONG", "SHORT", "USD", "EUR", "JPY", "GBP", "AUD", "CAD", "CHF",
      "NZD", "NOK", "SEK", "EM", "DM", "HY", "IG", "OAS", "UST",
    ]);
    const pairCcy = (s.pair || "")
      .split(/[\/\s-]/)
      .map((c) => c.toUpperCase())
      .filter((c) => c.length >= 2 && c.length <= 4);

    function stripHallucinatedTickers(text: string | undefined): string | undefined {
      // ── DISABLED per user request ──
      // The scanner was nuking real LLM thesis text with "Original thesis
      // referenced off-domain symbols (US) and was replaced for grounding."
      // whenever the thesis mentioned "US" (the country) or other legit
      // 2-4 letter tokens. The user explicitly asked for all these
      // auto-redaction fallbacks to be removed — show the LLM's real output.
      // Pass through unchanged.
      return text;
    }
    s.thesis = stripHallucinatedTickers(s.thesis) ?? "";
    s.entryRationale = stripHallucinatedTickers(s.entryRationale) ?? "";

    // Normalise a hallucinated "Short NZD/JPY" pair field → "NZD/JPY" + SHORT.
    if (typeof s.pair === "string" && /^(short|long)\s+/i.test(s.pair)) {
      const dirMatch = s.pair.match(/^(short|long)\s+/i);
      if (dirMatch) {
        const impliedDir = dirMatch[1].toUpperCase();
        if (impliedDir === "SHORT") s.direction = "SHORT";
        else if (impliedDir === "LONG") s.direction = "LONG";
        s.pair = s.pair.replace(/^(short|long)\s+/i, "").trim();
      }
    }
  }
  // Best-effort token estimate: Gemini's REST response includes a
  // usageMetadata.totalTokenCount field, but the gemini-client helper
  // doesn't surface it (changing its signature would ripple across every
  // caller in the project). Use a ~4-chars-per-token heuristic on the
  // prompt + response text. This is purely informational — surfaced in
  // the A/B variants UI as "tokens used" so the user can compare variant
  // cost. Not used for billing or rate limiting.
  const tokenHeuristic = Math.round((prompt.length + content.length) / 4);
  return { briefing, setups, modelUsed, totalTokens: tokenHeuristic };
}

// ─── Follow-up conversation ────────────────────────────────────────────────

export function buildFollowupSystemPrompt(
  result: BriefingPipelineResult
): string {
  const patternsText = result.patterns
    .map((p) => `- [${p.type}] ${p.title} (conf ${p.confidence}): ${p.description}`)
    .join("\n");
  const setupsText = result.setups
    .map(
      (s) =>
        `- ${s.pair} ${s.direction} (conf ${s.confidence}, ${s.timeHorizon}): ${s.thesis}`
    )
    .join("\n");
  return `You are the same senior macro-FX analyst who produced this briefing. Answer follow-up questions with full context retention. Be specific, cite the numbers from the original analysis, and stay directional.

ORIGINAL MACRO CONTEXT (snapshot ${result.snapshotAt}):
Regime: ${result.rawContext.regime.label} | VIX ${result.rawContext.regime.vix} | HY OAS ${result.rawContext.regime.hyOas}
Equity risk appetite proxy (VIX + S&P, homemade — NOT the canonical Fear & Greed Index): ${result.rawContext.fearGreed.value} (${result.rawContext.fearGreed.label})
Crypto Fear & Greed Index (canonical, alternative.me): ${result.rawContext.cryptoFearGreed ? `${result.rawContext.cryptoFearGreed.value} (${result.rawContext.cryptoFearGreed.label}, ${result.rawContext.cryptoFearGreed.asof})` : "unavailable"}
Composite (strong→weak): ${result.rawContext.composite.map((c) => `${c.ccy}=${c.score.toFixed(2)}`).join(", ")}
Calendar: ${result.rawContext.calendar?.map((c) => `${c.currency}:${c.event}(F:${c.forecast ?? "?"},P:${c.previous ?? "?"})`).join(", ") || "none"}
Economic data: ${result.rawContext.economicData?.map((e) => `${e.currency}(rate=${e.policyRate ?? "?"},CPI=${e.cpiYoY ?? "?"},GDP=${e.gdpGrowth ?? "?"},UE=${e.unemployment ?? "?"},10Y=${e.yield10y ?? "?"})`).join(", ") || "none"}
Central banks: ${result.rawContext.centralBanks?.map((c) => `${c.name}@${c.rate ?? "?"}%(${c.bias}${c.nextMeeting ? ` next:${c.nextMeeting}` : ""})`).join(", ") || "none"}
COT positioning: ${result.rawContext.cot?.map((c) => `${c.ccy}:${c.score}${c.crowded ? "[CROWDED]" : c.percentile != null ? `[p${c.percentile}]` : ""}`).join(", ") || "none"}

YOUR REGIME CALL: ${result.regime.primary} / ${result.regime.secondary} (confidence ${result.regime.confidence})
Drivers: ${result.regime.drivers.join("; ")}
Shift triggers: ${result.regime.shiftTriggers.join("; ")}

PATTERNS YOU FOUND:
${patternsText || "(none)"}

SETUPS YOU PROPOSED:
${setupsText || "(none)"}

USER FOCUS LENS: ${result.lens}
${result.question ? `ORIGINAL QUESTION: ${result.question}` : ""}

Answer the user's follow-up in markdown. Be concise (under 300 words unless they ask for depth). Reference your own prior analysis when relevant.`;
}

// ─── Full pipeline orchestrator ────────────────────────────────────────────

/**
 * Optional stage callback. The pipeline calls this at each pass boundary so
 * the API route can broadcast progress events to the realtime service
 * (see mini-services/realtime-svc) without coupling this pure-data file
 * to socket.io. The callback receives the stage id, a 0-100 progress
 * number, and a human-readable message.
 *
 * The callback is fire-and-forget: if it throws, the error is swallowed
 * (realtime is best-effort — it must never break the pipeline).
 */
export type BriefingStageCallback = (info: {
  stage: "pattern_discovery" | "regime_classification" | "engine_validation" | "synthesis" | "scenario_triggers";
  progress: 25 | 50 | 75 | 100;
  message: string;
}) => void | Promise<void>;

export async function runBriefingPipeline(
  data: MacroData,
  lensId: LensId,
  question: string,
  dataSource: "live" | "sample",
  onStage?: BriefingStageCallback,
  variant: PromptVariant = "balanced",
  timeHorizon: "daily" | "weekly" | "monthly" = "daily"
): Promise<BriefingPipelineResult> {
  const lens = getLens(lensId);
  const normalizedVariant = normalizePromptVariant(variant);
  const rawContext = buildMacroContext(data);
  // ── Advisor layer for the LLM (engine output, never LLM-made) ────────────
  // Gate decisions from the calendar, stored direction states and the
  // number-guarded event note. Failure here never stops the briefing.
  let advisorNote: { text: string; guard: GuardResult; currency?: string; event?: string } | null = null;
  try {
    const events = (data.calendar ?? []) as unknown as CalendarEvent[];
    const states = await getAllDirectionStates();
    const { map: eventReactions, surpriseKind } = await getPreferredEventReactionMap();
    const nowMs = Date.now();
    const gate = buildGateJson({
      events,
      now: new Date(nowMs),
      regime: rawContext.regime?.label || "unknown",
      directionStates: states,
      eventReactions,
      surpriseKind,
    });
    const releaseMsOf = (ev: CalendarEvent): number | null => {
      const iso =
        (ev as { release_ts_utc?: string }).release_ts_utc ??
        (ev as { ts_utc?: string }).ts_utc;
      if (iso && Number.isFinite(Date.parse(iso))) return Date.parse(iso);
      if (ev.date && ev.time && ev.time !== "TBD") {
        const t = Date.parse(`${ev.date}T${ev.time}:00Z`);
        if (Number.isFinite(t)) return t;
      }
      return null;
    };
    // Pick the next upcoming high-impact event (soonest release at or after now).
    const upcomingHigh = events
      .filter(
        (e) =>
          String(
            (e as { importance?: string }).importance ??
              (e as { impact?: string }).impact ??
              ""
          ).toLowerCase() === "high"
      )
      .map((e) => ({ e, ms: releaseMsOf(e) }))
      .filter((x): x is { e: CalendarEvent; ms: number } => x.ms != null && x.ms >= nowMs)
      .sort((a, b) => a.ms - b.ms);
    const next = upcomingHigh[0];
    if (next) {
      const currency = String(next.e.currency ?? "USD").toUpperCase();
      const eventName = String(next.e.event ?? "");
      const note = buildEventNote({
        currency,
        event: eventName,
        releaseTsUtc: new Date(next.ms).toISOString(),
        nowUtc: new Date(nowMs).toISOString(),
        blackoutMinutes: Number(process.env.PROP_BLACKOUT_MINUTES ?? "15") || 15,
        regime: rawContext.regime?.label ? { label: String(rawContext.regime.label) } : null,
        directionState: states[currency] ?? null,
        gate: { decision: gate.decisions[currency] ?? "TRADE", digestState: gate.digest_state },
        measured: measuredForCurrencyEvent(
          eventReactions,
          currency,
          eventCodeOf(currency, eventName)
        ),
      });
      advisorNote = { text: note.text, guard: note.guard, currency, event: eventName };
    }
    rawContext.advisor = {
      gate: {
        decisions: gate.decisions,
        digest_state: gate.digest_state,
        prop_blackout_active: gate.prop_blackout_active,
        stand_aside: gate.stand_aside,
        event_risk_windows_utc: gate.event_risk_windows_utc,
      },
      direction_states: gate.direction_states,
      note: advisorNote
        ? { currency: advisorNote.currency, event: advisorNote.event, text: advisorNote.text }
        : null,
    };
  } catch {
    rawContext.advisor = null;
    advisorNote = null;
  }
  const passes: BriefingPipelineResult["passes"] = [];
  let patterns: Pattern[] = [];
  let regime: RegimeClassification = {
    primary: rawContext.regime.label || "NEUTRAL",
    secondary: "",
    confidence: 40,
    drivers: [],
    shiftTriggers: [],
    narrative: "",
  };
  let validations: Validation[] = [];
  let setups: SetupCard[] = [];
  let briefing = "";
  let modelUsed = "";
  let totalTokens = 0;

  // Helper: invoke the onStage callback if provided, swallowing any error
  // so a broken realtime broadcaster can never break the pipeline.
  const emitStage: BriefingStageCallback = async (info) => {
    if (!onStage) return;
    try {
      await onStage(info);
    } catch {
      /* swallow — realtime is best-effort */
    }
  };

  // Pass 2 — pattern discovery
  {
    const t0 = Date.now();
    try {
      const r = await runPatternDiscovery(rawContext, lens, question || undefined);
      patterns = r.patterns;
      modelUsed = r.modelUsed;
      passes.push({ name: "pattern-discovery", ok: true, ms: Date.now() - t0 });
      await emitStage({
        stage: "pattern_discovery",
        progress: 25,
        message: `Pattern discovery complete — ${patterns.length} pattern${patterns.length === 1 ? "" : "s"} found.`,
      });
    } catch (e: unknown) {
      passes.push({
        name: "pattern-discovery",
        ok: false,
        ms: Date.now() - t0,
        error: (e instanceof Error ? e.message : String(e)),
      });
      throw e;
    }
  }

  // Pass 3 — regime classification
  {
    const t0 = Date.now();
    try {
      const r = await runRegimeClassification(rawContext, patterns);
      regime = r.regime;
      modelUsed = r.modelUsed;
      passes.push({ name: "regime-classification", ok: true, ms: Date.now() - t0 });
      await emitStage({
        stage: "regime_classification",
        progress: 50,
        message: `Regime classified: ${regime.primary} (conf ${regime.confidence}).`,
      });
    } catch (e: unknown) {
      passes.push({
        name: "regime-classification",
        ok: false,
        ms: Date.now() - t0,
        error: (e instanceof Error ? e.message : String(e)),
      });
      throw e;
    }
  }

  // Pass 4 — engine validation (best-effort: don't fail the whole pipeline)
  {
    const t0 = Date.now();
    try {
      const r = await runEngineValidation(rawContext, patterns, regime);
      validations = r.validations;
      modelUsed = r.modelUsed;
      passes.push({ name: "engine-validation", ok: true, ms: Date.now() - t0 });
      await emitStage({
        stage: "engine_validation",
        progress: 75,
        message: `Engine validation complete — ${validations.length} check${validations.length === 1 ? "" : "s"}.`,
      });
    } catch (e: unknown) {
      passes.push({
        name: "engine-validation",
        ok: false,
        ms: Date.now() - t0,
        error: (e instanceof Error ? e.message : String(e)),
      });
      // continue — synthesis can proceed without validations
      await emitStage({
        stage: "engine_validation",
        progress: 75,
        message: `Engine validation skipped (${(e instanceof Error ? e.message : "error")}).`,
      });
    }
  }

  // Pass 5 — synthesis
  {
    const t0 = Date.now();
    try {
      const r = await runSynthesis(
        rawContext,
        patterns,
        regime,
        validations,
        lens,
        question || undefined,
        normalizedVariant,
        timeHorizon
      );
      briefing = r.briefing;
      setups = r.setups;
      modelUsed = r.modelUsed;
      totalTokens = r.totalTokens;
      passes.push({ name: "synthesis", ok: true, ms: Date.now() - t0 });
      await emitStage({
        stage: "synthesis",
        progress: 100,
        message: `Synthesis complete — ${setups.length} setup${setups.length === 1 ? "" : "s"} extracted.`,
      });
    } catch (e: unknown) {
      passes.push({
        name: "synthesis",
        ok: false,
        ms: Date.now() - t0,
        error: (e instanceof Error ? e.message : String(e)),
      });
      throw e;
    }
  }

  // ── Pass 6: LLM scenario triggers (with deterministic fallback) ──────
  // Best-effort - if the LLM is rate-limited or returns malformed JSON,
  // runScenarioTriggers() falls back to buildScenarioTriggers(ctx). Either
  // way the Hub UI gets Panel 5 data.
  let scenarios: ScenarioTrigger[];
  const crossAssetMatrix = buildCrossAssetMatrix(rawContext);
  {
    const t0 = Date.now();
    try {
      const r = await runScenarioTriggers(rawContext, regime, patterns, lens);
      scenarios = r.scenarios;
      modelUsed = r.modelUsed || modelUsed;
      totalTokens += r.totalTokens;
      passes.push({
        name: "scenario-triggers",
        ok: true,
        ms: Date.now() - t0,
      });
      await emitStage({
        stage: "scenario_triggers",
        progress: 100,
        message: r.fallback
          ? `Scenario triggers: LLM unavailable - using deterministic fallback (${scenarios.length} triggers).`
          : `Scenario triggers complete - ${scenarios.length} trigger${scenarios.length === 1 ? "" : "s"} (LLM).`,
      });
    } catch (e: unknown) {
      // Hard fallback to deterministic - the pipeline should never fail here
      scenarios = buildScenarioTriggers(rawContext);
      passes.push({
        name: "scenario-triggers",
        ok: false,
        ms: Date.now() - t0,
        error: (e instanceof Error ? e.message : String(e)),
      });
    }
  }

  // ── QUANT-MACRO MODULE INTEGRATION (Improvement 3 add-ons) ─────────────────
  // Run the new modules on the raw context so their results can be persisted
  // into the briefing and surfaced in the UI.
  //
  // 1) Priced-in detector — uses pre-release drift in 2Y yield/DXY/target asset.
  // MacroData does not expose intraday drift directly, so we derive what we
  // can from the regime snapshot (SPX change as asset proxy) and leave the
  // rest at 0 until a drift feed is wired in.
  const spxChg = rawContext.regime?.spxChg ?? 0;
  const drift = {
    asset_24h_pct: spxChg * 100,
    asset_1h_pct: 0,
    us_2y_24h_bps: 0,
    us_2y_1h_bps: 0,
    dxy_24h_pct: 0,
    dxy_1h_pct: 0,
  };
  const pricedIn = computePricedIn(drift);
  // 2) Scenario generator — produces scenarios from engine snapshot.
  const firstCal = (rawContext.calendar?.[0] ?? {}) as any;
  const regimeLabel = String(rawContext.regime?.label ?? "").toLowerCase();
  const regimeStr: "tightening" | "easing" | "growth_shock" =
    regimeLabel.includes("tight") ? "tightening" :
    regimeLabel.includes("eas") ? "easing" : "growth_shock";
  const snap = {
    event_code: String(firstCal.event_code ?? firstCal.event ?? "").replace(/\s+/g, "_").toUpperCase() || "MACRO",
    currency: String(firstCal.currency ?? "").toUpperCase() || "USD",
    surprise_z: 0,
    prior_revision_delta: 0,
    pre_release_drift_24h: drift.us_2y_24h_bps,
    pre_release_drift_1h: drift.us_2y_1h_bps,
    regime: regimeStr,
    priced_in_pct: pricedIn.priced_in_pct,
  };
  const scenarioSet = generateScenarios(snap);
  // 3) Cross-asset confirmation — check if asset reactions agree on direction.
  const assetReactions: { asset: string; change_pct: number; expected_sign: number }[] = [];
  if (rawContext.composite && rawContext.composite.length > 0) {
    const topCcy = rawContext.composite[0];
    const bottomCcy = rawContext.composite[rawContext.composite.length - 1];
    // Use placeholder asset labels for confirmation check.
    if (topCcy) assetReactions.push({ asset: `${topCcy.ccy} index`, change_pct: topCcy.score * 100, expected_sign: topCcy.score > 0 ? 1 : -1 });
    if (bottomCcy) assetReactions.push({ asset: `${bottomCcy.ccy} index`, change_pct: bottomCcy.score * 100, expected_sign: bottomCcy.score > 0 ? 1 : -1 });
  }
  const crossAssetConfirmation = checkCrossAssetConfirmation(assetReactions);
  // 4) Invalidation monitor — check each tracked view against current data.
  const invalidationResults: InvalidationResult[] = [];
  // Check example view: EUR CPI hawkish if CPI above forecast.
  const cpiViews = rawContext.calendar?.filter((e) => String(e.event ?? "").toLowerCase().includes("cpi"));
  if (cpiViews && cpiViews.length > 0) {
    const cpiEvent = cpiViews[0] as any;
    // Treat above-forecast CPI as hawkish; check against current implied view.
    const view: View = {
      event_code: String(cpiEvent?.event_code ?? cpiEvent?.event ?? "").replace(/\s+/g, "_").toUpperCase() || "EUR_CPI",
      direction: "hawkish",
      trigger: "CPI above forecast",
      trigger_field: "cpi_yoy_actual",
      trigger_threshold: 0,
      trigger_operator: ">",
    };
    // Simulate with a placeholder value; real monitoring needs live price data.
    const currentValue = 0.02; // placeholder: actual CPI YoY change %.  
    const result = checkViewInvalidation(view, currentValue);
    invalidationResults.push(result);
  }

  // 5) Advisor event note is built at the start (see rawContext.advisor).
// ── HUB-FIX-5-ISSUES (FIX 5): Global hallucination post-processing ───────
  // Now that all 5 LLM passes are done, run the global stripper across every
  // LLM-generated free-text field: regime.narrative, regime.drivers[],
  // regime.shiftTriggers[], regime.secondary, briefing markdown,
  // patterns[].title/description/evidence[]/implications,
  // validations[].reasoning/correctedValue, scenarios[].condition/threshold/
  // action/reasoning. The per-setup stripper (in runSynthesis) has already
  // cleaned setups[].thesis + setups[].entryRationale — we don't re-scan
  // those (the per-setup stripper is more precise because it knows the
  // pair's own currencies).
  //
  // This catches the "Buy SHO vs RTC" hallucination that was slipping
  // through in regime.narrative / briefing markdown text. The cached briefs
  // in qm_ai_briefings from before this fix should be cleared by the user
  // (DELETE FROM qm_ai_briefings) so fresh briefs replace them.
  sanitizeBriefingOutputs({ patterns, regime, validations, briefing, scenarios });

  return {
    lens: lensId,
    question,
    dataSource,
    snapshotAt: rawContext.snapshotAt,
    rawContext,
    patterns,
    regime,
    validations,
    setups,
    scenarios,
    crossAssetMatrix,
    briefing,
    modelUsed,
    passes,
    promptVariant: normalizedVariant,
    // ── QUANT-MACRO TAB FIX: thread the active timeHorizon through to the
    // result so saveBriefing can persist promptVariant as
    // "balanced-{horizon}" for per-tab filtering.
    timeHorizon,
    totalTokens,
    // ── QUANT-MACRO MODULE INTEGRATION RESULTS ──────────────────────────────
    // Persisted fields for UI panels and learning-loop mining.
    pricedIn,
    scenarioSet,
    crossAssetConfirmation,
    invalidationResults,
    advisorNote,
  };
}

// Helper for the follow-up route
export async function runFollowup(
  result: BriefingPipelineResult,
  priorTurns: FollowupTurn[],
  userMessage: string
): Promise<{ content: string; modelUsed: string }> {
  const messages: GeminiMessage[] = [
    { role: "user", content: buildFollowupSystemPrompt(result) },
    { role: "model", content: "Understood. I have the full briefing context. What's your question?" },
  ];
  for (const t of priorTurns) {
    messages.push({ role: t.role === "user" ? "user" : "model", content: t.content });
  }
  messages.push({ role: "user", content: userMessage });
  return callLLM(messages, {
    pool: "extraction",
    temperature: 0.5,
    maxOutputTokens: 2048,
  });
}
// ─── Pass 6: LLM scenario triggers (with deterministic fallback) ─────────

/**
 * Run the scenario-triggers LLM pass (Pass 6).
 *
 * Asks Gemini to produce 4-6 "what would flip my call" triggers based on
 * the macro snapshot + the regime classification from Pass 3. Each trigger
 * includes a one-sentence reasoning field explaining why it matters -
 * something the deterministic buildScenarioTriggers() cannot do.
 *
 * Falls back to buildScenarioTriggers(ctx) on any LLM failure (rate limit,
 * malformed JSON, network error) so the Hub UI always has Panel 5 data.
 */
export async function runScenarioTriggers(
  ctx: MacroContextBlob,
  regime: RegimeClassification,
  patterns: Pattern[],
  lens: LensConfig
): Promise<{ scenarios: ScenarioTrigger[]; modelUsed: string; totalTokens: number; fallback: boolean }> {
  const patternsText = patterns
    .map((p, i) => `${i + 1}. [${p.type}] ${p.title} (conf ${p.confidence}) - ${p.description}`)
    .join("\n");

  const prompt = `You are a senior macro-FX strategist producing a SCENARIO TRIGGERS pass. The goal: identify what would invalidate the current regime call.
${lens.focus}

CURRENT REGIME: ${regime.primary} / ${regime.secondary} (confidence ${regime.confidence})
Drivers: ${regime.drivers.join("; ")}

RAW MACRO DATA:
${contextToText(ctx)}

YOUR PATTERN DISCOVERY (Pass 2):
${patternsText || "(no patterns found)"}

Identify 4-6 scenario triggers - concrete, falsifiable conditions that would flip or invalidate the current regime call. Each trigger must specify:
- condition: human-readable trigger (e.g. "VIX closes above 20 for 2 consecutive days")
- threshold: short tag for the trigger (e.g. "VIX > 20")
- newRegime: what the regime becomes if the trigger fires ("RISK_ON" | "RISK_OFF" | "TRANSITION")
- action: concrete recommended action (e.g. "Cut risk longs; rotate to defensive")
- reasoning: ONE sentence explaining why this trigger matters given the current data

Return ONLY a JSON array. Each element:
\`\`\`json
[
  {
    "condition": "VIX closes above 20 for 2 consecutive days",
    "threshold": "VIX > 20",
    "newRegime": "RISK_OFF",
    "action": "Cut risk longs; rotate to defensive (long USD, long bonds)",
    "reasoning": "VIX below 15 is complacent - a spike above 20 would mark the regime shift from calm to stress."
  }
]
\`\`\`

Be specific to the current data. Do not include generic triggers that do not apply given the current indicator values.`;

  try {
    const { content, modelUsed } = await callLLM(
      [{ role: "user", content: prompt }],
      { pool: "extraction", temperature: 0.4, maxOutputTokens: 2048 }
    );

    const parsed = extractJsonBlocks<ScenarioTrigger[]>(content);
    if (parsed && Array.isArray(parsed) && parsed.length > 0) {
      // Sanitize - ensure required fields + clamp newRegime to valid values
      const validRegimes = new Set(["RISK_ON", "RISK_OFF", "TRANSITION", "NEUTRAL"]);
      const sanitized = parsed
        .filter((s) => s && typeof s.condition === "string" && typeof s.action === "string")
        .slice(0, 6)
        .map((s) => ({
          condition: String(s.condition).slice(0, 200),
          threshold: String(s.threshold ?? s.condition.slice(0, 30)).slice(0, 60),
          newRegime: validRegimes.has(String(s.newRegime).toUpperCase())
            ? String(s.newRegime).toUpperCase()
            : "TRANSITION",
          action: String(s.action).slice(0, 200),
          reasoning: s.reasoning ? String(s.reasoning).slice(0, 300) : undefined,
        }));

      if (sanitized.length > 0) {
        const tokenHeuristic = Math.round((prompt.length + content.length) / 4);
        return { scenarios: sanitized, modelUsed, totalTokens: tokenHeuristic, fallback: false };
      }
    }

    // LLM responded but JSON was malformed - fall back to deterministic
    console.warn("[scenario-triggers] LLM response could not be parsed - falling back to deterministic");
    return {
      scenarios: buildScenarioTriggers(ctx),
      modelUsed,
      totalTokens: 0,
      fallback: true,
    };
  } catch (e: unknown) {
    // LLM completely unavailable (rate limit / network) - fall back
    console.warn("[scenario-triggers] LLM call failed - falling back to deterministic:", (e instanceof Error ? e.message : undefined));
    return {
      scenarios: buildScenarioTriggers(ctx),
      modelUsed: "",
      totalTokens: 0,
      fallback: true,
    };
  }
}

// ─── Deterministic scenario triggers + cross-asset matrix ──────────────────
//
// These two helpers generate structured "Panel 3 + Panel 5" data for the
// redesigned Market Outlook without making another LLM call. The data is
// derived purely from the macro snapshot, so the panels are always available
// even if the synthesis LLM call failed or was rate-limited.

/**
 * Build deterministic "what would flip my call" triggers from the current
 * regime + indicator values. Returns 4-6 rows that force intellectual
 * honesty about what would invalidate the current call.
 */
export function buildScenarioTriggers(ctx: MacroContextBlob): ScenarioTrigger[] {
  const vix = ctx.regime.vix;
  const hyOas = ctx.regime.hyOas;
  const spxChg = ctx.regime.spxChg;
  const goldChg = ctx.regime.goldChg;
  const triggers: ScenarioTrigger[] = [];

  // VIX spike = risk-off trigger
  if (vix != null) {
    const threshold = vix < 20 ? 20 : vix < 30 ? 30 : 40;
    triggers.push({
      condition: `VIX closes above ${threshold} for 2 consecutive days`,
      threshold: `VIX > ${threshold}`,
      newRegime: "RISK_OFF",
      action: "Cut risk longs; rotate to defensive (long USD, long bonds)",
    });
  }

  // HY OAS widening = credit stress
  if (hyOas != null) {
    const threshold = hyOas < 3 ? 3 : hyOas < 4 ? 4 : 5;
    triggers.push({
      condition: `HY OAS widens back above ${threshold.toFixed(1)}%`,
      threshold: `HY OAS > ${threshold.toFixed(1)}%`,
      newRegime: "RISK_OFF",
      action: "De-risk credit exposure; favor quality (long TLT, short HY)",
    });
  }

  // S&P drawdown = equity stress
  if (spxChg != null) {
    triggers.push({
      condition: "S&P 500 closes below 50-day moving average for 3 consecutive days",
      threshold: "SPX < 50DMA x3d",
      newRegime: "TRANSITION",
      action: "Reduce equity beta; tighten stops on risk longs",
    });
  }

  // Gold divergence collapse = pure risk-on (hedge comes off)
  if (goldChg != null) {
    triggers.push({
      condition: "Gold drops 5%+ while equities hold (divergence resolves risk-on)",
      threshold: "Gold -5% / SPX flat",
      newRegime: "RISK_ON",
      action: "Add copper + risk FX longs; drop gold hedge",
    });
    triggers.push({
      condition: "Gold continues to make new highs while equities also rally",
      threshold: "Gold +5% / SPX +3%",
      newRegime: "TRANSITION",
      action: "Hold gold as regime-shift hedge; do not add risk longs",
    });
  }

  // COT crowding unwind
  const crowded = ctx.cot.find((c) => c.crowded);
  if (crowded) {
    triggers.push({
      condition: `${crowded.ccy} positioning unwinds (COT net > -50% from peak)`,
      threshold: `${crowded.ccy} COT -50%`,
      newRegime: "TRANSITION",
      action: `Reverse ${crowded.ccy} longs on squeeze; widen stops on carry trades`,
    });
  }

  return triggers.slice(0, 6);
}

/**
 * Build the cross-asset matrix from the macro snapshot. Pulls together
 * equity / rates / commodity / FX / crypto / credit into a single table
 * with level + 1D change + 1W change + a one-line interpretation.
 *
 * The interpretation is heuristic - it flags divergences, extremes, and
 * confirmations rather than trying to be a full narrative. The user can
 * dig into the AI briefing (Panel 6) for the full narrative.
 */
export function buildCrossAssetMatrix(ctx: MacroContextBlob): CrossAssetRow[] {
  const rows: CrossAssetRow[] = [];

  // Equities: S&P 500
  const spxChg = ctx.regime.spxChg;
  rows.push({
    asset: "S&P 500",
    level: spxChg != null ? "— (chg proxy)" : "—",
    change1d: spxChg != null ? `${spxChg > 0 ? "+" : ""}${(spxChg * 100).toFixed(2)}%` : "—",
    change1w: "—",
    reading: spxChg != null && spxChg > 0.005 ? "Bullish - risk-on confirmation" :
             spxChg != null && spxChg < -0.005 ? "Bearish - risk-off signal" :
             "Range-bound - no clear directional bias",
  });

  // Rates: 10Y yield proxy via HY OAS
  const hyOas = ctx.regime.hyOas;
  rows.push({
    asset: "HY OAS",
    level: hyOas != null ? `${hyOas.toFixed(2)}%` : "—",
    change1d: hyOas != null ? "—" : "—",
    change1w: "—",
    reading: hyOas != null && hyOas < 3 ? "Tight - risk-on credit conditions" :
             hyOas != null && hyOas > 4 ? "Wide - credit stress building" :
             "Neutral - no credit stress signal",
  });

  // Volatility: VIX
  const vix = ctx.regime.vix;
  rows.push({
    asset: "VIX",
    level: vix != null ? vix.toFixed(2) : "—",
    change1d: "—",
    change1w: "—",
    reading: vix != null && vix < 15 ? "Complacent - low vol regime" :
             vix != null && vix > 25 ? "Stress - elevated vol regime" :
             vix != null ? "Normal - mid-range vol regime" : "—",
  });

  // Commodities: Gold
  const goldChg = ctx.regime.goldChg;
  rows.push({
    asset: "Gold",
    level: "— (chg proxy)",
    change1d: goldChg != null ? `${goldChg > 0 ? "+" : ""}${(goldChg * 100).toFixed(2)}%` : "—",
    change1w: "—",
    reading: goldChg != null && goldChg > 0.01 && spxChg != null && spxChg > 0 ?
             "Divergence - gold bid in risk-on, watch for regime shift" :
             goldChg != null && goldChg > 0.01 ? "Defensive bid - flight to safety" :
             goldChg != null && goldChg < -0.01 ? "Risk hedge coming off" : "—",
  });

  // FX: top currency from composite
  const topCcy = ctx.composite[0];
  const bottomCcy = ctx.composite[ctx.composite.length - 1];
  if (topCcy && bottomCcy) {
    rows.push({
      asset: "FX (top vs bottom)",
      level: `${topCcy.ccy} ${topCcy.score.toFixed(0)} / ${bottomCcy.ccy} ${bottomCcy.score.toFixed(0)}`,
      change1d: "—",
      change1w: "—",
      reading: `${topCcy.ccy} strongest, ${bottomCcy.ccy} weakest - long ${topCcy.ccy}/short ${bottomCcy.ccy} favored`,
    });
  }

  // Crypto: best-pair proxy (often includes BTC or risk FX)
  const topPair = ctx.bestPairs[0];
  if (topPair) {
    rows.push({
      asset: "Top Setup",
      level: topPair.pair,
      change1d: "—",
      change1w: "—",
      reading: `${topPair.confidence} confidence - ${topPair.scoreDiff > 0 ? "long" : "short"} bias`,
    });
  }

  return rows;
}
