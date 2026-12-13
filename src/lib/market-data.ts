/**
 * Real Market Data Service — Yahoo Finance Integration
 * ----------------------------------------------------
 * Fetches actual historical OHLC data from Yahoo Finance for realistic trade replay.
 * Uses Yahoo Finance's v8 chart API (stable, no API key required).
 */

import type { Trade } from "@prisma/client";

/* ── Types ──────────────────────────────────────────────────── */

export interface MarketCandle {
  timestamp: number;   // Unix timestamp (seconds)
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  adjClose?: number;
}

export interface MarketData {
  symbol: string;
  candles: MarketCandle[];
  currency: string;
  exchange: string;
  timezone: string;
  regularMarketPrice?: number;
  chartPreviousClose?: number;
}

/* ── Symbol Mapping ────────────────────────────────────────────
 * Maps trading symbols to Yahoo Finance ticker format.
 * MT5/MT4 symbols often differ from Yahoo Finance tickers.
 */

const SYMBOL_MAP: Record<string, string> = {
  // Forex pairs
  "EURUSD": "EURUSD=X",
  "GBPUSD": "GBPUSD=X", 
  "USDJPY": "USDJPY=X",
  "AUDUSD": "AUDUSD=X",
  "USDCAD": "USDCAD=X",
  "USDCHF": "USDCHF=X",
  "NZDUSD": "NZDUSD=X",
  "EURGBP": "EURGBP=X",
  "EURJPY": "EURJPY=X",
  "GBPJPY": "GBPJPY=X",
  "GBPCHF": "GBPCHF=X",
  "EURAUD": "EURAUD=X",
  "EURCAD": "EURCAD=X",
  "EURNZD": "EURNZD=X",
  "GBPAUD": "GBPAUD=X",
  "GBPNZD": "GBPNZD=X",
  "AUDJPY": "AUDJPY=X",
  "AUDCAD": "AUDCAD=X",
  "AUDNZD": "AUDNZD=X",
  "AUDCHF": "AUDCHF=X",
  "EURCHF": "EURCHF=X",
  "NZDCHF": "NZDCHF=X",
  "CADJPY": "CADJPY=X",
  "CHFJPY": "CHFJPY=X",
  "NZDJPY": "NZDJPY=X",
  
  // Indices
  "US30": "^DJI",
  "US500": "^GSPC",
  "US100": "^IXIC",
  "NAS100": "^IXIC",
  "SPX500": "^GSPC",
  "UK100": "^FTSE",
  "GER40": "^GDAXI",
  "FRA40": "^GDAXI",
  "JAP225": "^N225",
  "HKG50": "^HSI",
  "AUS200": "^AXJO",
  
  // Commodities
  "XAUUSD": "GC=F",
  "XAGUSD": "SI=F",
  "GOLD": "GC=F",
  "SILVER": "SI=F",
  "OIL": "CL=F",
  "WTI": "CL=F",
  "BRENT": "BZ=F",
  "NGAS": "NG=F",
  
  // Crypto
  "BTCUSD": "BTC-USD",
  "ETHUSD": "ETH-USD",
  "SOLUSD": "SOL-USD",
  "BTC": "BTC-USD",
  "ETH": "ETH-USD",
};

/* ── Timeframe mapping to Yahoo Finance intervals ────────────── */

export interface TFConfig {
  yahooInterval: string;  // Yahoo Finance interval string
  label: string;
  seconds: number;
  maxRangeDays: number;   // Max days Yahoo allows per request
}

export const TIMEFRAME_MAP: Record<string, TFConfig> = {
  "M1":  { yahooInterval: "1m",  label: "1m",  seconds: 60,    maxRangeDays: 7 },
  "M5":  { yahooInterval: "5m",  label: "5m",  seconds: 300,   maxRangeDays: 60 },
  "M15": { yahooInterval: "15m", label: "15m", seconds: 900,   maxRangeDays: 60 },
  "M30": { yahooInterval: "30m", label: "30m", seconds: 1800,  maxRangeDays: 60 },
  "H1":  { yahooInterval: "1h",  label: "1h",  seconds: 3600,  maxRangeDays: 730 },
  "H2":  { yahooInterval: "2h",  label: "2h",  seconds: 7200,  maxRangeDays: 730 },
  "H4":  { yahooInterval: "1d",  label: "4h",  seconds: 14400, maxRangeDays: 730 }, // Fallback to daily
  "D1":  { yahooInterval: "1d",  label: "1d",  seconds: 86400, maxRangeDays: 1825 },
  "W1":  { yahooInterval: "1wk", label: "1wk", seconds: 604800, maxRangeDays: 3650 },
};

/* ── Helper Functions ────────────────────────────────────────── */

function mapSymbol(symbol: string): string {
  const upper = symbol.toUpperCase().trim();
  
  // Direct match
  if (SYMBOL_MAP[upper]) return SYMBOL_MAP[upper];
  
  // Try cleaning common suffixes/prefixes
  const cleaned = upper
    .replace(/^(BUY|SELL|LONG|SHORT)[_-]/i, "")
    .replace(/[_-](BUY|SELL|LONG|SHORT)$/i, "")
    .replace(/\.RAW$/i, "")
    .replace(/^M$/i, "");
    
  if (SYMBOL_MAP[cleaned]) return SYMBOL_MAP[cleaned];
  
  // Return as-is (might already be a Yahoo ticker)
  return upper;
}

function calculateDateRange(tradeOpenTime: Date, tradeCloseTime: Date | null | undefined, tf: TFConfig): { period1: number; period2: number } {
  // Add buffer before/after trade.
  // tf.seconds is in SECONDS (e.g. 3600 for H1) — multiply by 1000 to get ms.
  // Intent: buffer 40 bars worth of time, capped at 7 days.
  const bufferMs = Math.min(tf.seconds * 40 * 1000, 7 * 24 * 60 * 60 * 1000); // Min(40 bars, 7 days)
  const openTime = new Date(tradeOpenTime).getTime();
  const closeTime = tradeCloseTime ? new Date(tradeCloseTime).getTime() : Date.now();
  
  // Calculate range with buffer — ensure at least 1 day of data before the trade
  const minHistoryMs = 24 * 60 * 60 * 1000; // 1 day minimum
  const effectiveBuffer = Math.max(bufferMs, minHistoryMs);
  const rangeStart = Math.max(openTime - effectiveBuffer, 0);
  const rangeEnd = Math.min(closeTime + effectiveBuffer / 2, Date.now());
  
  return {
    period1: Math.floor(rangeStart / 1000), // Unix seconds
    period2: Math.floor(rangeEnd / 1000),
  };
}

/* ── Main Fetch Function ─────────────────────────────────────── */

export async function fetchMarketData(
  symbol: string,
  tradeOpenTime: Date,
  tradeCloseTime: Date | null,
  timeframe: string = "H1"
): Promise<MarketData> {
  const yahooTicker = mapSymbol(symbol);
  const tf = TIMEFRAME_MAP[timeframe] || TIMEFRAME_MAP["H1"];
  const { period1, period2 } = calculateDateRange(tradeOpenTime, tradeCloseTime, tf);

  // Build Yahoo Finance v8 chart URL
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooTicker)}?` + new URLSearchParams({
    interval: tf.yahooInterval,
    period1: period1.toString(),
    period2: period2.toString(),
    includePrePost: "false",
  }).toString();

  console.log(`[MarketData] Fetching ${symbol} → ${yahooTicker} [${tf.label}]`);

  try {
    const response = await fetch(url, {
      headers: {
        'Accept': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      },
      // Add timeout
      signal: AbortSignal.timeout(15000),
    });

    if (!response.ok) {
      throw new Error(`Yahoo Finance returned status ${response.status}`);
    }

    const json = await response.json();
    
    // Validate response structure
    if (!json.chart?.result?.[0]) {
      throw new Error('Invalid response structure from Yahoo Finance');
    }

    const result = json.chart.result[0];
    const meta = result.meta || {};
    const timestamps = result.timestamp || [];
    const quote = result.indicators?.quote?.[0] || {};
    
    // Check if we have data
    if (!timestamps.length) {
      throw new Error('No data returned from Yahoo Finance');
    }

    // Build candle array
    const candles: MarketCandle[] = [];
    for (let i = 0; i < timestamps.length; i++) {
      const open = quote.open?.[i];
      const high = quote.high?.[i];
      const low = quote.low?.[i];
      const close = quote.close?.[i];
      const volume = quote.volume?.[i];

      // Skip invalid candles
      if (open == null || high == null || low == null || close == null) continue;
      if (high < Math.max(open, close) || low > Math.min(open, close)) continue;

      candles.push({
        timestamp: timestamps[i],
        open: Number(open),
        high: Number(high),
        low: Number(low),
        close: Number(close),
        volume: Number(volume || 0),
        adjClose: quote.adjclose?.[i] ? Number(quote.adjclose[i]) : undefined,
      });
    }

    if (candles.length === 0) {
      throw new Error('No valid candles after filtering');
    }

    console.log(`[MarketData] Got ${candles.length} candles for ${symbol}`);

    return {
      symbol: yahooTicker,
      candles,
      currency: meta.currency || 'USD',
      exchange: meta.exchangeName || '',
      timezone: meta.timezone || 'UTC',
      regularMarketPrice: meta.regularMarketPrice,
      chartPreviousClose: meta.chartPreviousClose,
    };

  } catch (error) {
    console.error(`[MarketData] Failed to fetch ${symbol}:`, error);
    
    // Re-throw with more context
    if (error instanceof Error) {
      throw new Error(`Failed to fetch market data for ${symbol}: ${error.message}`);
    }
    throw error;
  }
}

/* ── Data Enrichment ───────────────────────────────────────────
 * Merges real market data with trade metadata for playback.
 */

export interface EnrichedPlaybackData {
  source: "real" | "synthetic";
  marketData: MarketData | null;
  tradeMeta: {
    ticket: number;
    symbol: string;
    direction: "buy" | "sell";
    lots: number;
    entryPrice: number;
    exitPrice: number | null;
    slPrice: number | null;
    tpPrice: number | null;
    netProfit: number;
    openTime: Date;
    closeTime: Date | null;
  };
  entryIndex: number;
  exitIndex: number;
  timeframeUsed: string;
  error?: string;
}

/**
 * Tries to get real market data, falls back gracefully if unavailable.
 */
export async function getEnrichedPlaybackData(
  trade: Trade & { tags?: any[]; playbook?: any },
  timeframe: string = "H1"
): Promise<EnrichedPlaybackData> {
  const tradeMeta = {
    ticket: trade.ticket,
    symbol: trade.symbol,
    direction: trade.direction as "buy" | "sell",
    lots: trade.lots || 0,
    entryPrice: trade.openPrice,
    exitPrice: trade.closePrice,
    slPrice: trade.sl || null,
    tpPrice: trade.tp || null,
    netProfit: trade.netProfit || 0,
    openTime: trade.openTime,
    closeTime: trade.closeTime,
  };

  try {
    const marketData = await fetchMarketData(
      trade.symbol,
      trade.openTime,
      trade.closeTime,
      timeframe
    );

    // Find entry/exit indices based on time
    const entryTimeMs = new Date(trade.openTime).getTime() / 1000;
    const exitTimeMs = trade.closeTime ? new Date(trade.closeTime).getTime() / 1000 : Infinity;

    let entryIndex = 0;
    let exitIndex = marketData.candles.length - 1;

    // Find closest candle to entry time
    for (let i = 0; i < marketData.candles.length; i++) {
      if (Math.abs(marketData.candles[i].timestamp - entryTimeMs) < 
          Math.abs(marketData.candles[entryIndex].timestamp - entryTimeMs)) {
        entryIndex = i;
      }
    }

    // Find closest candle to exit time
    if (trade.closeTime) {
      for (let i = entryIndex; i < marketData.candles.length; i++) {
        if (Math.abs(marketData.candles[i].timestamp - exitTimeMs) < 
            Math.abs(marketData.candles[exitIndex].timestamp - exitTimeMs)) {
          exitIndex = i;
        }
      }
    }

    return {
      source: "real",
      marketData,
      tradeMeta,
      entryIndex,
      exitIndex,
      timeframeUsed: timeframe,
    };

  } catch (error) {
    console.warn(`[MarketData] Using synthetic fallback for ${trade.symbol}:`, error);
    
    return {
      source: "synthetic",
      marketData: null,
      tradeMeta,
      entryIndex: 0,
      exitIndex: 0,
      timeframeUsed: timeframe,
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}
