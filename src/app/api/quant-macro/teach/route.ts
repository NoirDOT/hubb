import { NextResponse } from "next/server";
import { callLLMPrompt } from "@/lib/ai/llm-router";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const topic = String(body?.topic ?? "").trim();
    if (!topic) {
      return NextResponse.json({ error: "topic is required" }, { status: 400 });
    }
    const context = String(body?.context ?? "").trim();
    const prompt = `You are a macro trading teacher. Explain the following in plain English for a retail trader. Use short sentences. No jargon without explanation. Keep it under 200 words.

Topic: ${topic}
${context ? `Context: ${context}` : ""}

Explain what it is, why it matters for trading, and what to watch.`;
    const text = await callLLMPrompt(prompt, { pool: "lightweight", maxOutputTokens: 300 });
    return NextResponse.json({ text, _source: "live" });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: (e instanceof Error ? e.message : "Failed to generate explanation") },
      { status: 500 }
    );
  }
}
