import { NextResponse } from "next/server";
import { getFallbackBrief } from "@/lib/hub-data";
import { callLLM } from "@/lib/ai/llm-router";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

interface Body {
  question?: string;
  briefingId?: string;
}

// In-memory store of prior follow-up turns per briefingId, so the LLM gets
// the full conversation context across turns within the session.
const CONVERSATIONS = new Map<string, Array<{ role: "user" | "assistant"; content: string }>>();

// Calls Gemini via the project's llm-router. Falls back gracefully if
// GEMINI_API_KEY isn't set.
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

export async function POST(req: Request) {
  let body: Body = {};
  try {
    body = (await req.json()) as Body;
  } catch {
    /* ignore */
  }

  const question = (body.question ?? "").trim();
  const briefingId = (body.briefingId ?? "default").trim();

  if (!question) {
    return NextResponse.json({ error: "question is required" }, { status: 400 });
  }

  // Load the current brief as context.
  const brief = getFallbackBrief();

  const contextBlob = [
    `REGIME: ${brief.regimeLabel}`,
    `HEADLINE: ${brief.headline}`,
    `SYNTHESIS: ${brief.synthesis}`,
    `BRIEFING: ${brief.briefing}`,
    `PATTERNS: ${(brief.patterns ?? []).map((p: any) => `${p.title} (${(p.confidence * 100).toFixed(0)}%)`).join("; ")}`,
    `SETUPS: ${(brief.setups ?? []).map((s: any) => `${s.pair} ${s.direction} conf ${(s.confidence * 100).toFixed(0)}%`).join("; ")}`,
    `SCENARIOS: ${(brief.scenarios ?? []).map((s: any) => `${s.condition} → ${s.newRegime}`).join("; ")}`,
  ].join("\n");

  // Load prior turns for this briefing
  const prior = CONVERSATIONS.get(briefingId) ?? [];

  const systemPrompt =
    "You are the Quant Hub macro strategist answering a follow-up question about today's AI brief. " +
    "Be specific, cite the brief's numbers, and stay grounded in the data provided. " +
    "If the user asks about something outside the brief's scope, say so plainly. " +
    "Keep answers under 150 words, in plain English with markdown **bold** for key terms.";

  const userPrompt =
    `Today's AI brief context:\n${contextBlob}\n\n` +
    (prior.length > 0
      ? `Prior conversation this session:\n${prior
          .map((t) => `${t.role === "user" ? "User" : "Analyst"}: ${t.content}`)
          .join("\n")}\n\n`
      : "") +
    `Follow-up question: ${question}`;

  const answer = await tryLlm(systemPrompt, userPrompt);

  if (!answer) {
    // Gemini not configured or call failed — return a graceful fallback.
    const fallback =
      `I couldn't reach Gemini to answer that. Based on today's brief: ` +
      `the regime is **${brief.regimeLabel}**, with the key risk being **${brief.scenarios?.[0]?.condition ?? "CPI next week"}**. ` +
      `Primary setups are **${brief.setups?.[0]?.pair} ${brief.setups?.[0]?.direction}** (conf ${((brief.setups?.[0]?.confidence ?? 0) * 100).toFixed(0)}%) and **${brief.setups?.[1]?.pair} ${brief.setups?.[1]?.direction}**. ` +
      `To enable follow-up Q&A, set GEMINI_API_KEY in your .env file.`;
    return NextResponse.json(
      {
        answer: fallback,
        modelUsed: "fallback",
        briefingId,
        note: "Gemini LLM unavailable — set GEMINI_API_KEY in .env to enable.",
      },
      { status: 200 }
    );
  }

  // Persist the turn
  prior.push({ role: "user", content: question });
  prior.push({ role: "assistant", content: answer });
  CONVERSATIONS.set(briefingId, prior.slice(-20)); // cap at 20 turns

  return NextResponse.json({
    answer,
    modelUsed: "gemini",
    briefingId,
    turns: prior.length,
  });
}
