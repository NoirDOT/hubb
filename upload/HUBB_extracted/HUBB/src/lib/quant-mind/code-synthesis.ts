// ─────────────────────────────────────────────────────────────────────────────
// quant-mind/code-synthesis.ts — Vectorized Code Synthesis
//
// Takes an idea's title + description + optional mathematical formulas and
// generates executable Python / NumPy code via the LLM. Produces:
//
//   • pythonCode     — a full strategy file with imports, a `signal()`
//                      function, and a `run()` driver.
//   • numpyCode      — just the signal-logic block (no imports / driver).
//   • strategyJson   — a config the QuantForge engine can consume.
//
// The LLM prompt is strict: "Output ONLY executable Python with numpy. No
// markdown. No comments except function docstrings." We then defensively
// strip any markdown code-fences that the LLM may have wrapped the output
// in (Gemini is particularly fond of ```python fences), and split the result
// into the two code slices + the JSON config.
//
// Pure helper — no Prisma, no Next.js. The API route owns the DB reads +
// writes + auth. Uses callLLM from @/lib/ai/llm-router.
// ─────────────────────────────────────────────────────────────────────────────

import { callLLM } from "@/lib/ai/llm-router";

// ── Types ────────────────────────────────────────────────────────────────────

export interface IdeaForSynthesis {
  id: string;
  title: string;
  description?: string;
  mathematicalFormulas?: string;
  /** Optional asset-class / time-horizon hints, surfaced into the prompt
   *  so the LLM picks a sensible default symbol/timeframe for the driver. */
  assetClasses?: string[];
  timeHorizon?: string;
  /** Free-text entry conditions from the source idea. */
  entryConditions?: string[];
  exitConditions?: string[];
}

export interface SynthesisResult {
  pythonCode: string;
  numpyCode: string;
  strategyJson: StrategyConfig;
  /** The raw LLM response, before splitting — kept for debugging. */
  rawResponse: string;
  /** The model that actually generated the response (gemini or z-ai). */
  modelUsed: string;
  /** The provider that actually generated the response. */
  provider: string;
}

export interface StrategyConfig {
  strategyId: string;
  name: string;
  description: string;
  /** Default symbol derived from the idea's asset class hint. */
  symbol: string;
  timeframe: string;
  /** Default lookback in bars — fed to the strategy as the warmup period. */
  bars: number;
  params: Record<string, number>;
  entryRules: string[];
  exitRules: string[];
  /** The mathematical formula (free text) extracted from the idea, if any. */
  formula?: string;
}

// ── Defaults ─────────────────────────────────────────────────────────────────

const DEFAULT_SYMBOLS: Record<string, string> = {
  forex: "EURUSD",
  fx: "EURUSD",
  equities: "AAPL",
  indices: "^GSPC",
  crypto: "BTCUSD",
  commodities: "XAUUSD",
  bonds: "^TNX",
};

const DEFAULT_TIMEFRAMES: Record<string, string> = {
  intraday: "1h",
  swing: "1d",
  position: "1d",
};

const DEFAULT_BARS = 500;

// ── Prompt construction ─────────────────────────────────────────────────────

/**
 * Build the LLM prompt that asks for executable Python / NumPy code.
 *
 * The prompt is engineered to:
 *
 *   1. Constrain the output to ONLY executable Python with numpy.
 *   2. Forbid markdown fences, prose, and inline comments (function
 *      docstrings are allowed — they help documentation tooling).
 *   3. Require a `signal(candles: np.ndarray) -> np.ndarray` function as
 *      the contract — this is what `numpyCode` is (just the body).
 *   4. Require a `STRATEGY_CONFIG` dict that we parse into `strategyJson`.
 *   5. Require a `run(candles)` driver that returns the equity curve.
 *
 * The "Output ONLY executable Python" line is verbatim from the task spec.
 */
function buildPrompt(idea: IdeaForSynthesis): string {
  const symbol =
    (idea.assetClasses ?? [])
      .map((a) => DEFAULT_SYMBOLS[a.toLowerCase()])
      .find(Boolean) ?? "AAPL";
  const timeframe =
    DEFAULT_TIMEFRAMES[idea.timeHorizon?.toLowerCase() ?? ""] ?? "1d";

  const formulaBlock = idea.mathematicalFormulas
    ? `\nMathematical formulas (translate these into numpy operations):\n${idea.mathematicalFormulas}\n`
    : "";

  const entryBlock =
    idea.entryConditions && idea.entryConditions.length > 0
      ? `\nEntry conditions (use these to derive the signal() logic):\n${idea.entryConditions.map((c) => `- ${c}`).join("\n")}\n`
      : "";
  const exitBlock =
    idea.exitConditions && idea.exitConditions.length > 0
      ? `\nExit conditions:\n${idea.exitConditions.map((c) => `- ${c}`).join("\n")}\n`
      : "";

  return `You are a quantitative-strategy code generator.

Convert the trading idea below into a complete, executable Python file using ONLY numpy (and the Python stdlib). The output must be runnable as-is with "python strategy.py" on a system that has numpy installed.

Idea title: ${idea.title}
Idea description: ${idea.description ?? "(no description)"}${formulaBlock}${entryBlock}${exitBlock}

Default symbol: ${symbol}
Default timeframe: ${timeframe}
Default lookback bars: ${DEFAULT_BARS}

Requirements — follow these EXACTLY:

1. Output ONLY executable Python with numpy. No markdown. No comments except function docstrings. Do NOT wrap the code in triple backticks or any markdown fences. Do NOT add prose before or after the code.

2. The first line MUST be: import numpy as np
3. Then define a module-level dict called STRATEGY_CONFIG with these keys (all values must be JSON-serializable — no Python objects, only str/int/float/list/dict):
   - "strategyId": a short snake_case id derived from the idea title
   - "name": a human-readable name
   - "description": a one-sentence description
   - "symbol": "${symbol}"
   - "timeframe": "${timeframe}"
   - "bars": ${DEFAULT_BARS}
   - "params": a dict of numeric parameters the strategy exposes (periods, thresholds, etc.)
   - "entryRules": a list of strings, one per entry rule
   - "exitRules": a list of strings, one per exit rule
4. Then define: def signal(candles: np.ndarray) -> np.ndarray:
   The input 'candles' is an (N, 5) numpy array of [open, high, low, close, volume] rows.
   Return a 1-D numpy int8 array of length N where +1 = long, -1 = short, 0 = flat.
   This function must be vectorized — use numpy operations, not Python loops over rows.
5. Then define: def run(candles: np.ndarray, initial_capital: float = 10000.0) -> dict:
   Calls signal(), simulates positions, returns a dict with:
   { "equity_curve": list, "trades": list, "sharpe": float, "total_return": float, "max_drawdown": float }
6. End with: if __name__ == "__main__": print("strategy loaded")
   (Do not call run() at import time.)

Remember: NO markdown fences. NO prose. ONLY the Python file content, starting with 'import numpy as np'.`;
}

// ── Output parsing ──────────────────────────────────────────────────────────

/**
 * Strip markdown code fences from the LLM response. The LLM is told NOT to
 * use them, but Gemini in particular often wraps the output anyway.
 */
function stripMarkdownFences(raw: string): string {
  let out = raw.trim();

  // Strip leading ``` or ```python
  if (out.startsWith("```")) {
    const firstNewline = out.indexOf("\n");
    if (firstNewline !== -1) {
      const firstLine = out.slice(0, firstNewline).trim();
      // Only strip if the first line is JUST a fence marker (with optional
      // language tag).
      if (/^```[a-zA-Z0-9_-]*$/.test(firstLine)) {
        out = out.slice(firstNewline + 1);
      }
    } else {
      // Single line starting with ``` — strip it entirely.
      out = out.replace(/^```[a-zA-Z0-9_-]*/, "");
    }
  }

  // Strip trailing ```
  out = out.replace(/```\s*$/m, "").trim();

  return out;
}

/**
 * Extract the STRATEGY_CONFIG dict from the Python source and parse it into
 * a StrategyConfig object.
 *
 * The config block is parsed via a permissive regex + JSON coercion (we
 * don't evaluate Python — we extract the dict literal and convert it to
 * JSON, swapping True/False/None → true/false/null and single quotes →
 * double quotes). This is intentionally lightweight — if parsing fails we
 * fall back to a sensible default config rather than throwing.
 */
function parseStrategyConfig(
  pythonSource: string,
  fallbackIdea: IdeaForSynthesis,
): StrategyConfig {
  const defaultSymbol =
    (fallbackIdea.assetClasses ?? [])
      .map((a) => DEFAULT_SYMBOLS[a.toLowerCase()])
      .find(Boolean) ?? "AAPL";
  const defaultTimeframe =
    DEFAULT_TIMEFRAMES[fallbackIdea.timeHorizon?.toLowerCase() ?? ""] ?? "1d";

  const fallback: StrategyConfig = {
    strategyId: slugify(fallbackIdea.title) || "synthesized_strategy",
    name: fallbackIdea.title.slice(0, 80),
    description: fallbackIdea.description?.slice(0, 200) ?? "",
    symbol: defaultSymbol,
    timeframe: defaultTimeframe,
    bars: DEFAULT_BARS,
    params: {},
    entryRules: fallbackIdea.entryConditions ?? [],
    exitRules: fallbackIdea.exitConditions ?? [],
    formula: fallbackIdea.mathematicalFormulas,
  };

  // Find STRATEGY_CONFIG = { ... } (greedy match to the closing brace on its
  // own line at column 0, or the next blank line).
  const match = pythonSource.match(
    /STRATEGY_CONFIG\s*=\s*\{([\s\S]*?)\n\}/,
  );
  if (!match) return fallback;

  const dictBody = match[1];
  // Convert Python literals to JSON
  const asJson = dictBody
    .replace(/'/g, '"')
    .replace(/\bTrue\b/g, "true")
    .replace(/\bFalse\b/g, "false")
    .replace(/\bNone\b/g, "null")
    // Python triple-quoted strings → single
    .replace(/"""([\s\S]*?)"""/g, (_, g) => `"${g.replace(/"/g, '\\"').replace(/\n/g, " ")}"`)
    // Trailing commas → none
    .replace(/,\s*([\]}])/g, "$1");

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(`{${asJson}}`);
  } catch {
    return fallback;
  }

  return {
    strategyId:
      typeof parsed.strategyId === "string"
        ? parsed.strategyId
        : fallback.strategyId,
    name: typeof parsed.name === "string" ? parsed.name : fallback.name,
    description:
      typeof parsed.description === "string"
        ? parsed.description
        : fallback.description,
    symbol:
      typeof parsed.symbol === "string" ? parsed.symbol : fallback.symbol,
    timeframe:
      typeof parsed.timeframe === "string"
        ? parsed.timeframe
        : fallback.timeframe,
    bars:
      typeof parsed.bars === "number" ? parsed.bars : fallback.bars,
    params:
      parsed.params && typeof parsed.params === "object"
        ? (parsed.params as Record<string, number>)
        : fallback.params,
    entryRules: Array.isArray(parsed.entryRules)
      ? (parsed.entryRules as string[]).filter((x) => typeof x === "string")
      : fallback.entryRules,
    exitRules: Array.isArray(parsed.exitRules)
      ? (parsed.exitRules as string[]).filter((x) => typeof x === "string")
      : fallback.exitRules,
    formula: fallback.formula,
  };
}

/**
 * Extract just the `signal()` function body — this is what `numpyCode`
 * contains. The slice runs from `def signal(` to the line before the next
 * top-level `def ` (or the end of file if signal is the last function).
 */
function extractSignalFunction(pythonSource: string): string {
  const startIdx = pythonSource.search(/^def\s+signal\s*\(/m);
  if (startIdx === -1) return "";
  // Find the next top-level def or if __name__
  const rest = pythonSource.slice(startIdx);
  const nextDefMatch = rest.slice(1).search(/^def\s+\w+\s*\(/m);
  const nameMatch = rest.search(/^if\s+__name__/m);
  let endIdx = rest.length;
  if (nextDefMatch !== -1) endIdx = Math.min(endIdx, nextDefMatch + 1);
  if (nameMatch !== -1) endIdx = Math.min(endIdx, nameMatch);
  return rest.slice(0, endIdx).trim();
}

function slugify(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "_")
    .slice(0, 40);
}

// ── Main entry point ────────────────────────────────────────────────────────

/**
 * Synthesize a full Python strategy file from an idea.
 *
 * Steps:
 *   1. Build the constrained prompt (executable Python only, no markdown).
 *   2. Call the LLM (Gemini if GEMINI_API_KEY is set, else z-ai fallback).
 *   3. Strip any markdown fences the LLM wrapped the output in.
 *   4. Parse the STRATEGY_CONFIG dict out of the source.
 *   5. Extract the signal() function body for the `numpyCode` slice.
 *
 * Returns the full pythonCode, the numpyCode slice, the strategyJson config,
 * plus metadata (raw response, model used, provider).
 *
 * Throws if the LLM call fails — the caller is expected to catch + return
 * a 502/500 to the client.
 */
export async function synthesizeStrategyCode(
  idea: IdeaForSynthesis,
): Promise<SynthesisResult> {
  const prompt = buildPrompt(idea);

  const result = await callLLM(
    [{ role: "user", content: prompt }],
    {
      pool: "extraction",
      temperature: 0.3,
      maxOutputTokens: 4096,
      timeoutMs: 90_000,
      maxRetries: 2,
    },
  );

  const pythonCode = stripMarkdownFences(result.content);
  const numpyCode = extractSignalFunction(pythonCode);
  const strategyJson = parseStrategyConfig(pythonCode, idea);

  return {
    pythonCode,
    numpyCode,
    strategyJson,
    rawResponse: result.content,
    modelUsed: result.modelUsed,
    provider: result.provider,
  };
}
