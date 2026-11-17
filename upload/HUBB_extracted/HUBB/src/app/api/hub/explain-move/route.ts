import { NextResponse } from "next/server";
import { callLLM } from "@/lib/ai/llm-router";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

interface Body {
  symbol?: string;
  movePct?: number;
}

// Calls Gemini via the project's llm-router. Falls back gracefully if
// GEMINI_API_KEY isn't set.
async function tryLlm(systemPrompt: string, userPrompt: string): Promise<string | null> {
  try {
    const { content } = await callLLM(
      [{ role: "user", content: userPrompt }],
      { systemInstruction: systemPrompt, pool: "lightweight" }
    );
    return content?.trim() || null;
  } catch {
    return null;
  }
}

export async function POST(req: Request) {
  let body: Body = {};
  try {
    body = (await req.json()) as Body;
  } catch {
    /* ignore */
  }

  const symbol = (body.symbol ?? "").toUpperCase().trim() || "SPX";
  const movePct = typeof body.movePct === "number" ? body.movePct : 0;
  const dir = movePct >= 0 ? "up" : "down";

  const systemPrompt =
    "You are a cross-asset macro analyst explaining why a market moved. " +
    "Give 3-4 concrete, plausible drivers in plain English. Be specific and concise.";

  const userPrompt =
    `The asset ${symbol} moved ${dir} ${Math.abs(movePct).toFixed(2)}% today. ` +
    `List the 3-4 most likely fundamental / flow drivers behind the move, each as a single ` +
    `bolded label followed by one sentence. End with one line "Net read:" summarising the bias. ` +
    `Keep it under 120 words.`;

  const text = await tryLlm(systemPrompt, userPrompt);

  if (!text) {
    // Gemini not configured or call failed — return a graceful fallback.
    const fallback =
      `**${symbol} ${dir} ${Math.abs(movePct).toFixed(2)}%** — likely drivers:\n\n` +
      `1. **Macro flow** — risk-on/off positioning rotating across the asset class.\n` +
      `2. **Rate-path repricing** — moves in real yields and the dollar index feed the tape.\n` +
      `3. **Positioning unwind** — crowded positioning being squeezed against the prior trend.\n\n` +
      `**Net read:** treat the move as flow-driven; wait for a clean retest before adding risk.\n\n` +
      `_To enable AI explain-a-move, set GEMINI_API_KEY in your .env file._`;
    return NextResponse.json(
      {
        symbol,
        movePct,
        explanation: fallback,
        source: "fallback",
        note: "Gemini LLM unavailable — set GEMINI_API_KEY in .env to enable.",
      },
      { status: 200 }
    );
  }

  return NextResponse.json({ symbol, movePct, explanation: text, source: "gemini" });
}
