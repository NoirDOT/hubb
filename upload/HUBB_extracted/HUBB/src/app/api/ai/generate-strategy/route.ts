/**
 * AI Strategy Generator — LLM-powered with TS template fallback.
 *
 * Uses the unified LLM router (src/lib/ai/llm-router.ts) to generate a
 * structured strategy via Gemini (chat pool) or z-ai-web-dev-sdk fallback.
 * The LLM is asked to return strict JSON matching the response shape; if it
 * fails or returns malformed JSON, we fall back to the local template-matching
 * logic so the endpoint never hard-fails.
 */
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextRequest, NextResponse } from 'next/server';
import { callLLM } from '@/lib/ai/llm-router';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

interface StrategyResult {
  strategy_id: string;
  name: string;
  category: string;
  code: string;
  params: Record<string, number>;
  confidence: number;
  template_matched: string;
  description: string;
  warnings: string[];
}

/** Local template fallback (used when the LLM is unavailable or returns bad JSON). */
function templateFallback(description: string): StrategyResult {
  const lower = description.toLowerCase();
  let template = 'mean_reversion';
  let confidence = 0.5;

  if (/mean revert|oversold|overbought|reversion|pullback/.test(lower)) {
    template = 'mean_reversion';
    confidence = 0.85;
  } else if (/trend|follow|momentum|directional|riding/.test(lower)) {
    template = 'trend_following';
    confidence = 0.85;
  } else if (/breakout|break out|new high|range|channel/.test(lower)) {
    template = 'breakout';
    confidence = 0.8;
  } else if (/volatility|squeeze|ttm|bollinger squeeze|bandwidth/.test(lower)) {
    template = 'volatility';
    confidence = 0.8;
  }

  const params: Record<string, number> = {};
  const periodMatch = lower.match(/(\d+)\s*(?:period|bar|day)/);
  if (periodMatch) params.period = parseInt(periodMatch[1]);

  return {
    strategy_id: `ai-${template}-${Date.now() % 10000}`,
    name: `AI Generated: ${template.replace('_', ' ').replace(/\b\w/g, l => l.toUpperCase())}`,
    category: template,
    code: `def signal_fn(df, params):\n    """AI-Generated ${template.replace('_', ' ').replace(/\b\w/g, l => l.toUpperCase())} Strategy"""\n    # Strategy logic generated from: "${description}"\n    # Template: ${template}\n    import numpy as np\n    signal = pd.Series(0, index=df.index, dtype=int)\n    # Implementation would go here\n    return signal`,
    params,
    confidence,
    template_matched: template,
    description,
    warnings: confidence < 0.7 ? ['Low confidence match — review strategy logic carefully'] : [],
  };
}

/** Tolerant JSON extraction from an LLM response. */
function extractJson(text: string): any | null {
  // ```json ... ``` fenced block
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : text;
  // First {...} span
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
}

export async function POST(req: NextRequest) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  try {
    const body = await req.json();
    // Accept `description` (canonical) OR `prompt` (alias) so the UI doesn't
    // hard-fail with a 400 if it sends the wrong field name.
    const description: string = body.description || body.prompt || '';

    if (!description.trim()) {
      return NextResponse.json(
        { detail: 'Strategy description is required (send `description` or `prompt` in the request body)' },
        { status: 400 }
      );
    }

    const systemPrompt = `You are an expert quantitative strategy engineer. Given a plain-English strategy description, generate a complete, executable Python strategy.

Respond with STRICT JSON only (no prose, no markdown outside the JSON) matching this exact shape:
{
  "name": "Human-readable strategy name",
  "category": "one of: mean_reversion | trend_following | breakout | volatility | momentum",
  "code": "Complete Python signal function. Signature must be: def signal_fn(df, params):\\n    ...\\n    return signal  # pandas Series of -1/0/1",
  "params": { "param_name": numeric_default_value },
  "confidence": 0.0 to 1.0 (how well the description maps to a known strategy archetype),
  "rationale": "One sentence explaining the logic"
}

Rules:
- The code must use pandas/numpy and return a Series named "signal" with values in {-1, 0, 1}.
- Include realistic indicator logic (RSI, SMA/EMA crossover, Bollinger Bands, ATR, etc.) based on the description.
- Extract numeric parameters mentioned in the description into "params" with sensible defaults.
- Confidence reflects archetype match quality, not expected profitability.`;

    let result: StrategyResult;

    try {
      const { content } = await callLLM(
        [{ role: 'user', content: `Strategy description: "${description}"` }],
        {
          pool: 'chat',
          systemInstruction: systemPrompt,
          temperature: 0.3,
          maxOutputTokens: 2048,
        }
      );

      const parsed = extractJson(content);
      if (parsed && parsed.code && parsed.category) {
        const category = String(parsed.category).toLowerCase().replace(/\s+/g, '_');
        result = {
          strategy_id: `ai-${category}-${Date.now() % 10000}`,
          name: parsed.name || `AI Generated: ${category}`,
          category,
          code: parsed.code,
          params: parsed.params && typeof parsed.params === 'object' ? parsed.params : {},
          confidence: typeof parsed.confidence === 'number' ? Math.max(0, Math.min(1, parsed.confidence)) : 0.7,
          template_matched: category,
          description,
          warnings:
            (typeof parsed.confidence === 'number' && parsed.confidence < 0.7)
              ? ['Lower confidence match — review the generated logic carefully']
              : [],
        };
      } else {
        // LLM responded but JSON was malformed → fall back to template.
        result = templateFallback(description);
        result.warnings.unshift('LLM response could not be parsed — using template fallback.');
      }
    } catch (llmErr: any) {
      // LLM completely unavailable → fall back to template.
      console.warn('[generate-strategy] LLM unavailable, using template fallback:', llmErr?.message);
      result = templateFallback(description);
      result.warnings.unshift('AI model unavailable — generated via template matching. Try again later for a richer LLM-generated strategy.');
    }

    return NextResponse.json(result);
  } catch (error: any) {
    return NextResponse.json({ detail: error.message }, { status: 400 });
  }
}
