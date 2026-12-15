import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { generatePlayback, type PlaybackEvent } from "@/lib/playback";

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

    // Generate the synthetic scaffold (meta/events base) — used ONLY to
    // structure the real-data response. Synthetic candles are never served:
    // replay is real-or-unavailable (see below).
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

        // ── Anchor chart lines to the logged fills ──
        // When the broker fill sits on the same price scale as the market
        // candles (within 5%), the entry/exit lines use the exact logged
        // prices and the entry/exit candles' open/close are adjusted to
        // include them. When the fill is on a wildly different scale
        // (bad symbol mapping), using it would crush every candle to a
        // 1px line, so the market price stays on the chart and the logged
        // fill is still reported separately (loggedEntryPrice etc.).
        const entryIdx = Math.min(enriched.entryIndex, realCandles.length - 1);
        const exitIdx = Math.min(enriched.exitIndex, realCandles.length - 1);
        const realEntryOpen = realCandles[entryIdx]?.o;
        const realExitClose = realCandles[exitIdx]?.c;
        const withinScale = (
          logged: number | null | undefined,
          market: number | undefined,
        ) =>
          logged != null &&
          market != null &&
          market !== 0 &&
          Math.abs(logged - market) / Math.abs(market) < 0.05;
        const entryAnchored = withinScale(trade.openPrice, realEntryOpen);
        const exitAnchored =
          trade.closePrice != null && withinScale(trade.closePrice, realExitClose);
        const anchoredEntryPrice = entryAnchored
          ? trade.openPrice
          : realEntryOpen ?? syntheticData.meta.entryPrice;
        const anchoredExitPrice = exitAnchored
          ? (trade.closePrice as number)
          : realExitClose ?? syntheticData.meta.exitPrice;
        if (entryAnchored && realCandles[entryIdx]) {
          realCandles[entryIdx].o = anchoredEntryPrice;
          realCandles[entryIdx].h = Math.max(realCandles[entryIdx].h, anchoredEntryPrice);
          realCandles[entryIdx].l = Math.min(realCandles[entryIdx].l, anchoredEntryPrice);
        }
        if (exitAnchored && realCandles[exitIdx]) {
          realCandles[exitIdx].c = anchoredExitPrice;
          realCandles[exitIdx].h = Math.max(realCandles[exitIdx].h, anchoredExitPrice);
          realCandles[exitIdx].l = Math.min(realCandles[exitIdx].l, anchoredExitPrice);
        }

        // ── Rebuild events from the REAL candles ──
        // The synthetic events carry synthetic-timeline indices; only
        // entry/exit were remapped before, so MAE/MFE timeline cards
        // jumped to wrong candles. Compute extremes/crossings on the
        // real candles between entryIdx and exitIdx instead.
        const dirSign = trade.direction === "buy" ? 1 : -1;
        const pnlPerUnit = syntheticData.meta.pnlPerPriceUnit;
        const rFor = (price: number): number | undefined =>
          trade.sl && trade.sl !== anchoredEntryPrice
            ? ((price - anchoredEntryPrice) * dirSign) / Math.abs(trade.sl - anchoredEntryPrice)
            : undefined;
        let maeIdx = entryIdx;
        let mfeIdx = entryIdx;
        let maePrice = anchoredEntryPrice;
        let mfePrice = anchoredEntryPrice;
        for (let i = entryIdx; i <= exitIdx; i++) {
          const c = realCandles[i];
          if (!c) continue;
          if (dirSign > 0) {
            if (c.l < maePrice) { maePrice = c.l; maeIdx = i; }
            if (c.h > mfePrice) { mfePrice = c.h; mfeIdx = i; }
          } else {
            if (c.h > maePrice) { maePrice = c.h; maeIdx = i; }
            if (c.l < mfePrice) { mfePrice = c.l; mfeIdx = i; }
          }
        }
        const realEvents: PlaybackEvent[] = [
          {
            index: entryIdx, t: realCandles[entryIdx]?.t ?? 0,
            type: "entry" as const, label: "Entry", price: anchoredEntryPrice,
            pnl: 0, rMultiple: 0,
            description: `${dirSign > 0 ? "BUY" : "SELL"} ${trade.lots} lots @ ${anchoredEntryPrice}`,
          },
          {
            index: maeIdx, t: realCandles[maeIdx]?.t ?? 0,
            type: "mae" as const, label: "MAE", price: maePrice,
            pnl: +((maePrice - anchoredEntryPrice) * pnlPerUnit).toFixed(2),
            rMultiple: rFor(maePrice),
            description: `Max Adverse Excursion: $${Math.abs((maePrice - anchoredEntryPrice) * pnlPerUnit).toFixed(2)} adverse`,
          },
          {
            index: mfeIdx, t: realCandles[mfeIdx]?.t ?? 0,
            type: "mfe" as const, label: "MFE", price: mfePrice,
            pnl: +((mfePrice - anchoredEntryPrice) * pnlPerUnit).toFixed(2),
            rMultiple: rFor(mfePrice),
            description: `Max Favorable Excursion: $${((mfePrice - anchoredEntryPrice) * pnlPerUnit).toFixed(2)} favorable`,
          },
          {
            index: exitIdx, t: realCandles[exitIdx]?.t ?? 0,
            type: "exit" as const, label: "Exit", price: anchoredExitPrice,
            pnl: trade.netProfit ?? +((anchoredExitPrice - anchoredEntryPrice) * pnlPerUnit).toFixed(2),
            rMultiple: trade.rMultiple ?? rFor(anchoredExitPrice),
            description: `Closed @ ${anchoredExitPrice}`,
          },
        ];
        const halfwayIdx = Math.floor((entryIdx + exitIdx) / 2);
        if (halfwayIdx !== maeIdx && halfwayIdx !== mfeIdx && realCandles[halfwayIdx]) {
          realEvents.push({
            index: halfwayIdx, t: realCandles[halfwayIdx].t,
            type: "halfway" as const, label: "Mid", price: realCandles[halfwayIdx].c,
            pnl: +((realCandles[halfwayIdx].c - anchoredEntryPrice) * pnlPerUnit).toFixed(2),
            rMultiple: rFor(realCandles[halfwayIdx].c),
            description: "Halfway through the trade",
          });
        }
        for (let i = entryIdx + 1; i <= exitIdx; i++) {
          const c = realCandles[i];
          if (c && ((dirSign > 0 && c.c >= anchoredEntryPrice) || (dirSign < 0 && c.c <= anchoredEntryPrice))) {
            realEvents.push({
              index: i, t: c.t,
              type: "breakeven" as const, label: "BE", price: anchoredEntryPrice,
              pnl: 0, rMultiple: 0,
              description: "Price crossed entry — trade moved to breakeven",
            });
            break;
          }
        }
        realEvents.sort((a, b) => a.index - b.index);

        // Build response with real data merged into the synthetic structure
        const responseWithRealData = {
          ...syntheticData,
          // Override with real candles
          candles: realCandles,
          meta: {
            ...syntheticData.meta,
            // Update indices to match real data
            entryIndex: entryIdx,
            exitIndex: exitIdx,
            // H4 is served as daily bars — never claim 4h in meta.
            timeframe: timeframe === "H4" ? "1d" : syntheticData.meta.timeframe,
            timeframeSeconds:
              timeframe === "H4" ? 86400 : syntheticData.meta.timeframeSeconds,
            // Chart-line prices: the exact logged fills when they're on
            // the same scale as the candles, else the market candle price
            // (see anchoring block above).
            entryPrice: anchoredEntryPrice,
            exitPrice: anchoredExitPrice,
            loggedEntryPrice: trade.openPrice,
            loggedExitPrice: trade.closePrice ?? null,
            fillAnchored: entryAnchored,
            // FIX: drop slPrice/tpPrice when they're >20% away from the real
            // entry price (clearly from a different price scale). This prevents
            // the chart y-scale from being compressed by invalid SL/TP values.
            slPrice: (() => {
              const sl = syntheticData.meta.slPrice;
              if (sl != null && Math.abs(sl - anchoredEntryPrice) / anchoredEntryPrice < 0.2) return sl;
              return undefined;
            })(),
            tpPrice: (() => {
              const tp = syntheticData.meta.tpPrice;
              if (tp != null && Math.abs(tp - anchoredEntryPrice) / anchoredEntryPrice < 0.2) return tp;
              return undefined;
            })(),
            // Mark that this is real data
            dataSource: enriched.marketData.provider === "Stooq" ? "stooq" : "yahoo-finance",
            actualSymbol: enriched.marketData.symbol,
            exchange: enriched.marketData.exchange,
            currency: enriched.marketData.currency,
            totalRealCandles: realCandles.length,
          },
          // All events rebuilt from real candles (see block above).
          events: realEvents,
          // Add metadata about data source
          _meta: {
            source: "real" as const,
            provider: enriched.marketData.provider || "Yahoo Finance",
            candlesFetched: enriched.marketData.candles.length,
            timeframeUsed: enriched.timeframeUsed,
            entryFillAnchored: entryAnchored,
            exitFillAnchored: exitAnchored,
          }
        };

        return NextResponse.json(responseWithRealData);
      }

      // Real data not available — say so. Never serve simulated candles
      // as if they were the trade's price history.
      console.log(`[Playback] ⚠️ No real data: ${enriched.error}`);

      return NextResponse.json(
        {
          error: "No real price history available for this trade and timeframe",
          code: "NO_REAL_DATA",
          symbol: trade.symbol,
          timeframe,
          reason: enriched.error || "Market data unavailable",
        },
        { status: 404 },
      );

    } catch (marketError) {
      // Error fetching real data — same honest unavailable response.
      console.warn(`[Playback] Market data fetch failed:`, marketError);

      return NextResponse.json(
        {
          error: "No real price history available for this trade and timeframe",
          code: "NO_REAL_DATA",
          symbol: trade.symbol,
          timeframe,
          reason: marketError instanceof Error ? marketError.message : "Market data unavailable",
        },
        { status: 404 },
      );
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
