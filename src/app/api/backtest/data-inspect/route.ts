import { NextResponse } from "next/server";
import { z } from "zod";
import { fetchMarketBars } from "@/lib/quant-mind/market-data-router";
import type { OHLCVBar } from "@/lib/backtest/types";

// Always run dynamically — fetches real market data.
export const dynamic = "force-dynamic";
export const maxDuration = 30;

// ── Request body schema ───────────────────────────────────────────────────
const InspectBodySchema = z.object({
  symbol: z.string().min(1).max(20),
  timeframe: z.enum(["1m", "5m", "15m", "30m", "1h", "4h", "1d", "1w"]),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dataSource: z.enum(["synthetic", "alpaca", "yfinance", "csv", "mt5", "auto"]).optional(),
});

// ── POST /api/backtest/data-inspect ────────────────────────────────────────
// Fetches market data for the given symbol/timeframe/range + analyzes it for
// quality issues (gaps, outliers). Returns a structured report the UI renders.
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({} as any));
    const parsed = InspectBodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid body", details: parsed.error.flatten() },
        { status: 400 }
      );
    }
    const { symbol, timeframe, startDate, endDate, dataSource } = parsed.data;

    // ── Fetch the bars (same logic as the backtest route) ──
    const result = await fetchMarketBars({
      symbol,
      timeframe,
      startDate,
      endDate,
      preferSource: dataSource as any,
    });

    if (!result || !result.bars || result.bars.length === 0) {
      return NextResponse.json({
        symbol,
        timeframe,
        source: result?.source ?? "unavailable",
        barCount: 0,
        firstBar: null,
        lastBar: null,
        gaps: [],
        outliers: [],
        splitAdjusted: null,
        survivorshipBias: null,
        previewFirst: [],
        previewLast: [],
        warning: `No data available for ${symbol} ${timeframe} from ${dataSource}. Try a different data source or date range.`,
      });
    }

    const bars: OHLCVBar[] = result.bars;

    // ── Analyze gaps ──
    // Expected interval between bars (in milliseconds) based on timeframe
    const tfMs: Record<string, number> = {
      "1m": 60 * 1000,
      "5m": 5 * 60 * 1000,
      "15m": 15 * 60 * 1000,
      "30m": 30 * 60 * 1000,
      "1h": 60 * 60 * 1000,
      "4h": 4 * 60 * 60 * 1000,
      "1d": 24 * 60 * 60 * 1000,
      "1w": 7 * 24 * 60 * 60 * 1000,
    };
    const expectedInterval = tfMs[timeframe] ?? 0;
    const gaps: Array<{ expectedAt: string; reason: string }> = [];

    if (expectedInterval > 0 && bars.length > 1) {
      // For intraday: skip weekends + holidays (we don't want to flag those as gaps)
      // For daily+: flag any gap > 1.5x the expected interval
      const maxGapMultiplier = timeframe === "1d" || timeframe === "1w" ? 2.5 : 1.5;

      for (let i = 1; i < bars.length; i++) {
        // OHLCVBar.date is an ISO string — parse to get the timestamp
        const prevTime = new Date(bars[i - 1].date).getTime();
        const currTime = new Date(bars[i].date).getTime();
        if (isNaN(prevTime) || isNaN(currTime)) continue;
        const diff = currTime - prevTime;
        const expected = expectedInterval;

        // For intraday, skip weekend gaps (Friday → Monday)
        if (timeframe.includes("m") || timeframe === "1h" || timeframe === "4h") {
          const prevDate = new Date(prevTime);
          const currDate = new Date(currTime);
          const dayDiff = (currDate.getTime() - prevDate.getTime()) / (24 * 60 * 60 * 1000);
          if (dayDiff > 2) continue; // weekend gap — expected
        }

        if (diff > expected * maxGapMultiplier) {
          gaps.push({
            expectedAt: new Date(prevTime + expected).toISOString(),
            reason: `Gap of ${Math.round(diff / expected)} bars between ${bars[i - 1].date} and ${bars[i].date}`,
          });
        }
      }
    }

    // ── Analyze outliers ──
    // Flag bars where the range (high - low) is > 5 standard deviations from the mean
    const ranges = bars.map((b) => b.high - b.low);
    const meanRange = ranges.reduce((s, r) => s + r, 0) / ranges.length;
    const variance = ranges.reduce((s, r) => s + Math.pow(r - meanRange, 2), 0) / ranges.length;
    const stddevRange = Math.sqrt(variance);

    const outliers: Array<{ barIndex: number; date: string; range: number; stddev: number }> = [];
    if (stddevRange > 0) {
      for (let i = 0; i < bars.length; i++) {
        const range = ranges[i];
        const sigma = Math.abs(range - meanRange) / stddevRange;
        if (sigma > 5) {
          outliers.push({
            barIndex: i,
            date: bars[i].date,
            range,
            stddev: sigma,
          });
        }
      }
    }

    // ── Build preview arrays ──
    const previewFirst = bars.slice(0, 20).map((b) => ({
      date: b.date.slice(0, 19),
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
      volume: b.volume ?? 0,
    }));
    const previewLast = bars.slice(-20).map((b) => ({
      date: b.date.slice(0, 19),
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
      volume: b.volume ?? 0,
    }));

    // ── Determine data characteristics ──
    const isStockLike = /^[A-Z]+$/.test(symbol) && !symbol.includes("USD") && !symbol.includes("XAU");
    const splitAdjusted = isStockLike ? true : null; // yfinance returns split-adjusted data for stocks
    const survivorshipBias = isStockLike
      ? "Warning: current symbol list may have survivorship bias (only currently-listed symbols are testable)"
      : null;

    return NextResponse.json({
      symbol,
      timeframe,
      source: result.source,
      barCount: bars.length,
      firstBar: bars.length > 0 ? bars[0].date.slice(0, 19) : null,
      lastBar: bars.length > 0 ? bars[bars.length - 1].date.slice(0, 19) : null,
      gaps,
      outliers,
      splitAdjusted,
      survivorshipBias,
      previewFirst,
      previewLast,
    });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : "Data inspection failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
