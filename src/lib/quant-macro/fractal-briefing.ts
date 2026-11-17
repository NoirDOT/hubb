// ─── Fractal Investment Methodology — AI Brief Generator ──────────────────────
//
// HUB-FIX-5-ISSUES (FIX 4): the previous FractalMethodology component on the
// Hub rendered a "price dashboard" — 8 tiles with each asset's latest close +
// dynamic Kelly size + a paper-trade summary card. The user said that's NOT
// what they wanted. They wanted:
//
//   "I REMEMBER MENTIONING THAT FRACTAL INVESTMENT SHOULD NOT BE THE DASHBOARD
//    OF THE PRICES OF THOSE SECURITIES" + "YOU SHOULD PASS ALL THE INFO OF THE
//    FRACTAL INVESTMENT TO THE AI AND LET IT GENERATE A BRIEF ON THE FRACTAL
//    INVESTMENT"
//
// This module does exactly that — it gathers the fractal snapshot (Markov
// regime probabilities for 8 assets + dynamic Kelly sizing + VIX regime +
// Santa filter) PLUS the macro snapshot (regime label, F&G, HY OAS, best
// pairs) and asks Gemini to write an analyst brief on what the fractal
// methodology says about current positioning.
//
// The brief is then rendered as italic Fraunces text in the redesigned
// FractalMethodology component (see hub-v3-sections.tsx). No price tiles,
// no Kelly table — just the analyst note + a SOURCES line.
//
// Router: Gemini only — no z-ai / ZhipuAI fallback (per the llm-router
// policy the rest of the codebase follows).
//
// On the sandbox without GEMINI_API_KEY, runFractalBriefing() throws with a
// clear message and the API route returns a 503 + a hint telling the user to
// set GEMINI_API_KEY. The UI shows the hint in place of the brief.

import { callLLM } from "@/lib/ai/llm-router";
import type { MacroData } from "@/types/quant-macro";

// ─── Public types ──────────────────────────────────────────────────────────

export interface FractalBriefingInput {
  /** The fractal regime snapshot straight from /api/fractal/regimes. */
  fractal: FractalSnapshot;
  /** The latest macro snapshot — used for VIX regime, F&G, best pairs. */
  macro?: (MacroData & { _source?: string }) | null;
}

export interface FractalBriefingResult {
  /** The analyst brief — 3-6 paragraphs, italic Fraunces in the UI. */
  brief: string;
  /** The Gemini model used (for the SOURCES line). */
  modelUsed: string;
  /** ISO timestamp — when the brief was generated. */
  generatedAt: string;
  /** Best-effort token count (heuristic, not billing-grade). */
  totalTokens: number;
  /** Snapshot of the inputs the brief was generated from (for the SOURCES
   *  line + debugging — surfaces which 8 assets + VIX regime were used). */
  inputs: {
    assetCount: number;
    topBullAsset: string | null;
    topBearAsset: string | null;
    vixRegime: string | null;
    vixLevel: number | null;
    riskProfile: string | null;
    macroRegimeLabel: string | null;
    fearGreedValue: number | null;
    fearGreedLabel: string | null;
    hyOas: number | null;
    sumKellyPct: number;
    topBestPair: string | null;
  };
}

// ─── Internal types (mirror the fractal API response) ──────────────────────

interface AssetRegime {
  asset: string;
  yahooSymbol?: string;
  status: string;
  current_bull_prob_pct?: number;
  current_bear_prob_pct?: number;
  regime?: string;
  regime_color?: string;
  regime_action?: string;
  dynamic_kelly_pct?: number;
  base_kelly_pct?: number;
  kelly_reduction_pct?: number;
  p_bull_to_bear?: number;
  p_bear_to_bull?: number;
  bull_expected_duration_days?: number;
  bear_expected_duration_days?: number;
  bull_mean_daily_pct?: number;
  bear_mean_daily_pct?: number;
  bull_vol_daily_pct?: number;
  bear_vol_daily_pct?: number;
  latest_close?: number;
  latest_date?: string;
}

export interface FractalSnapshot {
  date: string;
  generated_at: string;
  risk_profile: string;
  base_kelly_pct: number;
  assets: AssetRegime[];
  vix_regime: {
    vix_level?: number;
    regime?: string;
    santa_filter_pass?: boolean;
  };
  fit_duration_ms?: number;
  source?: string;
  warnings?: string[];
}

// ─── Helpers ───────────────────────────────────────────────────────────────

function fmtPct(v: number | undefined | null, digits = 1): string {
  if (typeof v !== "number" || !isFinite(v)) return "n/a";
  return `${v.toFixed(digits)}%`;
}

function fmtNum(v: number | undefined | null, digits = 2): string {
  if (typeof v !== "number" || !isFinite(v)) return "n/a";
  return v.toFixed(digits);
}

/**
 * Extract the inputs snapshot (asset count, top bull/bear, VIX regime, Σ Kelly,
 * macro regime label, F&G, HY OAS, top best_pair) from the fractal + macro
 * snapshots WITHOUT invoking the LLM.
 *
 * Used by:
 *   - buildPrompt() (to populate the inputs field of the prompt result)
 *   - the API route's no-key catch block (so the UI can show the VIX regime +
 *     Σ Kelly even when GEMINI_API_KEY isn't set and the brief can't be
 *     generated). This way the "Set GEMINI_API_KEY" hint can be paired with
 *     the actual current positioning context.
 */
export function extractFractalInputs(
  fractal: FractalSnapshot,
  macro?: (MacroData & { _source?: string }) | null
): FractalBriefingResult["inputs"] {
  const okAssets = fractal.assets.filter((a) => a.status === "ok");
  const sorted = [...okAssets].sort(
    (a, b) => (b.current_bull_prob_pct ?? 0) - (a.current_bull_prob_pct ?? 0)
  );
  const topBull = sorted[0]?.asset ?? null;
  const topBear = sorted[sorted.length - 1]?.asset ?? null;
  const sumKellyPct = okAssets.reduce(
    (s, a) => s + (a.dynamic_kelly_pct ?? 0),
    0
  );

  const vixRegime = fractal.vix_regime?.regime ?? null;
  const vixLevel = fractal.vix_regime?.vix_level ?? null;
  const macroRegimeLabel = macro?.regime?.regime_label ?? null;
  const fearGreed = macro?.risk_sentiment?.fear_greed as
    | number
    | { value?: number; label?: string }
    | null
    | undefined;
  const fearGreedValue =
    typeof fearGreed === "number"
      ? fearGreed
      : fearGreed && typeof fearGreed === "object" && typeof fearGreed.value === "number"
      ? fearGreed.value
      : null;
  const fearGreedLabel =
    fearGreed && typeof fearGreed === "object" && typeof fearGreed.label === "string"
      ? fearGreed.label
      : null;
  const hyOas = macro?.regime?.hy_oas ?? null;
  const topBestPair = macro?.best_pairs?.[0]?.pair ?? null;

  return {
    assetCount: okAssets.length,
    topBullAsset: topBull,
    topBearAsset: topBear,
    vixRegime,
    vixLevel: vixLevel ?? null,
    riskProfile: fractal.risk_profile ?? null,
    macroRegimeLabel,
    fearGreedValue: fearGreedValue ?? null,
    fearGreedLabel,
    hyOas: hyOas ?? null,
    sumKellyPct,
    topBestPair,
  };
}

/**
 * Build the LLM prompt for the fractal investment brief.
 *
 * The prompt is intentionally data-dense — it surfaces every Markov
 * probability, every Kelly size, every regime transition probability, AND
 * the macro backdrop (VIX regime, F&G, HY OAS, best pairs). The model is
 * asked to write an analyst note on what the fractal methodology says about
 * current positioning, what the Kelly sizes imply, what the regime implies
 * for the fractal approach, and what the risks are.
 */
function buildPrompt(input: FractalBriefingInput): { prompt: string; inputs: FractalBriefingResult["inputs"] } {
  const { fractal, macro } = input;
  const okAssets = fractal.assets.filter((a) => a.status === "ok");

  // Sort by bull probability descending so the LLM sees the strongest
  // positioning first.
  const sorted = [...okAssets].sort(
    (a, b) => (b.current_bull_prob_pct ?? 0) - (a.current_bull_prob_pct ?? 0)
  );

  // Build the asset table — every column the methodology surfaces.
  const assetTable = sorted
    .map((a, i) => {
      return [
        `${i + 1}. ${a.asset} (${a.yahooSymbol ?? "?"})`,
        `   regime: ${a.regime ?? "?"}  ·  bull prob: ${fmtPct(a.current_bull_prob_pct)}`,
        `   bear prob: ${fmtPct(a.current_bear_prob_pct)}  ·  p(bull→bear): ${fmtNum(a.p_bull_to_bear)}  ·  p(bear→bull): ${fmtNum(a.p_bear_to_bull)}`,
        `   dynamic_kelly: ${fmtPct(a.dynamic_kelly_pct)}  (base ${fmtPct(a.base_kelly_pct)}, reduction ${fmtPct(a.kelly_reduction_pct, 0)})`,
        `   bull dur: ${fmtNum(a.bull_expected_duration_days, 0)}d  ·  bear dur: ${fmtNum(a.bear_expected_duration_days, 0)}d`,
        `   bull mean: ${fmtPct(a.bull_mean_daily_pct)} / day  ·  bear mean: ${fmtPct(a.bear_mean_daily_pct)} / day`,
        `   bull vol: ${fmtPct(a.bull_vol_daily_pct ?? a.bull_mean_daily_pct)} / day  ·  bear vol: ${fmtPct(a.bear_vol_daily_pct ?? a.bear_mean_daily_pct)} / day`,
        `   regime_action: ${a.regime_action ?? "—"}`,
      ].join("\n");
    })
    .join("\n\n");

  // Macro backdrop — VIX regime from the fractal snapshot is the source of
  // truth for the methodology (it's what drives the Santa filter + Kelly
  // reduction). The macro snapshot's regime + F&G + HY OAS + best_pairs
  // give the cross-asset context.
  const santaPass = fractal.vix_regime?.santa_filter_pass;

  // Compute the inputs snapshot via the shared helper so the API route
  // can produce the same snapshot in its no-key catch block (see below).
  const inputs = extractFractalInputs(fractal, macro);

  const macroBlock = [
    `MACRO BACKDROP:`,
    `- VIX regime (fractal engine): ${inputs.vixRegime ?? "?"} (level ${fmtNum(inputs.vixLevel)})`,
    `- Santa filter: ${santaPass === true ? "PASS ✅" : santaPass === false ? "FAIL ❌" : "?"}`,
    `- Risk profile: ${fractal.risk_profile ?? "?"} (base Kelly cap ${fmtPct(fractal.base_kelly_pct, 0)})`,
    `- Macro regime label: ${inputs.macroRegimeLabel ?? "?"}`,
    `- Fear & Greed: ${inputs.fearGreedValue != null ? fmtNum(inputs.fearGreedValue, 0) : "?"}${inputs.fearGreedLabel ? ` (${inputs.fearGreedLabel})` : ""}`,
    `- HY OAS: ${fmtNum(inputs.hyOas)}%`,
    `- Top best_pair (macro composite): ${inputs.topBestPair ?? "n/a"}`,
    `- Σ dynamic Kelly across 8 assets: ${fmtPct(inputs.sumKellyPct)} ${inputs.sumKellyPct > 100 ? "(OVER 100% — size down!)" : ""}`,
  ].join("\n");

  const prompt = `You are a senior macro strategist writing an analyst brief on the FRACTAL INVESTMENT METHODOLOGY positioning for today. The methodology uses a 2-state Markov regime model (BULL / BEAR) fit on each asset's 90-day return series with EM-estimated transition probabilities, then sizes positions via dynamic Kelly (base Kelly × VIX regime reduction × Santa filter pass). Your job is to interpret what the methodology says about CURRENT positioning — not to predict prices.

${macroBlock}

ASSET-BY-ASSET MARKOV + KELLY (sorted strongest-bull → weakest-bull):
${assetTable || "(no assets with status=ok)"}

Write 3-5 paragraphs (markdown OK). Address:
1. **Regime read across the basket** — which assets are in BULL vs BEAR, how confident the Markov model is on each (bull prob %), and what that says about the macro tape.
2. **Position sizing implication** — what the dynamic Kelly sizes say about conviction + risk. Flag if Σ Kelly > 100% (over-leverage → size down) and which assets the methodology is most/least allocated to.
3. **Transition risk** — for assets with high p(bull→bear) or low p(bear→bull), what would flip the regime? Cite the actual transition probabilities + expected durations.
4. **Macro backdrop alignment** — does the fractal read (bulls/bears across the basket) agree with the macro regime label + VIX + F&G + HY OAS? Where do they diverge?
5. **What the investor should do** — concrete, directional guidance: lean into the strongest bull prob assets, hedge with the strongest bear prob assets, size for the regime, and respect the Santa filter + VIX regime reduction.

CRITICAL GROUNDING RULES:
- Reference the methodology by name ("2-state Markov regime model", "dynamic Kelly sizing", "VIX regime reduction", "Santa filter") so the brief is unmistakably about the fractal investment methodology.
- Cite actual numbers from the data above (asset names, bull prob %, Kelly %, transition probabilities, VIX level).
- Do NOT invent stock tickers. Do NOT mention "Buy X vs Y" with off-domain tickers. Stay within the 8 asset names listed above + the macro indicators.
- Be directional, not hedgy. The reader is a discretionary investor deciding whether to lean into or away from the fractal methodology's positioning today.
- No preamble. No "Here is the brief:". Start with the first paragraph directly.

Begin.`;

  return {
    prompt,
    inputs,
  };
}

// ─── Public entry point ────────────────────────────────────────────────────

/**
 * Generate an AI brief on the fractal investment methodology positioning.
 *
 * Throws immediately if GEMINI_API_KEY is not set (the llm-router policy —
 * no z-ai fallback). The API route catches this and returns a 503 + a hint
 * so the UI can show the "Set GEMINI_API_KEY" message.
 *
 * @param input.fractal The fractal snapshot (Markov probs + Kelly sizes).
 * @param input.macro   The macro snapshot (regime, VIX, F&G, best pairs).
 * @returns The brief text + model used + inputs snapshot.
 */
export async function runFractalBriefing(
  input: FractalBriefingInput
): Promise<FractalBriefingResult> {
  const { prompt, inputs } = buildPrompt(input);

  const { content, modelUsed } = await callLLM(
    [{ role: "user", content: prompt }],
    { pool: "extraction", temperature: 0.45, maxOutputTokens: 2048 }
  );

  const brief = content.trim();
  const totalTokens = Math.round((prompt.length + content.length) / 4);

  return {
    brief,
    modelUsed,
    generatedAt: new Date().toISOString(),
    totalTokens,
    inputs,
  };
}

// ─── Sanity helpers (used by the API route + tests, but no test code in this file) ──

/**
 * Validate that a fetched fractal snapshot is well-formed enough to brief on.
 * Returns an error string (user-facing) or null if the snapshot is good.
 */
export function validateFractalSnapshot(snap: unknown): string | null {
  if (!snap || typeof snap !== "object") return "Fractal snapshot is empty.";
  const s = snap as Partial<FractalSnapshot>;
  if (!Array.isArray(s.assets) || s.assets.length === 0) {
    return "Fractal snapshot has no assets — run the fractal pipeline first.";
  }
  const ok = s.assets.filter((a) => a && a.status === "ok");
  if (ok.length === 0) {
    return "Fractal snapshot has no assets with status=ok — fit failed for every asset.";
  }
  return null;
}
