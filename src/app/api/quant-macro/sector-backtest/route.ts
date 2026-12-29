import { NextResponse } from "next/server";

const SECTORS = ["XLK", "XLE", "XLF", "XLV", "XLI", "XLP", "XLY", "XLU", "XLB", "XLRE", "XLC"];
const BENCH = "^GSPC";

interface Bar { date: string; close: number }

async function fetchBars(ticker: string): Promise<Bar[]> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?interval=1d&range=5y`;
  try {
    const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(20000) });
    if (!res.ok) return [];
    const json = await res.json();
    const r = json?.chart?.result?.[0];
    if (!r) return [];
    const ts: number[] = r.timestamp || [];
    const cs: (number | null)[] = r.indicators?.quote?.[0]?.close || [];
    const out: Bar[] = [];
    for (let i = 0; i < ts.length; i++) {
      const c = cs[i];
      if (c == null || !isFinite(c)) continue;
      out.push({ date: new Date(ts[i] * 1000).toISOString().slice(0, 10), close: c });
    }
    return out;
  } catch { return []; }
}

export async function GET() {
  const all = [BENCH, ...SECTORS];
  const barsBy: Record<string, Bar[]> = {};
  await Promise.all(all.map(async (t) => { barsBy[t] = await fetchBars(t); }));

  // Align to common dates (intersection) by date string.
  const dateSet = new Set(barsBy[BENCH].map((b) => b.date));
  for (const t of SECTORS) for (const b of barsBy[t]) if (!dateSet.has(b.date)) dateSet.delete(b.date);
  // Actually use benchmark dates as spine and require sector present.
  const commonDates = barsBy[BENCH].map((b) => b.date).filter((d) => SECTORS.every((t) => barsBy[t].some((x) => x.date === d)));
  const idxOf = (bars: Bar[], d: string) => bars.findIndex((b) => b.date === d);

  // Build price lookup
  const price = (t: string, d: string) => {
    const b = barsBy[t][idxOf(barsBy[t], d)];
    return b ? b.close : null;
  };

  // Monthly rebalance: pick month-end dates (every ~21 trading days)
  const step = 21;
  const points: { date: string; strat: number; bench: number }[] = [];
  let stratCum = 1;
  let benchCum = 1;
  let lastBenchPrice: number | null = null;

  // initial bench price
  if (commonDates.length === 0) return NextResponse.json({ error: "no data" }, { status: 500 });

  lastBenchPrice = price(BENCH, commonDates[0]);
  // month markers
  const markers: number[] = [];
  for (let i = step; i < commonDates.length; i += step) markers.push(i);

  let prevStratValue = 1;
  for (const mi of markers) {
    const d = commonDates[mi];
    const prevD = commonDates[mi - step];
    // compute 3M trailing returns for each sector at prevD (using ~63 days back)
    const lookback = 63;
    const baseIdx = commonDates.indexOf(prevD);
    const lbIdx = Math.max(0, baseIdx - lookback);
    const lbD = commonDates[lbIdx];

    const ranked = SECTORS.map((t) => {
      const pNow = price(t, prevD);
      const pLb = price(t, lbD);
      const ret = pNow != null && pLb != null ? pNow / pLb - 1 : -Infinity;
      return { t, ret };
    }).sort((a, b) => b.ret - a.ret).slice(0, 3).map((x) => x.t);

    // hold from prevD to d: equal weight
    let periodStrat = 0;
    for (const t of ranked) {
      const p0 = price(t, prevD);
      const p1 = price(t, d);
      if (p0 && p1) periodStrat += (p1 / p0 - 1) / ranked.length;
    }
    const bp0 = price(BENCH, prevD);
    const bp1 = price(BENCH, d);
    const periodBench = bp0 && bp1 ? bp1 / bp0 - 1 : 0;

    stratCum *= (1 + periodStrat);
    benchCum *= (1 + periodBench);
    points.push({ date: d, strat: stratCum, bench: benchCum });
  }

  const totalStrat = stratCum - 1;
  const totalBench = benchCum - 1;
  // max drawdown strategy
  let peak = 1, maxDd = 0;
  for (const p of points) { if (p.strat > peak) peak = p.strat; const dd = (p.strat - peak) / peak; if (dd < maxDd) maxDd = dd; }

  return NextResponse.json({
    points,
    stats: {
      totalReturnStrat: totalStrat,
      totalReturnBench: totalBench,
      maxDrawdownStrat: maxDd,
      periods: points.length,
    },
    generatedAt: new Date().toISOString(),
  });
}
