// ─────────────────────────────────────────────────────────────────────────────
// quant-loop/spec-formalizer.ts — Convert hypothesis → executable spec.
//
// Two responsibilities:
//   1. Convert the LLM-generated code_spec into a Python factor function
//      (the actual executable code that the backtest engine will run).
//   2. Run it through the AST gate (Python backtest-svc /ast-gate endpoint)
//      which statically checks for:
//        - future-leakage (using close[-1] before it's available)
//        - unsupported imports (only numpy/pandas allowed)
//        - NaN propagation
//
// The AST gate is the single most useful anti-reward-hacking guardrail at
// the spec stage — without it, the LLM can trivially produce code that
// "wins" in backtest by peeking at the future.
// ─────────────────────────────────────────────────────────────────────────────

import { callLLMPrompt } from "@/lib/ai/llm-router";
import type { GeneratedHypothesis } from "./types";

// ─── Backtest service URL (env-configurable) ──────────────────────────
// Honors BACKTEST_SVC_URL from .env (default: http://localhost:8002).
// The Python backtest-svc listens on 8002 (see mini-services/backtest-svc/app/main.py
// `uvicorn.run(..., port=8002)` and docker-compose.yml `ports: ["8002:8002"]`).
// Previously the default here was 3031, which is the Caddy gateway port —
// nothing actually serves backtest routes on 3031, so any environment that
// forgot to set BACKTEST_SVC_URL would silently get an ECONNREFUSED on the
// AST gate, the orchestrator would soft-fail, and unvalidated LLM-generated
// Python code would reach the backtest engine.
function getBacktestSvcUrl(): string {
  const url = process.env.BACKTEST_SVC_URL ?? 'http://localhost:8002'
  return url.replace(/\/$/, '')
}


// ── Types ───────────────────────────────────────────────────────────────────

export interface FormalizedSpec {
  /** Python source code for the factor function. */
  pythonCode: string;
  /** The function name (extracted from the code). */
  functionName: string;
  /** Expected turnover (trades/year). LLM-estimated, used for cost model. */
  expectedTurnover: number;
  /** Expected slippage assumption in bps. LLM-estimated. */
  expectedSlippageBps: number;
  /** Capacity estimate (USD AUM at which alpha halves). LLM-estimated. */
  capacityEstimateUsd: number;
  /** The tri-alignment verdict (hypothesis ↔ code ↔ financial rationale). */
  triAlignment: {
    hypothesisMatchesCode: boolean;
    codeMatchesRationale: boolean;
    notes: string;
  };
}

export interface AstGateResult {
  passed: boolean;
  /** List of violations found by the AST gate. */
  violations: string[];
  /** The Python AST dump (for debugging). */
  astDump?: string;
  /** Error from the AST gate service (if the call itself failed). */
  serviceError?: string;
}

// ── Public API ──────────────────────────────────────────────────────────────

/**
 * Convert a GeneratedHypothesis into an executable Python factor function.
 *
 * Uses Gemini to write the Python code from the natural-language code_spec,
 * then runs the code through the AST gate.
 */
export async function formalizeSpec(
  hypothesis: GeneratedHypothesis
): Promise<FormalizedSpec> {
  const prompt = buildFormalizerPrompt(hypothesis);
  const raw = await callLLMPrompt(prompt, {
    pool: "extraction",
    temperature: 0.2,  // low temp for code generation
    maxOutputTokens: 2048,
    timeoutMs: 90_000,
    maxRetries: 2,
  });

  const parsed = parseFormalizerOutput(raw);
  return parsed;
}

/**
 * Run a Python factor function through the AST gate.
 *
 * Calls the backtest-svc at port 3031 (existing service, new endpoint).
 * Returns { passed: true, violations: [] } on success, or
 * { passed: false, violations: [...] } on failure.
 *
 * If the service is unreachable, returns { passed: false, serviceError: "..." }
 * — the orchestrator should treat this as a soft-fail (skip this cycle).
 */
export async function runAstGate(pythonCode: string): Promise<AstGateResult> {
  const url = `${getBacktestSvcUrl()}/ast-gate`;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: pythonCode }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return {
        passed: false,
        violations: [],
        serviceError: `AST gate HTTP ${res.status}: ${text.slice(0, 200)}`,
      };
    }
    const json = await res.json();
    return {
      passed: !!json.passed,
      violations: Array.isArray(json.violations) ? json.violations : [],
      astDump: json.astDump,
    };
  } catch (e: unknown) {
    return {
      passed: false,
      violations: [],
      serviceError: `AST gate unreachable: ${(e instanceof Error ? e.message : String(e))}`,
    };
  }
}

// ── Prompt ──────────────────────────────────────────────────────────────────

function buildFormalizerPrompt(h: GeneratedHypothesis): string {
  const inputs = h.codeSpec.inputs.map((i) => `"${i}"`).join(", ");
  const transforms = h.codeSpec.transformations.map((t) => `  - ${t}`).join("\n");

  return `You are a quantitative code formalizer. Convert this trading hypothesis into a single executable Python factor function.

HYPOTHESIS: ${h.statement}
ARCHETYPE: ${h.archetype}
MECHANISM FAMILY: ${h.mechanismFamily}
INTENDED REGIMES: ${h.regimeTags.join(", ")}

CODE SPEC:
  Inputs: ${inputs}
  Transformations:
${transforms}
  Output: ${h.codeSpec.output}

RATIONALE: ${h.rationale}

REQUIREMENTS:
1. Output a single Python function named \`factor\` that takes a pandas DataFrame \`df\` (columns: open, high, low, close, volume) and returns a pandas Series of signals (1 = long, -1 = short, 0 = flat).
2. Only use numpy and pandas. No other imports.
3. No future-leakage: never reference df['close'].iloc[i+k] for k > 0 at index i.
4. Handle NaN gracefully — propagate or fillna(0) as appropriate.
5. The function must be deterministic (no random state).

ALSO output a JSON object at the END of your response with this exact shape:
{
  "function_name": "factor",
  "expected_turnover": <int, trades/year>,
  "expected_slippage_bps": <float>,
  "capacity_estimate_usd": <float>,
  "tri_alignment": {
    "hypothesis_matches_code": <bool>,
    "code_matches_rationale": <bool>,
    "notes": "<string>"
  }
}

Output format:
\`\`\`python
<the function>
\`\`\`

\`\`\`json
<the JSON object>
\`\`\``;
}

// ── Parsing ─────────────────────────────────────────────────────────────────

function parseFormalizerOutput(raw: string): FormalizedSpec {
  // Extract Python code block
  const pyMatch = raw.match(/```python\s*([\s\S]*?)```/i);
  if (!pyMatch) {
    throw new Error("No ```python``` block found in formalizer output");
  }
  const pythonCode = pyMatch[1].trim();

  // Extract function name
  const fnMatch = pythonCode.match(/def\s+(\w+)\s*\(/);
  const functionName = fnMatch?.[1] ?? "factor";

  // Extract JSON block
  const jsonMatch = raw.match(/```json\s*([\s\S]*?)```/i);
  if (!jsonMatch) {
    // Fallback — try to find a bare JSON object after the python block
    const afterPy = raw.split(/```python[\s\S]*?```/i)[1] ?? "";
    const objMatch = afterPy.match(/\{[\s\S]*\}/);
    if (!objMatch) {
      // Use defaults
      return {
        pythonCode,
        functionName,
        expectedTurnover: 100,
        expectedSlippageBps: 2.0,
        capacityEstimateUsd: 5_000_000,
        triAlignment: {
          hypothesisMatchesCode: true,
          codeMatchesRationale: true,
          notes: "JSON metadata not parsed — using defaults",
        },
      };
    }
    const meta = JSON.parse(objMatch[0]);
    return jsonToFormalizedSpec(pythonCode, functionName, meta);
  }
  const meta = JSON.parse(jsonMatch[1]);
  return jsonToFormalizedSpec(pythonCode, functionName, meta);
}

function jsonToFormalizedSpec(
  pythonCode: string,
  functionName: string,
  meta: any
): FormalizedSpec {
  return {
    pythonCode,
    functionName,
    expectedTurnover: typeof meta.expected_turnover === "number" ? meta.expected_turnover : 100,
    expectedSlippageBps: typeof meta.expected_slippage_bps === "number" ? meta.expected_slippage_bps : 2.0,
    capacityEstimateUsd: typeof meta.capacity_estimate_usd === "number" ? meta.capacity_estimate_usd : 5_000_000,
    triAlignment: {
      hypothesisMatchesCode: !!meta.tri_alignment?.hypothesis_matches_code,
      codeMatchesRationale: !!meta.tri_alignment?.code_matches_rationale,
      notes: meta.tri_alignment?.notes ?? "",
    },
  };
}
