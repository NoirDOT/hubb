import { NextResponse } from "next/server";

// Free sector-rotation data: SPDR Select Sector ETFs vs S&P 500, via Yahoo Finance daily bars.
// No key required. Returns relative performance gaps (percentage points) and
// Leading/Emerging/Cooling/Lagging labels from the 3M and 1Y gaps.

const SECTORS: { ticker: string; name: string }[] = [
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
];

const BENCHMARK = { ticker: "^GSPC", name: "S&P 500" };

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

function pctChange(bars: Bar[], daysBack: number): number | null {
  if (bars.length < 2) return null;
  const latest = bars[bars.length - 1].close;
  const idx = bars.length - 1 - daysBack;
  const baseIdx = idx < 0 ? 0 : idx;
  if (baseIdx === bars.length - 1) return null;
  const base = bars[baseIdx].close;
  if (!base) return null;
  return ((latest / base) - 1) * 100;
}

function label(gap3m: number | null, gap1y: number | null): string {
  const b3 = gap3m != null && gap3m > 0;
  const b1 = gap1y != null && gap1y > 0;
  if (b3 && b1) return "Leading";
  if (b3 && !b1) return "Emerging";
  if (!b3 && b1) return "Cooling";
  return "Lagging";
}

export async function GET() {
  const symbols = [...SECTORS.map((s) => s.ticker), BENCHMARK.ticker];
  const barsBySymbol: Record<string, Bar[]> = {};
  await Promise.all(
    symbols.map(async (t) => {
      barsBySymbol[t] = await fetchDailyBars(t);
    })
  );

  const benchBars = barsBySymbol[BENCHMARK.ticker] || [];
  const benchReturns: Record<string, number | null> = {};
  for (const p of PERIODS) {
    benchReturns[p.key] = pctChange(benchBars, p.days);
  }

  const rows = SECTORS.map((s) => {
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

  // Sort by 3M gap desc
  rows.sort((a, b) => (b.gaps["3M"] ?? -Infinity) - (a.gaps["3M"] ?? -Infinity));

  // Group counts
  const groups: Record<string, string[]> = { Leading: [], Emerging: [], Cooling: [], Lagging: [] };
  for (const r of rows) groups[r.label].push(r.ticker);

  return NextResponse.json({
    benchmark: BENCHMARK.ticker,
    benchmarkReturns: benchReturns,
    periods: PERIODS.map((p) => p.key),
    rows,
    groups,
    generatedAt: new Date().toISOString(),
  });
}
