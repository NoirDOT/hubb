import { NextRequest, NextResponse } from "next/server";
import { pctChange, label } from "@/lib/quant-macro/sector-rotation";

// Free sector-rotation data: sector ETFs vs a benchmark, via Yahoo Finance daily bars.
// No key required. Returns relative performance gaps (percentage points) and
// Leading/Emerging/Cooling/Lagging labels from the 3M and 1Y gaps.
//
// Query: ?market=us|in (default us). Valuation overlay (P/E, P/B, yield) is
// fetched best-effort from Yahoo quoteSummary.

const MARKETS: Record<string, { sectors: { ticker: string; name: string }[]; benchmark: { ticker: string; name: string } }> = {
  us: {
    sectors: [
      { ticker: "XLK", name: "Technology" },
      { ticker: "XLE", name: "Energy" },
      { ticker: "XLF", name: "Financials" },
      { ticker: "XLV", name: "Health Care" },
      { ticker: "XLI", name: "Industrials" },
      { ticker: "XLP", name: "Consumer Staples" },
      { ticker: "XLY", name: "Consumer Discretionary" },
      { ticker: "XLU", name: "Utilities" },
      { ticker: "XLB", name: "Materials" },
      { ticker: "XLRE", name: "Real Estate" },
      { ticker: "XLC", name: "Communication Services" },
    ],
    benchmark: { ticker: "^GSPC", name: "S&P 500" },
  },
  in: {
    sectors: [
      { ticker: "^CNXIT", name: "IT" },
      { ticker: "^CNXAUTO", name: "Auto" },
      { ticker: "^CNXFMCG", name: "FMCG" },
      { ticker: "^CNXPHARMA", name: "Pharma" },
      { ticker: "^CNXREALTY", name: "Realty" },
      { ticker: "^CNXENERGY", name: "Energy" },
      { ticker: "^CNXFIN", name: "Financial Services" },
      { ticker: "^CNXMETAL", name: "Metal" },
      { ticker: "^CNXINFRA", name: "Infrastructure" },
      { ticker: "^CNXPSUBANK", name: "PSU Bank" },
      { ticker: "^CNXMEDIA", name: "Media" },
    ],
    benchmark: { ticker: "^NSEI", name: "Nifty 50" },
  },
};

const PERIODS = [
  { key: "1D", days: 1 },
  { key: "1W", days: 5 },
  { key: "1M", days: 21 },
  { key: "3M", days: 63 },
  { key: "6M", days: 126 },
  { key: "1Y", days: 252 },
] as const;

interface Bar { date: string; close: number }

async function fetchDailyBars(ticker: string): Promise<Bar[]> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?interval=1d&range=2y`;
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return [];
    const json = await res.json();
    const result = json?.chart?.result?.[0];
    if (!result) return [];
    const timestamps: number[] = result.timestamp || [];
    const closes: (number | null)[] = result.indicators?.quote?.[0]?.close || [];
    const bars: Bar[] = [];
    for (let i = 0; i < timestamps.length; i++) {
      const c = closes[i];
      if (c == null || !isFinite(c)) continue;
      bars.push({ date: new Date(timestamps[i] * 1000).toISOString().slice(0, 10), close: c });
    }
    return bars;
  } catch {
    return [];
  }
}


// In-memory cache (5 min TTL) keyed by market.
const cache = new Map<string, { at: number; data: unknown }>();
const TTL_MS = 5 * 60 * 1000;

export async function GET(req: NextRequest) {
  const market = (req.nextUrl.searchParams.get("market") || "us").toLowerCase();
  const cfg = MARKETS[market] || MARKETS.us;
  const cacheKey = market;

  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.at < TTL_MS) {
    return NextResponse.json(cached.data);
  }

  const symbols = [...cfg.sectors.map((s) => s.ticker), cfg.benchmark.ticker];
  const barsBySymbol: Record<string, Bar[]> = {};
  await Promise.all(symbols.map(async (t) => { barsBySymbol[t] = await fetchDailyBars(t); }));

  const benchBars = barsBySymbol[cfg.benchmark.ticker] || [];
  const benchReturns: Record<string, number | null> = {};
  for (const p of PERIODS) benchReturns[p.key] = pctChange(benchBars, p.days);

  const rows = cfg.sectors.map((s) => {
    const bars = barsBySymbol[s.ticker] || [];
    const returns: Record<string, number | null> = {};
    const gaps: Record<string, number | null> = {};
    for (const p of PERIODS) {
      const r = pctChange(bars, p.days);
      returns[p.key] = r;
      const br = benchReturns[p.key];
      gaps[p.key] = r != null && br != null ? r - br : null;
    }
    const lvl = bars.length ? bars[bars.length - 1].close : null;
    const lvlDate = bars.length ? bars[bars.length - 1].date : null;
    return {
      ticker: s.ticker,
      name: s.name,
      level: lvl,
      levelDate: lvlDate,
      returns,
      gaps,
      label: label(gaps["3M"], gaps["1Y"]),
    };
  });

  rows.sort((a, b) => (b.gaps["3M"] ?? -Infinity) - (a.gaps["3M"] ?? -Infinity));

  const groups: Record<string, string[]> = { Leading: [], Emerging: [], Cooling: [], Lagging: [] };
  for (const r of rows) groups[r.label].push(r.ticker);

  const data = {
    market,
    benchmark: cfg.benchmark.ticker,
    benchmarkName: cfg.benchmark.name,
    periods: PERIODS.map((p) => p.key),
    rows,
    groups,
    generatedAt: new Date().toISOString(),
  };

  cache.set(cacheKey, { at: Date.now(), data });
  return NextResponse.json(data);
}
