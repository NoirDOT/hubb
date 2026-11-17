/**
 * Market Data API Route
 * ---------------------
 * Fetches real historical market data from Yahoo Finance using yahoo-finance2.
 * Supports multiple timeframes: 1m, 5m, 15m, 30m, 1h, 1d, 1wk
 * 
 * Query Parameters:
 * - symbol: Trading symbol (e.g., EURUSD=X, GBPUSD=X, GC=F for Gold)
 * - interval: Timeframe (1m, 5m, 15m, 30m, 60m, 1d, 1wk)
 * - period: Lookback period (1d, 5d, 1mo, 3mo, 6mo, 1y, max)
 * - start: Optional start date (YYYY-MM-DD)
 * - end: Optional end date (YYYY-MM-DD)
 */

import { NextRequest, NextResponse } from "next/server";

// Symbol mapping for common forex pairs to Yahoo Finance format
const SYMBOL_MAP: Record<string, string> = {
  // Forex pairs
  "EURUSD": "EURUSD=X",
  "GBPUSD": "GBPUSD=X", 
  "AUDUSD": "AUDUSD=X",
  "NZDUSD": "NZDUSD=X",
  "USDJPY": "USDJPY=X",
  "EURJPY": "EURJPY=X",
  "GBPJPY": "GBPJPY=X",
  "USDCHF": "USDCHF=X",
  "USDCAD": "USDCAD=X",
  "EURGBP": "EURGBP=X",
  "EURCHF": "EURCHF=X",
  "GBPAUD": "GBPAUD=X",
  "AUDCAD": "AUDCAD=X",
  "AUDJPY": "AUDJPY=X",
  
  // Commodities
  "XAUUSD": "GC=F",      // Gold futures
  "XAGUSD": "SI=F",      // Silver futures
  "WTI": "CL=F",         // Crude oil
  "BRENT": "BZ=F",       // Brent crude
  
  // Indices
  "US30": "^DJI",        // Dow Jones
  "SPX500": "^GSPC",     // S&P 500
  "NAS100": "^IXIC",     // Nasdaq
  "US500": "^GSPC",
  
  // Crypto
  "BTCUSD": "BTC-USD",
  "ETHUSD": "ETH-USD",
};

function mapSymbol(symbol: string): string {
  const upper = symbol.toUpperCase().trim();
  
  // Direct match
  if (SYMBOL_MAP[upper]) return SYMBOL_MAP[upper];
  
  // If already in Yahoo format (contains = or ^), return as-is
  if (upper.includes("=") || upper.startsWith("^") || upper.includes("-")) {
    return upper;
  }
  
  // Try appending =X for forex
  if (upper.length === 6 && !upper.includes(".")) {
    return `${upper}=X`;
  }
  
  // Return original if no mapping found
  return upper;
}

interface MarketDataPoint {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface MarketDataResponse {
  success: boolean;
  symbol: string;
  interval: string;
  data: MarketDataPoint[];
  meta?: {
    currency?: string;
    exchangeName?: string;
    instrumentType?: string;
    regularMarketPrice?: number;
    previousClose?: number;
  };
  error?: string;
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    
    const rawSymbol = searchParams.get("symbol");
    const interval = searchParams.get("interval") || "1h";
    const period = searchParams.get("period") || "1mo";
    const start = searchParams.get("start");
    const end = searchParams.get("end");
    
    if (!rawSymbol) {
      return NextResponse.json<MarketDataResponse>({
        success: false,
        symbol: "",
        interval,
        data: [],
        error: "Missing required parameter: symbol"
      }, { status: 400 });
    }

    const yfSymbol = mapSymbol(rawSymbol);
    
    console.log(`[Market Data] Fetching ${rawSymbol} -> ${yfSymbol} | Interval: ${interval} | Period: ${period}`);
    
    // Use Yahoo Finance v8 chart API directly (more reliable than npm package)
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yfSymbol)}?` + 
      new URLSearchParams({
        interval: interval,
        range: period,
        includePrePost: "false",
      }).toString();

    const response = await fetch(url, {
      headers: {
        'Accept': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      },
      signal: AbortSignal.timeout(15000),
    });

    if (!response.ok) {
      console.error(`[Market Data] HTTP Error: ${response.status}`);
      return NextResponse.json<MarketDataResponse>({
        success: false,
        symbol: rawSymbol,
        interval,
        data: [],
        error: `Yahoo Finance returned status ${response.status}. The symbol may not exist or the service may be unavailable.`
      }, { status: response.status });
    }

    // Parse JSON with error handling
    let json;
    try {
      json = await response.json();
    } catch (parseError) {
      console.error('[Market Data] JSON parse error:', parseError);
      return NextResponse.json<MarketDataResponse>({
        success: false,
        symbol: rawSymbol,
        interval,
        data: [],
        error: 'Failed to parse market data response'
      }, { status: 502 });
    }
    
    // Validate response structure
    if (!json.chart?.result?.[0]) {
      console.error('[Market Data] Invalid structure:', JSON.stringify(json).substring(0, 200));
      return NextResponse.json<MarketDataResponse>({
        success: false,
        symbol: rawSymbol,
        interval,
        data: [],
        error: `No data found for "${rawSymbol}". Try a different timeframe or check the symbol.`
      }, { status: 404 });
    }
    
    const result = json.chart.result[0];
    const meta = result.meta || {};
    const timestamps = result.timestamp || [];
    const quote = result.indicators?.quote?.[0] || {};
    
    if (!timestamps.length) {
      return NextResponse.json<MarketDataResponse>({
        success: false,
        symbol: rawSymbol,
        interval,
        data: [],
        error: `Empty dataset for "${rawSymbol}". No candles available for this timeframe.`
      }, { status: 404 });
    }
    
    // Transform data to our format
    const data: MarketDataPoint[] = [];
    for (let i = 0; i < timestamps.length; i++) {
      const open = quote.open?.[i];
      const high = quote.high?.[i];
      const low = quote.low?.[i];
      const close = quote.close?.[i];
      const volume = quote.volume?.[i];

      // Skip invalid candles
      if (open == null || high == null || low == null || close == null) continue;
      
      const o = Number(open);
      const h = Number(high);
      const l = Number(low);
      const c = Number(close);
      
      // Validate values are reasonable
      if (isNaN(o) || isNaN(h) || isNaN(l) || isNaN(c)) continue;
      if (o <= 0 || h <= 0 || l <= 0 || c <= 0) continue;
      if (h < Math.max(o, c) || l > Math.min(o, c)) continue;

      data.push({
        timestamp: timestamps[i] * 1000, // Convert to milliseconds
        open: o,
        high: h,
        low: l,
        close: c,
        volume: Number(volume || 0),
      });
    }
    
    if (data.length === 0) {
      return NextResponse.json<MarketDataResponse>({
        success: false,
        symbol: rawSymbol,
        interval,
        data: [],
        error: `No valid candles after filtering for "${rawSymbol}". The data may be corrupted.`
      }, { status: 404 });
    }
    
    console.log(`[Market Data] Successfully fetched ${data.length} candles for ${rawSymbol}`);
    
    return NextResponse.json<MarketDataResponse>({
      success: true,
      symbol: rawSymbol,
      interval,
      data,
      meta: {
        currency: meta.currency || undefined,
        exchangeName: meta.exchangeName || undefined,
        instrumentType: meta.instrumentType || undefined,
        regularMarketPrice: meta.regularMarketPrice || undefined,
        previousClose: meta.chartPreviousClose || undefined,
      },
    });
    
  } catch (error: unknown) {
    console.error("[Market Data Error]:", error);

    // Handle specific error types
    let errorMessage = "Failed to fetch market data";
    if (error instanceof Error) {
      if (error.name === 'AbortError') {
        errorMessage = "Request timed out. Please try again.";
      } else if (error.message.includes('fetch')) {
        errorMessage = "Network error. Check your connection.";
      } else {
        errorMessage = error.message;
      }
    }
    
    return NextResponse.json<MarketDataResponse>({
      success: false,
      symbol: request.nextUrl.searchParams.get("symbol") || "",
      interval: request.nextUrl.searchParams.get("interval") || "1h",
      data: [],
      error: errorMessage
    }, { status: 500 });
  }
}
