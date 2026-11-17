import { NextResponse } from "next/server";
import { callLLM } from "@/lib/ai/llm-router";
import { notify } from "@/lib/quant-mind/notifications";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";

// Always run dynamically — this endpoint invokes a live LLM (Gemini direct).
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const SYSTEM_PROMPT = `You are a senior quantitative trading researcher. Your task is to analyze a financial/trading article and extract specific, backtestable trading ideas from it.

Return ONLY a JSON array. Each idea object must have these exact fields:
- title: concise description (string)
- description: detailed explanation of the strategy/idea (string)
- idea_type: one of ["strategy_hypothesis", "market_anomaly", "factor_signal", "risk_model", "execution_algo", "market_structure", "general_insight"]
- confidence: 0.0-1.0 score (number)
- complexity: "low" | "medium" | "high"
- time_horizon: "intraday" | "swing" | "position"
- asset_classes: array of "forex" | "equities" | "crypto" | "commodities" | "bonds"
- key_indicators: array of strings (e.g. ["RSI", "VWAP"])
- entry_conditions: array of specific entry conditions (strings)
- exit_conditions: array of exit conditions (strings)
- risk_considerations: array of risk factors (strings)

Rules:
- Only extract ideas that are SPECIFIC ENOUGH to be backtested.
- If no clear trading ideas exist in the article, return an empty array [].
- Do NOT include commentary, markdown, or text outside the JSON array.
- Quote concrete numbers (win rate, R-multiple, Sharpe, sample size) when present.`;

export async function POST(req: Request) {
  // ── Auth gate (no-op when auth disabled) ────────────────────────────────
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }

  // ── Rate limit: 10/min per IP (LLM call per article) ───────────────────
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anonymous";
  const rl = rateLimit(`post:extract-ideas:${ip}`, 10);
  if (!rl.ok) {
    return NextResponse.json(
      { error: "Rate limit exceeded. Retry shortly." },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) },
      }
    );
  }

  try {
    const body = (await req.json().catch(() => ({}))) as {
      title?: string;
      source_name?: string;
      content_text?: string;
      article_id?: string;
    };

    if (!body.content_text || body.content_text.trim().length < 50) {
      return NextResponse.json(
        { error: "content_text (min 50 chars) is required" },
        { status: 400 }
      );
    }

    const userPrompt = `Analyze this trading/finance article and extract specific, backtestable trading ideas.

Title: ${body.title || "(untitled)"}
Source: ${body.source_name || "unknown"}

Content:
${body.content_text.slice(0, 6000)}

Return the JSON array of trading ideas now.`;

    const { content: raw, modelUsed } = await callLLM(
      [{ role: "user", content: userPrompt }],
      {
        pool: "extraction",
        temperature: 0.3,
        maxOutputTokens: 4096,
        systemInstruction: SYSTEM_PROMPT,
      }
    );

    // Try to extract a JSON array from the response
    let ideas: any[] = [];
    try {
      // Find the first '[' and last ']' to handle markdown code fences
      const start = raw.indexOf("[");
      const end = raw.lastIndexOf("]");
      if (start !== -1 && end !== -1 && end > start) {
        ideas = JSON.parse(raw.slice(start, end + 1));
      } else {
        ideas = JSON.parse(raw);
      }
    } catch {
      ideas = [];
    }

    if (!Array.isArray(ideas)) ideas = [];

    // ── In-app notification: extraction succeeded (even if 0 ideas) ───────
    // Useful for the user to see "I ran extraction on article X and got N
    // ideas back" in the bell dropdown. entityId is the article id IF the
    // caller supplied one (the UI's manual extractor doesn't, but the
    // extract-all pipeline could). Wrapped in try/catch so a notification
    // failure never breaks the extraction response.
    try {
      const articleTitle = body.title?.trim() || "(untitled)";
      await notify({
        type: "idea",
        title: `${ideas.length} ideas extracted`,
        message: `From: ${articleTitle}`,
        entityType: "article",
        entityId: body.article_id,
      });
    } catch {
      /* swallow — see comment above */
    }

    return NextResponse.json({
      ideas,
      _source: "llm",
      model: modelUsed,
      count: ideas.length,
    });
  } catch (e: unknown) {
    // If every model is exhausted (acquire throws) or the call failed for
    // another reason, surface a 503 so the client can fall back to the
    // regex extractor (or retry after UTC rollover).
    const msg = (e as any)?.message || String(e ?? "LLM extraction failed");
    const isExhausted = /exhausted their daily RPD budget/i.test(msg);
    return NextResponse.json(
      {
        error: msg,
        ideas: [],
        ...(isExhausted ? { exhausted: true } : {}),
      },
      { status: isExhausted ? 503 : 500 }
    );
  }
}
