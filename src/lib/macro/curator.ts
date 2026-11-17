// ════════════════════════════════════════════════════════════════════════
// curator.ts — Macro briefing generator (Gemini-only, no z-ai)
// ════════════════════════════════════════════════════════════════════════
// FIX: this file previously had `import ZAI from 'z-ai-web-dev-sdk'` at the
// top level, which broke `next build` (Module not found). Rewritten to use
// the project's Gemini-only llm-router via callLLM().
// ════════════════════════════════════════════════════════════════════════

import { callLLM } from '@/lib/ai/llm-router';
import { fetchMacroData, formatQuoteForLLM } from './fetcher';
import type { QuoteData } from './fetcher';

export type Sentiment = 'risk-on' | 'risk-off' | 'neutral' | 'mixed';

export interface GeneratedBriefing {
  title: string; content: string; sentiment: Sentiment;
  rawData: Record<string, unknown>; quotes: QuoteData[]; generatedAt: string;
}

const SYSTEM_PROMPT = `You are Alice, a senior macro analyst at a quant trading desk. Produce a daily briefing for a paper trader.

RULES:
1. Under 1800 characters total
2. Use ▲▼ for direction, ✖ for flat. **Bold** moves >1%
3. For rates show basis points e.g. "10Y: 4.620% ▲+3bp"
4. Sections: 🇺🇸 EQUITIES, 📈 RATES & FX, 🛢️ COMMODITIES & CRYPTO, 🧠 ALICE\'S TAKE, ⚠️ WATCH
5. Alice\'s Take: 2-3 sentences, cross-asset theme, regime signal
6. NEVER hallucinate prices — only use provided data
7. End with regime tag: [RISK-ON] or [RISK-OFF] or [NEUTRAL] or [MIXED]
8. Omit 13W T-Bill unless notably moved`;

export async function generateBriefing(): Promise<GeneratedBriefing> {
  const { quotes, source, fetchedAt } = await fetchMacroData();
  if (quotes.length === 0) throw new Error('Failed to fetch any market data');

  const categories = ['equities', 'volatility', 'rates', 'fx', 'commodities', 'crypto'];
  const sections: string[] = [];
  for (const cat of categories) {
    const catQuotes = quotes.filter((q) => q.category === cat);
    if (catQuotes.length === 0) continue;
    sections.push(`[${cat.toUpperCase()}]\n${catQuotes.map(formatQuoteForLLM).join('\n')}`);
  }
  const dataText = sections.join('\n\n');

  // Call Gemini via the project's llm-router (no z-ai SDK dependency).
  const { content } = await callLLM(
    [
      {
        role: 'user',
        content: `Macro data (${source}):\n\n${dataText}\n\nGenerate briefing. Current WAT time: ${new Date().toLocaleString('en-NG', { timeZone: 'Africa/Lagos' })}`,
      },
    ],
    {
      systemInstruction: SYSTEM_PROMPT,
      pool: 'extraction',
    }
  );

  const trimmed = content?.trim();
  if (!trimmed) throw new Error('Gemini returned empty briefing');

  const sentiment: Sentiment = trimmed.includes('[RISK-ON]') ? 'risk-on'
    : trimmed.includes('[RISK-OFF]') ? 'risk-off'
    : trimmed.includes('[MIXED]') ? 'mixed' : 'neutral';

  const today = new Date().toLocaleDateString('en-US', { timeZone: 'Africa/Lagos', month: 'short', day: 'numeric' });
  return {
    title: `Macro Daily — ${today}`, content: trimmed, sentiment,
    rawData: { source, fetchedAt, quoteCount: quotes.length, quotes: quotes.map((q) => ({ symbol: q.symbol, label: q.label, price: q.price, dailyChangePct: q.dailyChangePct })) },
    quotes, generatedAt: new Date().toISOString(),
  };
}
