import { NextResponse } from "next/server";
import {
  runFractalBriefing,
  validateFractalSnapshot,
  extractFractalInputs,
  type FractalSnapshot,
  type FractalBriefingResult,
} from "@/lib/quant-macro/fractal-briefing";
import { getMacroSnapshot } from "@/lib/quant-macro/persist";
import { rateLimit } from "@/lib/rate-limit";

// Always run dynamically — this endpoint invokes a live LLM (Gemini direct).
export const dynamic = "force-dynamic";
// Allow up to 60s for the single-pass LLM briefing.
export const maxDuration = 60;

// GET /api/quant-macro/fractal-brief
//
// Fetches the latest fractal regime snapshot + the latest macro snapshot,
// passes both to runFractalBriefing() (which calls Gemini), and returns the
// analyst brief as italic Fraunces text in the redesigned FractalMethodology
// component. Replaces the previous price-dashboard rendering.
//
// On the sandbox without GEMINI_API_KEY, returns a 503 + a hint message so
// the UI shows "Set GEMINI_API_KEY" instead of the brief. The inputs
// snapshot (asset count, VIX regime, Σ Kelly, top bull/bear) IS still
// computed + returned so the UI can show the VIX regime value + Σ Kelly
// context alongside the hint message.
//
// Rate-limited to 5/min per IP (single-pass LLM briefing, ~5-15s each).
export async function GET() {
  // ── Rate limit ──────────────────────────────────────────────────────────
  const rl = rateLimit(`get:fractal-brief:anonymous`, 5);
  if (!rl.ok) {
    return NextResponse.json(
      { error: "Rate limit exceeded. Retry shortly." },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) },
      }
    );
  }

  // Hoisted outside the try block so the catch block can re-use them to
  // build the inputs snapshot on the no-key path. They start as null and
  // get populated as the try block progresses.
  let fractal: FractalSnapshot | null = null;
  let macro: Awaited<ReturnType<typeof getMacroSnapshot>> = null;
  // inputsSnapshot — populated before the LLM call so it's available even
  // when GEMINI_API_KEY isn't set (no-key 503 path). The UI uses these to
  // render the VIX regime value + Σ Kelly context alongside the
  // "Set GEMINI_API_KEY" hint message.
  let inputsSnapshot: FractalBriefingResult["inputs"] | null = null;

  try {
    // ── Fetch the fractal snapshot ───────────────────────────────────────
    const fractalRes = await fetch(
      `http://localhost:3000/api/fractal/regimes`,
      { cache: "no-store" }
    ).catch(() => null);
    if (!fractalRes || !fractalRes.ok) {
      return NextResponse.json(
        {
          error:
            "Fractal snapshot unavailable — the fractal regimes endpoint returned an error. " +
            "Run the fractal pipeline first.",
          brief: "",
          modelUsed: "",
          generatedAt: new Date().toISOString(),
          inputs: null,
        },
        { status: 503 }
      );
    }
    fractal = (await fractalRes.json()) as FractalSnapshot;

    const validationErr = validateFractalSnapshot(fractal);
    if (validationErr) {
      return NextResponse.json(
        { error: validationErr, brief: "", modelUsed: "", generatedAt: new Date().toISOString(), inputs: null },
        { status: 503 }
      );
    }

    // ── Fetch the macro snapshot (best-effort — fractal brief can run without it) ──
    macro = await getMacroSnapshot();

    // ── Compute the inputs snapshot NOW (before the LLM call) so the
    //    catch block can return them even when the brief itself can't be
    //    generated.
    inputsSnapshot = extractFractalInputs(fractal, macro);

    // ── Run the LLM brief ────────────────────────────────────────────────
    // Throws immediately if GEMINI_API_KEY is not set (llm-router policy).
    const result = await runFractalBriefing({ fractal, macro });

    return NextResponse.json({
      brief: result.brief,
      modelUsed: result.modelUsed,
      generatedAt: result.generatedAt,
      totalTokens: result.totalTokens,
      inputs: result.inputs,
      _source: "live",
    });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : "Fractal brief generation failed";
    // Distinguish the "no GEMINI_API_KEY" case so the UI shows the right hint.
    const isNoKey = /GEMINI_API_KEY/i.test(msg);

    return NextResponse.json(
      {
        error: isNoKey
          ? "Set GEMINI_API_KEY in .env to generate the fractal investment brief. " +
            "The brief will analyze current Markov regime probabilities + Kelly sizing + macro backdrop and produce an analyst note on the fractal positioning."
          : msg,
        brief: "",
        modelUsed: "",
        generatedAt: new Date().toISOString(),
        // Re-use the inputs snapshot computed before the throw (if any).
        // This lets the UI show the VIX regime value + Σ Kelly + top
        // bull/bear context alongside the "Set GEMINI_API_KEY" hint — even
        // when the brief itself can't be generated.
        inputs: inputsSnapshot,
        _source: isNoKey ? "no-key" : "error",
      },
      { status: isNoKey ? 503 : 500 }
    );
  }
}
