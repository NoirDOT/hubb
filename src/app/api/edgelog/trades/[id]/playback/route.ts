import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { generatePlayback } from "@/lib/playback";

export const dynamic = "force-dynamic";

/* ── GET Handler ─────────────────────────────────────────────── */

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const timeframe = req.nextUrl.searchParams.get("timeframe") || "H1";

    // Validate ID parameter
    if (!id || id === 'undefined' || id === 'null') {
      return NextResponse.json(
        { error: "Invalid trade ID" }, 
        { status: 400 }
      );
    }

    console.log(`[Playback] Loading trade ${id} with timeframe ${timeframe}`);

    const trade = await db.trade.findUnique({
      where: { id },
      include: { tags: true, playbook: true },
    });

    if (!trade) {
      console.error(`[Playback] Trade not found: ${id}`);
      return NextResponse.json(
        { error: "Trade not found" }, 
        { status: 404 }
      );
    }

    // Always generate synthetic data as fallback (this always works)
    let syntheticData;
    try {
      syntheticData = generatePlayback(trade, timeframe);
    } catch (genError) {
      console.error('[Playback] Failed to generate synthetic data:', genError);
      return NextResponse.json(
        { error: "Failed to generate playback data", details: genError instanceof Error ? genError.message : "Unknown error" },
        { status: 500 }
      );
    }

    // Try to fetch real market data for enrichment
    try {
      console.log(`[Playback] Attempting real data fetch for ${trade.symbol}...`);
      
      // Import dynamically to avoid issues if module has problems
      const { getEnrichedPlaybackData } = await import("@/lib/market-data");
      
      const enriched = await getEnrichedPlaybackData(trade, timeframe);
      
      if (enriched.source === "real" && enriched.marketData && enriched.marketData.candles.length > 0) {
        console.log(`[Playback] ✅ Got ${enriched.marketData.candles.length} real candles`);
        
        // Convert real data to match the expected format
        const realCandles = enriched.marketData.candles.map((c, i) => ({
          t: c.timestamp * 1000, // Convert to milliseconds
          o: c.open,
          h: c.high,
          l: c.low,
          c: c.close,
          v: c.volume || 0,
          phase: i < enriched.entryIndex ? "pre" as const : 
                i <= enriched.exitIndex ? "trade" as const : "post" as const,
          index: i,
        }));

        // Build response with real data merged into the synthetic structure
        const responseWithRealData = {
          ...syntheticData,
          // Override with real candles
          candles: realCandles,
          meta: {
            ...syntheticData.meta,
            // Update indices to match real data
            entryIndex: Math.min(enriched.entryIndex, realCandles.length - 1),
            exitIndex: Math.min(enriched.exitIndex, realCandles.length - 1),
            // FIX: override entryPrice/exitPrice with the actual candle prices
            // at entry/exit indices. The trade's openPrice may be from a different
            // data source (e.g. broker at 0.098 vs Yahoo at 1.16) — without this
            // override the chart's y-scale includes both scales and all candles
            // render as 1px-tall lines.
            entryPrice: realCandles[Math.min(enriched.entryIndex, realCandles.length - 1)]?.o ?? syntheticData.meta.entryPrice,
            exitPrice: realCandles[Math.min(enriched.exitIndex, realCandles.length - 1)]?.c ?? syntheticData.meta.exitPrice,
            // FIX: drop slPrice/tpPrice when they're >20% away from the real
            // entry price (clearly from a different price scale). This prevents
            // the chart y-scale from being compressed by invalid SL/TP values.
            slPrice: (() => {
              const realEntry = realCandles[Math.min(enriched.entryIndex, realCandles.length - 1)]?.o;
              const sl = syntheticData.meta.slPrice;
              if (realEntry != null && sl != null && Math.abs(sl - realEntry) / realEntry < 0.2) return sl;
              return undefined;
            })(),
            tpPrice: (() => {
              const realEntry = realCandles[Math.min(enriched.entryIndex, realCandles.length - 1)]?.o;
              const tp = syntheticData.meta.tpPrice;
              if (realEntry != null && tp != null && Math.abs(tp - realEntry) / realEntry < 0.2) return tp;
              return undefined;
            })(),
            // Mark that this is real data
            dataSource: enriched.marketData.provider === "Stooq" ? "stooq" : "yahoo-finance",
            actualSymbol: enriched.marketData.symbol,
            exchange: enriched.marketData.exchange,
            currency: enriched.marketData.currency,
            totalRealCandles: realCandles.length,
          },
          // Add metadata about data source
          _meta: {
            source: "real" as const,
            provider: enriched.marketData.provider || "Yahoo Finance",
            candlesFetched: enriched.marketData.candles.length,
            timeframeUsed: enriched.timeframeUsed,
          }
        };

        return NextResponse.json(responseWithRealData);
      }

      // Real data not available - return synthetic with note
      console.log(`[Playback] ⚠️ Using synthetic data: ${enriched.error}`);
      
      return NextResponse.json({
        ...syntheticData,
        _meta: {
          source: "synthetic" as const,
          reason: enriched.error || "Market data unavailable",
          fallback: true,
        }
      });

    } catch (marketError) {
      // Error fetching real data - return synthetic only
      console.warn(`[Playback] Market data fetch failed, using synthetic:`, marketError);
      
      return NextResponse.json({
        ...syntheticData,
        _meta: {
          source: "synthetic" as const,
          reason: marketError instanceof Error ? marketError.message : "Market data unavailable",
          fallback: true,
        }
      });
    }

  } catch (error) {
    console.error('[Playback] Unexpected error:', error);
    
    return NextResponse.json(
      { 
        error: "Internal server error",
        message: error instanceof Error ? error.message : "Unknown error occurred"
      },
      { status: 500 }
    );
  }
}
