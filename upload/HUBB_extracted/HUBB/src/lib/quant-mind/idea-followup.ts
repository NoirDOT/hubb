// ─── Idea follow-up conversation runner ─────────────────────────────────────
//
// Mirrors the AI Briefing follow-up pattern (src/lib/quant-macro/ai-briefing.ts
// → runFollowup / buildFollowupSystemPrompt). The idea here is to let a user
// ask a Quant Mind trading idea follow-up questions like:
//
//   • "Why did this backtest fail?"
//   • "What params should I tweak?"
//   • "Generate a variant for crypto"
//   • "What's the main risk?"
//
// The assistant gets a system-prompt context block describing:
//   • The idea itself (title, type, confidence, entry/exit conditions, key
//     indicators, risk considerations, asset classes, complexity, time horizon)
//   • The latest backtest (verdict, headline metrics, translator match notes,
//     the matched strategy, the engine's pass/fail reason)
//
// History is persisted as a JSON column on QmIdea (followupsJson). The route
// (src/app/api/quant-mind/ideas/[id]/followup/route.ts) owns the persistence;
// this module owns the LLM call.
//
// Tolerant of missing Gemini key — if callGemini() throws
// "GEMINI_API_KEY is not set", we return a stub reply so the UI shows something
// useful instead of a 500.
//
// History is capped to last 6 turns to keep token budget reasonable.

import { callLLM } from "@/lib/ai/llm-router";
import type { GeminiMessage } from "@/lib/quant-mind/gemini-client";
import type { QmTradingIdea } from "@/types/quant-mind";
import type { BacktestRow } from "@/lib/quant-mind/idea-backtest-persist";

// ─── Types ──────────────────────────────────────────────────────────────────

export interface IdeaFollowupTurn {
  role: "user" | "assistant";
  content: string;
  createdAt: number; // epoch ms
  context?: {
    latestBacktestId?: string;
    latestBacktestVerdict?: string;
  };
}

export interface IdeaFollowupResult {
  reply: string;
  contextUsed: {
    ideaId: string;
    backtestId?: string;
  };
}

// Cap history at the last N turns so the request stays under Gemini's
// 32k-token input budget. 6 turns = ~3 user + 3 assistant pairs.
const MAX_HISTORY_TURNS = 6;

const SYSTEM_PROMPT =
  "You are a quant strategy analyst. Answer the user's question about this " +
  "trading idea. Reference specific metrics from the backtest if relevant. " +
  "Be concise and actionable.";

// ─── Context builder ────────────────────────────────────────────────────────

/**
 * Build a markdown-formatted context block describing the idea AND (optionally)
 * the latest backtest result. This becomes the first "user" turn in the Gemini
 * conversation, followed by a synthetic model acknowledgement, then the prior
 * history, then the new user question.
 *
 * Kept separate from runIdeaFollowup() so the route can call it for preview /
 * debugging if needed.
 */
export function buildIdeaContext(
  idea: QmTradingIdea,
  latestBacktest?: BacktestRow | null
): string {
  const lines: string[] = [];

  lines.push(`# IDEA CONTEXT`);
  lines.push("");
  lines.push(`**Title:** ${idea.title}`);
  lines.push(`**Type:** ${idea.idea_type}`);
  lines.push(`**Confidence:** ${((idea.confidence ?? 0) * 100).toFixed(0)}%`);
  lines.push(`**Complexity:** ${idea.complexity}`);
  lines.push(`**Time horizon:** ${idea.time_horizon}`);
  lines.push(
    `**Asset classes:** ${(idea.asset_classes ?? []).join(", ") || "(none)"}`
  );

  if (idea.description) {
    lines.push("");
    lines.push(`## Description`);
    lines.push(idea.description);
  }

  if (idea.entry_conditions?.length) {
    lines.push("");
    lines.push(`## Entry conditions`);
    (Array.isArray(idea.entry_conditions) ? idea.entry_conditions : [idea.entry_conditions]).forEach((c) => lines.push(`- ${c}`));
  }
  if (idea.exit_conditions?.length) {
    lines.push("");
    lines.push(`## Exit conditions`);
    (Array.isArray(idea.exit_conditions) ? idea.exit_conditions : [idea.exit_conditions]).forEach((c) => lines.push(`- ${c}`));
  }
  if (idea.key_indicators?.length) {
    lines.push("");
    lines.push(`## Key indicators`);
    (Array.isArray(idea.key_indicators) ? idea.key_indicators : [idea.key_indicators]).forEach((c) => lines.push(`- ${c}`));
  }
  if (idea.risk_considerations?.length) {
    lines.push("");
    lines.push(`## Risk considerations`);
    (Array.isArray(idea.risk_considerations) ? idea.risk_considerations : [idea.risk_considerations]).forEach((c) => lines.push(`- ${c}`));
  }

  // Latest backtest — this is the key part for "why did this fail" questions.
  if (latestBacktest) {
    const m = (latestBacktest.result as any)?.metrics;
    lines.push("");
    lines.push(`# LATEST BACKTEST`);
    lines.push(`**Backtest id:** ${latestBacktest.id}`);
    lines.push(`**Verdict:** ${latestBacktest.verdict}`);
    lines.push(`**Verdict reason:** ${latestBacktest.verdictReason || "(none)"}`);
    lines.push(
      `**Matched strategy:** ${latestBacktest.matchedStrategy} ` +
        `(${(latestBacktest.matchConfidence * 100).toFixed(0)}% confidence)`
    );
    lines.push(`**Translator notes:** ${latestBacktest.matchNotes || "(none)"}`);
    lines.push(`**Data source:** ${latestBacktest.dataSource}`);
    lines.push(`**Engine ms:** ${latestBacktest.engineMs}`);
    if (latestBacktest.errorMessage) {
      lines.push(`**Engine error:** ${latestBacktest.errorMessage}`);
    }

    if (m) {
      lines.push("");
      lines.push(`## Metrics`);
      lines.push(`- Total return: ${m.totalReturn?.toFixed?.(2) ?? "—"}%`);
      lines.push(`- Sharpe ratio: ${m.sharpeRatio?.toFixed?.(2) ?? "—"}`);
      lines.push(`- Max drawdown: ${((m.maxDrawdown ?? 0) * 100).toFixed(1)}%`);
      lines.push(`- Win rate: ${((m.winRate ?? 0) * 100).toFixed(0)}%`);
      lines.push(`- Profit factor: ${m.profitFactor?.toFixed?.(2) ?? "—"}`);
      lines.push(`- Total trades: ${m.totalTrades ?? "—"}`);
      lines.push(`- Expectancy: ${m.expectancy?.toFixed?.(2) ?? "—"}`);
      lines.push(`- Annualized vol: ${((m.annualizedVolatility ?? 0) * 100).toFixed(1)}%`);
    }

    // The translated config (symbol / timeframe / params) so the assistant
    // can answer "what params should I tweak".
    const cfg = (latestBacktest.config ?? {}) as Record<string, any>;
    if (cfg && typeof cfg === "object" && Object.keys(cfg).length > 0) {
      lines.push("");
      lines.push(`## Translated config`);
      lines.push(`- Symbol: ${cfg.symbol ?? "—"}`);
      lines.push(`- Timeframe: ${cfg.timeframe ?? "—"}`);
      lines.push(`- Start: ${cfg.startDate ?? "—"}`);
      lines.push(`- End: ${cfg.endDate ?? "—"}`);
      lines.push(`- Initial capital: ${cfg.initialCapital ?? "—"}`);
      lines.push(`- Position size %: ${cfg.positionSizePct ?? "—"}`);
      lines.push(`- Stop loss %: ${cfg.stopLossPct ?? "—"}`);
      if (cfg.strategyParams && typeof cfg.strategyParams === "object") {
        const params = Object.entries(cfg.strategyParams)
          .map(([k, v]) => `${k}=${v}`)
          .join(", ");
        lines.push(`- Strategy params: ${params || "(none)"}`);
      }
    }
  } else {
    lines.push("");
    lines.push(`# LATEST BACKTEST`);
    lines.push(`(No backtest has been run for this idea yet.)`);
  }

  return lines.join("\n");
}

// ─── Follow-up runner ───────────────────────────────────────────────────────

/**
 * Run a single follow-up turn against Gemini.
 *
 * - Builds the system instruction from SYSTEM_PROMPT.
 * - Sends the idea context as the first user turn (followed by a synthetic
 *   model ack so the conversation starts naturally).
 * - Replays the last MAX_HISTORY_TURNS prior turns.
 * - Appends the new user message.
 * - Returns the assistant reply + the context that was used (so the route can
 *   persist { latestBacktestId, latestBacktestVerdict } on the user turn).
 *
 * Tolerant of missing Gemini key — returns a stub reply instead of throwing.
 */
export async function runIdeaFollowup(
  idea: QmTradingIdea,
  userMessage: string,
  history: IdeaFollowupTurn[],
  latestBacktest?: BacktestRow | null
): Promise<IdeaFollowupResult> {
  const contextBlock = buildIdeaContext(idea, latestBacktest);

  // Cap history to the last N turns to stay under token budget.
  const trimmedHistory = history.slice(-MAX_HISTORY_TURNS);

  const messages: GeminiMessage[] = [
    // First user turn = the idea context block.
    { role: "user", content: contextBlock },
    // Synthetic assistant ack so Gemini accepts the conversation shape.
    {
      role: "model",
      content:
        "Understood. I have the full idea context and the latest backtest. " +
        "What's your question?",
    },
  ];

  // Replay prior turns (user/model alternation).
  for (const turn of trimmedHistory) {
    messages.push({
      role: turn.role === "user" ? "user" : "model",
      content: turn.content,
    });
  }

  // New user message.
  messages.push({ role: "user", content: userMessage });

  try {
    const { content } = await callLLM(messages, {
      pool: "extraction",
      temperature: 0.5,
      maxOutputTokens: 2048,
      systemInstruction: SYSTEM_PROMPT,
    });
    return {
      reply: content || "(assistant returned empty reply)",
      contextUsed: {
        ideaId: idea.id,
        backtestId: latestBacktest?.id,
      },
    };
  } catch (e: unknown) {
    const msg = String((e instanceof Error ? e.message : String(e)) ?? "");
    // Tolerant of missing API key — don't 500.
    if (msg.includes("GEMINI_API_KEY is not set")) {
      return {
        reply:
          "I can't reach Gemini right now — `GEMINI_API_KEY` is not set in " +
          "the server `.env` file. Once you add a key " +
          "(https://aistudio.google.com/app/apikey) and restart the dev " +
          "server, I'll be able to answer your question.\n\n" +
          "In the meantime, here's the idea context I'd be working with:\n\n" +
          contextBlock,
        contextUsed: {
          ideaId: idea.id,
          backtestId: latestBacktest?.id,
        },
      };
    }
    // Any other error — rethrow so the route can decide whether to 500.
    throw e;
  }
}

// ─── Persistence helpers (used by the route) ────────────────────────────────

/**
 * Parse the raw followupsJson column (string | null) into a typed array.
 * Defensive: if the column is null / empty / unparseable / not an array,
 * returns []. Never throws.
 */
export function parseIdeaFollowups(raw: string | null | undefined): IdeaFollowupTurn[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // Coerce each entry to the expected shape — be permissive about
    // createdAt being either epoch ms or an ISO string.
    return parsed
      .filter((t: any) => t && typeof t === "object")
      .map((t: any) => {
        const role: "user" | "assistant" =
          t.role === "assistant" ? "assistant" : "user";
        const content = String(t.content ?? "");
        let createdAt: number;
        if (typeof t.createdAt === "number") {
          createdAt = t.createdAt;
        } else if (typeof t.createdAt === "string") {
          const ms = Date.parse(t.createdAt);
          createdAt = Number.isFinite(ms) ? ms : Date.now();
        } else {
          createdAt = Date.now();
        }
        const context =
          t.context && typeof t.context === "object" ? t.context : undefined;
        return { role, content, createdAt, context };
      })
      .filter((t) => t.content.length > 0);
  } catch {
    return [];
  }
}
