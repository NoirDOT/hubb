import { NextResponse } from "next/server";
import { getFallbackBrief, getMacroData, getFractalSnapshot } from "@/lib/hub-data";
import { callLLM } from "@/lib/ai/llm-router";
import type { AiBrief } from "@/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// In-memory cache so repeat loads are instant (TTL 10 min).
let cached: { brief: AiBrief; at: number } | null = null;
const CACHE_TTL = 10 * 60_000;

// Calls Gemini via the project's llm-router (your Gemini-only setup).
// If the router isn't configured (no GEMINI_API_KEY) it throws → we fall
// back to the static brief.
async function tryLlm(systemPrompt: string, userPrompt: string): Promise<string | null> {
  try {
    const { content } = await callLLM(
      [{ role: "user", content: userPrompt }],
      { systemInstruction: systemPrompt, pool: "extraction" }
    );
    return content?.trim() || null;
  } catch {
    return null;
  }
}

export async function GET() {
  // Return cached brief if fresh.
  if (cached && Date.now() - cached.at < CACHE_TTL) {
    return NextResponse.json({ items: [cached.brief], _source: "cache" });
  }

  const macro = getMacroData();
  const fractal = getFractalSnapshot();

  const assetSummary = fractal.assets
    .slice(0, 8)
    .map(
      (a) =>
        `${a.asset}: bull=${a.current_bull_prob_pct}% regime=${a.regime} kelly=${a.dynamic_kelly_pct}%`
    )
    .join("; ");

  const systemPrompt =
    "You are the Quant Hub macro strategist. You write a tight, investment-grade daily market brief " +
    "in plain English for a discretionary + systematic trader. Be specific, cite the numbers, and " +
    "end with a one-line net stance. Never give personalised financial advice.";

  const userPrompt =
    `Write today's market brief. Macro snapshot:\n` +
    `- Regime: ${macro.regime} (${macro.risk_profile})\n` +
    `- VIX: ${macro.vix} · SPX ${(macro.spx_change_pct ?? 0) >= 0 ? "+" : ""}${macro.spx_change_pct}% · ` +
    `GOLD ${(macro.gold_change_pct ?? 0) >= 0 ? "+" : ""}${macro.gold_change_pct}% · DXY ${(macro.dxy_change_pct ?? 0) >= 0 ? "+" : ""}${macro.dxy_change_pct}%\n` +
    `- 10Y yield: ${macro.tenyr_yield}%\n` +
    `- Best pairs today: ${(macro.best_pairs as string[] | undefined)?.join(", ") ?? ""}\n` +
    `- Per-asset Markov regimes (90d EM-fit): ${assetSummary}\n` +
    `- VIX regime: ${fractal.vix_regime?.regime} · Santa filter ${fractal.vix_regime?.santa_filter_pass ? "PASS" : "FAIL"}\n\n` +
    `Respond with 3 short paragraphs: (1) the regime call and headline in one sentence, ` +
    `(2) what's working vs failing cross-asset, (3) the principal risk into next week and the net stance. ` +
    `Use markdown **bold** for key terms. Keep it under 180 words.`;

  const text = await tryLlm(systemPrompt, userPrompt);

  if (!text) {
    // Gemini not configured or call failed — use the fallback brief.
    const brief = getFallbackBrief();
    cached = { brief, at: Date.now() };
    return NextResponse.json(
      { items: [brief], _source: "fallback", note: "Gemini LLM unavailable — using static brief. Set GEMINI_API_KEY in .env to enable." },
      { status: 200 }
    );
  }

  const brief: AiBrief = {
    ...getFallbackBrief(),
    id: "ai-" + Date.now(),
    createdAt: new Date().toISOString(),
    briefing: text,
    dataSource: "gemini-macro-lens",
  };

  cached = { brief, at: Date.now() };
  return NextResponse.json({ items: [brief], _source: "gemini" });
}
