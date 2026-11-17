// Gemini ONLY — no z-ai, no fallback
import { callGemini, type GeminiMessage, type GeminiCallOptions } from "@/lib/quant-mind/gemini-client";
export type LLMProvider = "gemini";
export interface LLMCallOptions extends Omit<GeminiCallOptions, "onUsage" | "pool"> { pool?: "chat" | "extraction" | "lightweight"; }
export interface LLMResult { content: string; provider: LLMProvider; modelUsed: string; }
export async function callLLM(messages: GeminiMessage[], options: LLMCallOptions = {}): Promise<LLMResult> {
  if (!process.env.GEMINI_API_KEY) throw new Error("GEMINI_API_KEY is not set. Add it to .env");
  const pool = options.pool ?? "extraction";
  const { content, modelUsed } = await callGemini(messages, { temperature: options.temperature, maxOutputTokens: options.maxOutputTokens, timeoutMs: options.timeoutMs, maxRetries: options.maxRetries, systemInstruction: options.systemInstruction, pool });
  if (!content || content.trim().length === 0) throw new Error("Gemini returned empty (model=" + modelUsed + ")");
  return { content, provider: "gemini", modelUsed };
}
export async function callLLMPrompt(prompt: string, options?: LLMCallOptions): Promise<string> {
  const { content } = await callLLM([{ role: "user", content: prompt }], options);
  return content;
}
