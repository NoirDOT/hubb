import type { MacroSymbol } from './symbols';

export interface QuoteData {
  symbol: string; label: string; category: string; unit?: string;
  price: number; prevClose: number;
  dailyChangePct: number; weeklyChangePct: number;
  notable: boolean; fetchedAt: string;
}

const YAHOO_BASE = 'https://query1.finance.yahoo.com/v8/finance/chart/';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

interface YahooResponse {
  chart?: {
    result?: Array<{
      meta: { regularMarketPrice?: number; previousClose?: number; chartPreviousClose?: number };
      timestamp?: number[];
      indicators?: { quote?: Array<{ close?: (number | null)[] }> };
    }>;
  };
}

async function fetchYahooQuote(sym: MacroSymbol): Promise<QuoteData | null> {
  try {
    const res = await fetch(
      `${YAHOO_BASE}${encodeURIComponent(sym.yahoo)}?range=6d&interval=1d`,
      { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(10000) },
    );
    if (!res.ok) return null;
    const data: YahooResponse = await res.json();
    const meta = data.chart?.result?.[0]?.meta;
    if (!meta?.regularMarketPrice || !meta.previousClose) return null;

    const price = meta.regularMarketPrice;
    const prevClose = meta.previousClose;
    const dailyPct = ((price - prevClose) / prevClose) * 100;

    let weeklyPct = dailyPct;
    const closes = data.chart?.result?.[0]?.indicators?.quote?.[0]?.close?.filter((c): c is number => c != null) ?? [];
    if (closes.length >= 5) {
      const weekAgo = closes[closes.length - 5];
      if (weekAgo > 0) weeklyPct = ((price - weekAgo) / weekAgo) * 100;
    }

    return {
      symbol: sym.yahoo, label: sym.label, category: sym.category, unit: sym.unit,
      price, prevClose,
      dailyChangePct: Math.round(dailyPct * 100) / 100,
      weeklyChangePct: Math.round(weeklyPct * 100) / 100,
      notable: Math.abs(dailyPct) > 1, fetchedAt: new Date().toISOString(),
    };
  } catch { return null; }
}

export async function fetchMacroData() {
  const { DEFAULT_SYMBOLS } = await import('./symbols');
  const BATCH = 5;
  const results: QuoteData[] = [];

  for (let i = 0; i < DEFAULT_SYMBOLS.length; i += BATCH) {
    const batch = DEFAULT_SYMBOLS.slice(i, i + BATCH);
    const batchResults = await Promise.all(batch.map(fetchYahooQuote));
    for (const r of batchResults) if (r) results.push(r);
    if (i + BATCH < DEFAULT_SYMBOLS.length) await new Promise((r) => setTimeout(r, 300));
  }

  return { quotes: results, source: results.length > DEFAULT_SYMBOLS.length * 0.5 ? 'yahoo' as const : 'fallback' as const, fetchedAt: new Date().toISOString() };
}

export function formatQuoteForLLM(q: QuoteData): string {
  const arrow = q.dailyChangePct > 0.1 ? '▲' : q.dailyChangePct < -0.1 ? '▼' : '✖';
  const notable = q.notable ? ' **NOTABLE**' : '';
  const priceStr = q.unit === '$'
    ? `$${q.price.toFixed(q.symbol === 'BTC-USD' ? 0 : 2)}`
    : q.unit === '%'
      ? `${q.price.toFixed(3)}%`
      : q.price.toFixed(q.symbol.includes('=') ? 4 : 2);
  return `${q.label}: ${priceStr} ${arrow}${q.dailyChangePct > 0 ? '+' : ''}${q.dailyChangePct.toFixed(2)}% (WTD: ${q.weeklyChangePct > 0 ? '+' : ''}${q.weeklyChangePct.toFixed(2)}%)${notable}`;
}
