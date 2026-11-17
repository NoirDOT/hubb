/**
 * AI Strategy Explainer — LLM-powered with heuristic fallback.
 *
 * Uses the unified LLM router (src/lib/ai/llm-router.ts) to produce a rich
 * explanation of a strategy's code. If the LLM is unavailable or returns
 * malformed JSON, falls back to the local heuristic explainer so the endpoint
 * never hard-fails.
 */
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextRequest, NextResponse } from 'next/server';
import { callLLM } from '@/lib/ai/llm-router';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

interface Explanation {
  summary: string;
  indicators_used: string[];
  entry_logic: string;
  exit_logic: string;
  risk_profile: string;
}

/** Heuristic fallback (used when the LLM is unavailable or returns bad JSON). */
function heuristicFallback(strategyId: string, code: string): Explanation {
  const lower = (code || '').toLowerCase();
  const explanation: Explanation = {
    summary: `Strategy '${strategyId || 'unknown'}' generates trading signals based on technical indicator patterns.`,
    indicators_used: [],
    entry_logic: '',
    exit_logic: '',
    risk_profile: '',
  };

  if (lower.includes('rsi')) {
    explanation.indicators_used.push('RSI (Relative Strength Index)');
    explanation.entry_logic =
      'Enters long when RSI drops below oversold threshold, enters short when RSI exceeds overbought threshold.';
    explanation.risk_profile =
      'Mean reversion strategies work best in range-bound markets and can suffer in strong trends.';
  } else if (lower.includes('sma') || lower.includes('ema')) {
    explanation.indicators_used.push('Moving Averages (SMA/EMA)');
    explanation.entry_logic = 'Enters long on bullish crossover, short on bearish crossover.';
    explanation.risk_profile =
      'Trend following strategies can have long drawdowns during choppy markets.';
  } else {
    explanation.indicators_used.push('Technical Indicators');
    explanation.entry_logic = 'Signal-based entry when conditions are met.';
    explanation.risk_profile = 'Risk depends on market conditions and parameter selection.';
  }
  explanation.exit_logic = 'Exits when the signal flips or a stop/target is reached.';
  return explanation;
}

/** Tolerant JSON extraction from an LLM response. */
function extractJson(text: string): any | null {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : text;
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
    const strategyId: string = body.strategy_id || 'unknown';
    const code: string = body.code || '';

    if (!code.trim()) {
      return NextResponse.json(
        { detail: 'Strategy code is required for explanation' },
        { status: 400 }
      );
    }

    const systemPrompt = `You are an expert quantitative analyst. Given a trading strategy's Python code, produce a clear, accurate explanation.

Respond with STRICT JSON only (no prose, no markdown outside the JSON) matching this exact shape:
{
  "summary": "One or two sentence high-level summary of what the strategy does",
  "indicators_used": ["Indicator 1 (abbreviation)", "Indicator 2"],
  "entry_logic": "Plain-English description of when the strategy enters long/short",
  "exit_logic": "Plain-English description of when/how the strategy exits",
  "risk_profile": "What market conditions suit this strategy, and its key risks"
}

Rules:
- Read the code carefully and base your explanation on what the code ACTUALLY does, not what the name suggests.
- List every distinct indicator referenced in the code.
- Be specific about entry/exit thresholds (e.g. "RSI below 30" not "oversold").
- Keep each field concise (1-3 sentences).`;

    let explanation: Explanation;

    try {
      const { content } = await callLLM(
        [{ role: 'user', content: `Strategy ID: ${strategyId}\n\nCode:\n${code}` }],
        {
          pool: 'chat',
          systemInstruction: systemPrompt,
          temperature: 0.2,
          maxOutputTokens: 1536,
        }
      );

      const parsed = extractJson(content);
      if (parsed && (parsed.summary || parsed.entry_logic)) {
        explanation = {
          summary: String(parsed.summary || ''),
          indicators_used: Array.isArray(parsed.indicators_used)
            ? parsed.indicators_used.map(String)
            : [],
          entry_logic: String(parsed.entry_logic || ''),
          exit_logic: String(parsed.exit_logic || ''),
          risk_profile: String(parsed.risk_profile || ''),
        };
      } else {
        explanation = heuristicFallback(strategyId, code);
      }
    } catch (llmErr: any) {
      console.warn('[explain-strategy] LLM unavailable, using heuristic fallback:', llmErr?.message);
      explanation = heuristicFallback(strategyId, code);
    }

    return NextResponse.json(explanation);
  } catch (error: any) {
    return NextResponse.json({ detail: error.message }, { status: 400 });
  }
}
