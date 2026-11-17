// ============================================================
// Quant Hub — Symbol Database & Resolver
// Single source of truth for tradable symbols across the app.
// Powers the searchable symbol Combobox in the backtest config.
// ============================================================
//
// Each entry has a canonical `symbol` plus an `aliases` array of every
// common variation (EURUSD, EUR/USD, EUR-USD, EURUSD.X, EURUSD=X, …) so
// the resolver can map any user-typed string back to the canonical form.

export type AssetClass = 'forex' | 'index' | 'commodity' | 'crypto' | 'etf' | 'stock' | 'bond';

export interface SymbolEntry {
  /** Canonical symbol used everywhere in the app (e.g. "EURUSD"). */
  symbol: string;
  /** Human-readable name (e.g. "Euro / US Dollar"). */
  name: string;
  assetClass: AssetClass;
  /** Yahoo Finance ticker (e.g. "EURUSD=X"). Optional. */
  yfinance?: string;
  /** MT5 broker symbol (e.g. "EURUSD"). Optional. */
  mt5?: string;
  /** All known variations — used by the resolver for fuzzy matching. */
  aliases: string[];
  /** Short description shown in the dropdown. */
  description: string;
  /** Synthetic-generation defaults (used when no real data source is connected). */
  startPrice: number;
  annualReturn: number;
  annualVolatility: number;
}

// ── The database ────────────────────────────────────────────────
//
// Ordered by asset class, then by liquidity. Forex majors first (the
// "majors" the user asked for), then crosses, indices, commodities,
// crypto, ETFs/bonds, and equities.

export const SYMBOL_DB: SymbolEntry[] = [
  // ── Forex majors (the 7 "majors") ──
  { symbol: 'EURUSD', name: 'Euro / US Dollar', assetClass: 'forex', yfinance: 'EURUSD=X', mt5: 'EURUSD',
    aliases: ['EURUSD', 'EUR/USD', 'EUR-USD', 'EURUSD.X', 'EURUSD=X', 'EUR.USD', '6E', 'EU'],
    description: 'The most-traded FX pair. Eurozone vs US dollar.', startPrice: 1.10, annualReturn: 0.0, annualVolatility: 0.08 },
  { symbol: 'GBPUSD', name: 'British Pound / US Dollar', assetClass: 'forex', yfinance: 'GBPUSD=X', mt5: 'GBPUSD',
    aliases: ['GBPUSD', 'GBP/USD', 'GBP-USD', 'GBPUSD.X', 'GBPUSD=X', 'GBP.USD', '6B', 'Cable'],
    description: '"Cable" — UK pound vs US dollar.', startPrice: 1.27, annualReturn: 0.0, annualVolatility: 0.09 },
  { symbol: 'USDJPY', name: 'US Dollar / Japanese Yen', assetClass: 'forex', yfinance: 'JPY=X', mt5: 'USDJPY',
    aliases: ['USDJPY', 'USD/JPY', 'USD-JPY', 'USDJPY.X', 'JPY=X', 'USD.JPY', '6J', 'Ninja'],
    description: 'US dollar vs Japanese yen. Carry-trade benchmark.', startPrice: 150, annualReturn: 0.0, annualVolatility: 0.10 },
  { symbol: 'USDCHF', name: 'US Dollar / Swiss Franc', assetClass: 'forex', yfinance: 'CHF=X', mt5: 'USDCHF',
    aliases: ['USDCHF', 'USD/CHF', 'USD-CHF', 'USDCHF.X', 'CHF=X', 'USD.CHF', '6S'],
    description: 'US dollar vs Swiss franc. Safe-haven flows.', startPrice: 0.90, annualReturn: 0.0, annualVolatility: 0.08 },
  { symbol: 'AUDUSD', name: 'Australian Dollar / US Dollar', assetClass: 'forex', yfinance: 'AUDUSD=X', mt5: 'AUDUSD',
    aliases: ['AUDUSD', 'AUD/USD', 'AUD-USD', 'AUDUSD.X', 'AUDUSD=X', 'AUD.USD', '6A', 'Aussie'],
    description: '"Aussie" — commodity-linked AUD vs USD.', startPrice: 0.66, annualReturn: 0.0, annualVolatility: 0.10 },
  { symbol: 'USDCAD', name: 'US Dollar / Canadian Dollar', assetClass: 'forex', yfinance: 'CAD=X', mt5: 'USDCAD',
    aliases: ['USDCAD', 'USD/CAD', 'USD-CAD', 'USDCHF.X', 'CAD=X', 'USD.CAD', '6C', 'Loonie'],
    description: '"Loonie" — oil-correlated CAD vs USD.', startPrice: 1.35, annualReturn: 0.0, annualVolatility: 0.08 },
  { symbol: 'NZDUSD', name: 'New Zealand Dollar / US Dollar', assetClass: 'forex', yfinance: 'NZDUSD=X', mt5: 'NZDUSD',
    aliases: ['NZDUSD', 'NZD/USD', 'NZD-USD', 'NZDUSD.X', 'NZDUSD=X', 'NZD.USD', '6N', 'Kiwi'],
    description: '"Kiwi" — NZD vs USD.', startPrice: 0.61, annualReturn: 0.0, annualVolatility: 0.11 },

  // ── Forex crosses ──
  { symbol: 'EURGBP', name: 'Euro / British Pound', assetClass: 'forex', yfinance: 'EURGBP=X', mt5: 'EURGBP',
    aliases: ['EURGBP', 'EUR/GBP', 'EUR-GBP', 'EURGBP.X', 'EURGBP=X'],
    description: 'Euro vs UK pound.', startPrice: 0.87, annualReturn: 0.0, annualVolatility: 0.07 },
  { symbol: 'EURJPY', name: 'Euro / Japanese Yen', assetClass: 'forex', yfinance: 'EURJPY=X', mt5: 'EURJPY',
    aliases: ['EURJPY', 'EUR/JPY', 'EUR-JPY', 'EURJPY.X', 'EURJPY=X'],
    description: 'Euro vs yen. High carry volatility.', startPrice: 162, annualReturn: 0.0, annualVolatility: 0.11 },
  { symbol: 'GBPJPY', name: 'British Pound / Japanese Yen', assetClass: 'forex', yfinance: 'GBPJPY=X', mt5: 'GBPJPY',
    aliases: ['GBPJPY', 'GBP/JPY', 'GBP-JPY', 'GBPJPY.X', 'GBPJPY=X', 'The Beast', 'Gopher'],
    description: '"The Beast" — highest-volatility major cross.', startPrice: 188, annualReturn: 0.0, annualVolatility: 0.13 },
  { symbol: 'AUDJPY', name: 'Australian Dollar / Japanese Yen', assetClass: 'forex', yfinance: 'AUDJPY=X', mt5: 'AUDJPY',
    aliases: ['AUDJPY', 'AUD/JPY', 'AUD-JPY', 'AUDJPY.X', 'AUDJPY=X'],
    description: 'Classic carry-trade pair.', startPrice: 98, annualReturn: 0.0, annualVolatility: 0.12 },
  { symbol: 'EURAUD', name: 'Euro / Australian Dollar', assetClass: 'forex', yfinance: 'EURAUD=X', mt5: 'EURAUD',
    aliases: ['EURAUD', 'EUR/AUD', 'EUR-AUD', 'EURAUD.X', 'EURAUD=X'],
    description: 'Euro vs Aussie dollar.', startPrice: 1.65, annualReturn: 0.0, annualVolatility: 0.10 },
  { symbol: 'GBPAUD', name: 'British Pound / Australian Dollar', assetClass: 'forex', yfinance: 'GBPAUD=X', mt5: 'GBPAUD',
    aliases: ['GBPAUD', 'GBP/AUD', 'GBP-AUD', 'GBPAUD.X', 'GBPAUD=X'],
    description: 'Pound vs Aussie dollar.', startPrice: 1.92, annualReturn: 0.0, annualVolatility: 0.12 },
  { symbol: 'NZDJPY', name: 'NZ Dollar / Japanese Yen', assetClass: 'forex', yfinance: 'NZDJPY=X', mt5: 'NZDJPY',
    aliases: ['NZDJPY', 'NZD/JPY', 'NZD-JPY', 'NZDJPY.X', 'NZDJPY=X'],
    description: 'Kiwi vs yen carry pair.', startPrice: 91, annualReturn: 0.0, annualVolatility: 0.13 },
  { symbol: 'EURCHF', name: 'Euro / Swiss Franc', assetClass: 'forex', yfinance: 'EURCHF=X', mt5: 'EURCHF',
    aliases: ['EURCHF', 'EUR/CHF', 'EUR-CHF', 'EURCHF.X', 'EURCHF=X'],
    description: 'Euro vs Swiss franc. Low volatility.', startPrice: 0.98, annualReturn: 0.0, annualVolatility: 0.06 },

  // ── Indices (MT5 convention) ──
  { symbol: 'US500', name: 'S&P 500 Index', assetClass: 'index', yfinance: '^GSPC', mt5: 'US500',
    aliases: ['US500', 'SPX500', 'S&P500', 'SPX', 'US500=X', '^GSPC', 'SPY', 'US500.CASH', 'USA500'],
    description: 'Top 500 US large-cap stocks. The benchmark.', startPrice: 4500, annualReturn: 0.10, annualVolatility: 0.16 },
  { symbol: 'US30', name: 'Dow Jones Industrial Average', assetClass: 'index', yfinance: '^DJI', mt5: 'US30',
    aliases: ['US30', 'DJI', 'DOW', 'DOW30', 'US30=X', '^DJI', 'DIA', 'US30.CASH', 'WallSt30'],
    description: '30 large-cap US stocks.', startPrice: 35000, annualReturn: 0.08, annualVolatility: 0.15 },
  { symbol: 'NAS100', name: 'Nasdaq-100 Index', assetClass: 'index', yfinance: '^NDX', mt5: 'NAS100',
    aliases: ['NAS100', 'NDX', 'NASDAQ100', 'NAS100=X', '^NDX', 'QQQ', 'US100', 'NAS100.CASH', 'Nasdaq100'],
    description: 'Top 100 non-financial Nasdaq stocks. Tech-heavy.', startPrice: 15000, annualReturn: 0.14, annualVolatility: 0.22 },
  { symbol: 'GER40', name: 'DAX 40 Index', assetClass: 'index', yfinance: '^GDAXI', mt5: 'GER40',
    aliases: ['GER40', 'DAX40', 'DAX', 'DE40', 'GER40=X', '^GDAXI', 'GDAXI', 'GER40.CASH', 'Dax40'],
    description: 'Top 40 German blue-chip stocks.', startPrice: 16000, annualReturn: 0.08, annualVolatility: 0.18 },
  { symbol: 'UK100', name: 'FTSE 100 Index', assetClass: 'index', yfinance: '^FTSE', mt5: 'UK100',
    aliases: ['UK100', 'FTSE100', 'FTSE', 'UK100=X', '^FTSE', 'UK100.CASH', 'Footsie'],
    description: 'Top 100 UK stocks by market cap.', startPrice: 7600, annualReturn: 0.06, annualVolatility: 0.15 },
  { symbol: 'JPN225', name: 'Nikkei 225 Index', assetClass: 'index', yfinance: '^N225', mt5: 'JPN225',
    aliases: ['JPN225', 'Nikkei', 'Nikkei225', 'JP225', 'JPN225=X', '^N225', 'JPN225.CASH', 'N225'],
    description: 'Top 225 Japanese stocks.', startPrice: 33000, annualReturn: 0.07, annualVolatility: 0.19 },
  { symbol: 'HK50', name: 'Hang Seng Index', assetClass: 'index', yfinance: '^HSI', mt5: 'HK50',
    aliases: ['HK50', 'HSI', 'HangSeng', 'HK50=X', '^HSI', 'HK50.CASH', 'HSI50'],
    description: 'Top 50 Hong Kong stocks.', startPrice: 18000, annualReturn: 0.04, annualVolatility: 0.22 },

  // ── Commodities ──
  { symbol: 'XAUUSD', name: 'Gold / US Dollar', assetClass: 'commodity', yfinance: 'GC=F', mt5: 'XAUUSD',
    aliases: ['XAUUSD', 'XAU/USD', 'XAU-USD', 'GOLD', 'XAUUSD=X', 'GC=F', 'XAU', 'GoldSpot', 'XAUUSD.X'],
    description: 'Spot gold — the classic safe haven.', startPrice: 2000, annualReturn: 0.07, annualVolatility: 0.15 },
  { symbol: 'XAGUSD', name: 'Silver / US Dollar', assetClass: 'commodity', yfinance: 'SI=F', mt5: 'XAGUSD',
    aliases: ['XAGUSD', 'XAG/USD', 'XAG-USD', 'SILVER', 'XAGUSD=X', 'SI=F', 'XAG', 'SilverSpot'],
    description: 'Spot silver — industrial + precious.', startPrice: 24, annualReturn: 0.05, annualVolatility: 0.25 },
  { symbol: 'USOIL', name: 'WTI Crude Oil', assetClass: 'commodity', yfinance: 'CL=F', mt5: 'USOIL',
    aliases: ['USOIL', 'WTI', 'CL', 'CL=F', 'USOIL=X', 'OIL', 'CrudeOil', 'USOIL.X', 'WTIUSD'],
    description: 'West Texas Intermediate crude oil futures.', startPrice: 78, annualReturn: 0.0, annualVolatility: 0.35 },
  { symbol: 'UKOIL', name: 'Brent Crude Oil', assetClass: 'commodity', yfinance: 'BZ=F', mt5: 'UKOIL',
    aliases: ['UKOIL', 'Brent', 'BZ', 'BZ=F', 'UKOIL=X', 'BrentOil', 'UKOIL.X', 'BRT'],
    description: 'Brent crude oil futures.', startPrice: 82, annualReturn: 0.0, annualVolatility: 0.32 },
  { symbol: 'XNGUSD', name: 'Natural Gas', assetClass: 'commodity', yfinance: 'NG=F', mt5: 'XNGUSD',
    aliases: ['XNGUSD', 'NATGAS', 'NG', 'NG=F', 'XNGUSD=X', 'NatGas', 'XNG', 'NaturalGas'],
    description: 'Henry Hub natural gas futures.', startPrice: 2.5, annualReturn: 0.0, annualVolatility: 0.55 },
  { symbol: 'XPTUSD', name: 'Platinum / US Dollar', assetClass: 'commodity', yfinance: 'PL=F', mt5: 'XPTUSD',
    aliases: ['XPTUSD', 'XPT/USD', 'PLATINUM', 'PL=F', 'XPTUSD=X', 'XPT', 'PlatinumSpot'],
    description: 'Spot platinum.', startPrice: 950, annualReturn: 0.03, annualVolatility: 0.22 },

  // ── Crypto ──
  { symbol: 'BTCUSD', name: 'Bitcoin / US Dollar', assetClass: 'crypto', yfinance: 'BTC-USD', mt5: 'BTCUSD',
    aliases: ['BTCUSD', 'BTC/USD', 'BTC-USD', 'BTC', 'XBTUSD', 'XBT', 'BTCUSD=X', 'BTC-USD', 'Bitcoin'],
    description: 'Bitcoin vs US dollar.', startPrice: 42000, annualReturn: 0.40, annualVolatility: 0.65 },
  { symbol: 'ETHUSD', name: 'Ethereum / US Dollar', assetClass: 'crypto', yfinance: 'ETH-USD', mt5: 'ETHUSD',
    aliases: ['ETHUSD', 'ETH/USD', 'ETH-USD', 'ETH', 'ETHUSD=X', 'Ethereum', 'Ether'],
    description: 'Ethereum vs US dollar.', startPrice: 2300, annualReturn: 0.35, annualVolatility: 0.72 },
  { symbol: 'SOLUSD', name: 'Solana / US Dollar', assetClass: 'crypto', yfinance: 'SOL-USD', mt5: 'SOLUSD',
    aliases: ['SOLUSD', 'SOL/USD', 'SOL-USD', 'SOL', 'SOLUSD=X', 'Solana'],
    description: 'Solana vs US dollar.', startPrice: 95, annualReturn: 0.45, annualVolatility: 0.90 },
  { symbol: 'ADAUSD', name: 'Cardano / US Dollar', assetClass: 'crypto', yfinance: 'ADA-USD', mt5: 'ADAUSD',
    aliases: ['ADAUSD', 'ADA/USD', 'ADA-USD', 'ADA', 'ADAUSD=X', 'Cardano'],
    description: 'Cardano vs US dollar.', startPrice: 0.55, annualReturn: 0.25, annualVolatility: 0.85 },
  { symbol: 'BNBUSD', name: 'BNB / US Dollar', assetClass: 'crypto', yfinance: 'BNB-USD', mt5: 'BNBUSD',
    aliases: ['BNBUSD', 'BNB/USD', 'BNB-USD', 'BNB', 'BNBUSD=X', 'BinanceCoin'],
    description: 'Binance Coin vs US dollar.', startPrice: 320, annualReturn: 0.30, annualVolatility: 0.70 },
  { symbol: 'XRPUSD', name: 'Ripple / US Dollar', assetClass: 'crypto', yfinance: 'XRP-USD', mt5: 'XRPUSD',
    aliases: ['XRPUSD', 'XRP/USD', 'XRP-USD', 'XRP', 'XRPUSD=X', 'Ripple'],
    description: 'Ripple XRP vs US dollar.', startPrice: 0.62, annualReturn: 0.20, annualVolatility: 0.80 },

  // ── ETFs ──
  { symbol: 'SPY', name: 'SPDR S&P 500 ETF', assetClass: 'etf', yfinance: 'SPY',
    aliases: ['SPY', 'SPDR', 'S&P500ETF'],
    description: 'S&P 500 ETF — broad US large-cap equity.', startPrice: 440, annualReturn: 0.10, annualVolatility: 0.16 },
  { symbol: 'QQQ', name: 'Invesco QQQ Trust', assetClass: 'etf', yfinance: 'QQQ',
    aliases: ['QQQ', 'NasdaqETF', 'QQQETF'],
    description: 'Nasdaq-100 ETF — tech-heavy growth equity.', startPrice: 370, annualReturn: 0.14, annualVolatility: 0.22 },
  { symbol: 'GLD', name: 'SPDR Gold Shares', assetClass: 'etf', yfinance: 'GLD',
    aliases: ['GLD', 'GoldETF'],
    description: 'Gold-backed ETF — equity-market access to gold.', startPrice: 200, annualReturn: 0.07, annualVolatility: 0.15 },
  { symbol: 'SLV', name: 'iShares Silver Trust', assetClass: 'etf', yfinance: 'SLV',
    aliases: ['SLV', 'SilverETF'],
    description: 'Silver-backed ETF.', startPrice: 22, annualReturn: 0.05, annualVolatility: 0.25 },
  { symbol: 'TLT', name: 'iShares 20+ Yr Treasury Bond ETF', assetClass: 'bond', yfinance: 'TLT',
    aliases: ['TLT', 'TreasuryETF', 'LongBond'],
    description: 'Long-duration US Treasury bonds.', startPrice: 95, annualReturn: 0.02, annualVolatility: 0.14 },
  { symbol: 'HYG', name: 'iShares iBoxx High Yield Corp Bond ETF', assetClass: 'bond', yfinance: 'HYG',
    aliases: ['HYG', 'HighYieldETF', 'JunkBonds'],
    description: 'High-yield corporate bonds.', startPrice: 78, annualReturn: 0.05, annualVolatility: 0.08 },
  { symbol: 'VNQ', name: 'Vanguard Real Estate ETF', assetClass: 'etf', yfinance: 'VNQ',
    aliases: ['VNQ', 'REITETF', 'RealEstateETF'],
    description: 'US REITs — real estate income.', startPrice: 90, annualReturn: 0.06, annualVolatility: 0.18 },

  // ── US Equities ──
  { symbol: 'AAPL', name: 'Apple Inc.', assetClass: 'stock', yfinance: 'AAPL',
    aliases: ['AAPL', 'Apple'],
    description: 'Apple Inc. — large-cap tech stock.', startPrice: 185, annualReturn: 0.16, annualVolatility: 0.28 },
  { symbol: 'MSFT', name: 'Microsoft Corp.', assetClass: 'stock', yfinance: 'MSFT',
    aliases: ['MSFT', 'Microsoft'],
    description: 'Microsoft Corp. — large-cap tech stock.', startPrice: 380, annualReturn: 0.15, annualVolatility: 0.24 },
  { symbol: 'GOOGL', name: 'Alphabet Inc.', assetClass: 'stock', yfinance: 'GOOGL',
    aliases: ['GOOGL', 'GOOG', 'Google', 'Alphabet'],
    description: 'Alphabet Inc. — large-cap tech stock.', startPrice: 140, annualReturn: 0.13, annualVolatility: 0.26 },
  { symbol: 'AMZN', name: 'Amazon.com Inc.', assetClass: 'stock', yfinance: 'AMZN',
    aliases: ['AMZN', 'Amazon'],
    description: 'Amazon.com Inc. — large-cap tech/consumer.', startPrice: 150, annualReturn: 0.14, annualVolatility: 0.30 },
  { symbol: 'TSLA', name: 'Tesla Inc.', assetClass: 'stock', yfinance: 'TSLA',
    aliases: ['TSLA', 'Tesla'],
    description: 'Tesla Inc. — high-growth / high-volatility stock.', startPrice: 250, annualReturn: 0.30, annualVolatility: 0.58 },
  { symbol: 'NVDA', name: 'NVIDIA Corp.', assetClass: 'stock', yfinance: 'NVDA',
    aliases: ['NVDA', 'Nvidia'],
    description: 'NVIDIA Corp. — high-growth semiconductor.', startPrice: 480, annualReturn: 0.35, annualVolatility: 0.45 },
  { symbol: 'META', name: 'Meta Platforms', assetClass: 'stock', yfinance: 'META',
    aliases: ['META', 'Facebook', 'Meta'],
    description: 'Meta Platforms — social media / metaverse.', startPrice: 350, annualReturn: 0.18, annualVolatility: 0.35 },
  { symbol: 'INTC', name: 'Intel Corp.', assetClass: 'stock', yfinance: 'INTC',
    aliases: ['INTC', 'Intel'],
    description: 'Intel Corp. — semiconductor.', startPrice: 43, annualReturn: -0.05, annualVolatility: 0.32 },
  { symbol: 'AMD', name: 'Advanced Micro Devices', assetClass: 'stock', yfinance: 'AMD',
    aliases: ['AMD'],
    description: 'AMD — semiconductor.', startPrice: 170, annualReturn: 0.25, annualVolatility: 0.48 },
  { symbol: 'NFLX', name: 'Netflix Inc.', assetClass: 'stock', yfinance: 'NFLX',
    aliases: ['NFLX', 'Netflix'],
    description: 'Netflix Inc. — streaming media.', startPrice: 480, annualReturn: 0.18, annualVolatility: 0.38 },
  { symbol: 'DIS', name: 'Walt Disney Co.', assetClass: 'stock', yfinance: 'DIS',
    aliases: ['DIS', 'Disney'],
    description: 'Disney — media & entertainment.', startPrice: 95, annualReturn: 0.05, annualVolatility: 0.28 },
  { symbol: 'JPM', name: 'JPMorgan Chase & Co.', assetClass: 'stock', yfinance: 'JPM',
    aliases: ['JPM', 'JPMorgan'],
    description: 'JPMorgan Chase — mega-bank.', startPrice: 150, annualReturn: 0.10, annualVolatility: 0.22 },
];

// ── Resolver ────────────────────────────────────────────────────

/**
 * Normalize a user-typed symbol query: uppercase, strip separators
 * (/ - . = space), so "EUR/USD", "eur-usd", "eurusd.x" all become "EURUSD".
 */
export function normalizeSymbolQuery(query: string): string {
  return query.toUpperCase().replace(/[\/\-.\s=_]/g, '');
}

/**
 * Resolve a user-typed query to a canonical SymbolEntry.
 * Strategy:
 *  1. Exact match on canonical symbol (after normalization).
 *  2. Exact match on any alias (after normalization).
 *  3. Prefix match on canonical symbol (so "EUR" finds "EURUSD").
 *  4. Substring match on canonical symbol or name (so "Gold" finds XAUUSD).
 * Returns the first match, or null if nothing fits.
 */
export function resolveSymbol(query: string): SymbolEntry | null {
  const norm = normalizeSymbolQuery(query);
  if (!norm) return null;

  // 1. Exact canonical
  let hit = SYMBOL_DB.find((e) => normalizeSymbolQuery(e.symbol) === norm);
  if (hit) return hit;

  // 2. Exact alias
  for (const entry of SYMBOL_DB) {
    if (entry.aliases.some((a) => normalizeSymbolQuery(a) === norm)) return entry;
  }

  // 3. Prefix match on canonical (prefer shorter canonical = more specific)
  const prefixHits = SYMBOL_DB
    .filter((e) => normalizeSymbolQuery(e.symbol).startsWith(norm))
    .sort((a, b) => a.symbol.length - b.symbol.length);
  if (prefixHits.length > 0) return prefixHits[0];

  // 4. Substring on name (case-insensitive)
  const lower = query.toLowerCase();
  const nameHit = SYMBOL_DB.find((e) => e.name.toLowerCase().includes(lower));
  if (nameHit) return nameHit;

  return null;
}

/**
 * Search the database for a query — returns up to `limit` matches, ranked by
 * relevance (exact > prefix > substring). Used by the Combobox dropdown.
 */
export function searchSymbols(query: string, limit = 12): SymbolEntry[] {
  const norm = normalizeSymbolQuery(query);
  if (!norm) {
    // No query → return the "majors" + popular set, ordered by asset class.
    return SYMBOL_DB.slice(0, limit);
  }

  const scored: { entry: SymbolEntry; score: number }[] = [];
  for (const entry of SYMBOL_DB) {
    const canon = normalizeSymbolQuery(entry.symbol);
    const aliases = entry.aliases.map(normalizeSymbolQuery);
    const name = entry.name.toLowerCase();
    const lowerQuery = query.toLowerCase();

    let score = 0;
    if (canon === norm) score = 100;
    else if (aliases.includes(norm)) score = 95;
    else if (canon.startsWith(norm)) score = 80;
    else if (aliases.some((a) => a.startsWith(norm))) score = 75;
    else if (canon.includes(norm)) score = 60;
    else if (aliases.some((a) => a.includes(norm))) score = 55;
    else if (name.includes(lowerQuery)) score = 40;
    else if (entry.description.toLowerCase().includes(lowerQuery)) score = 20;

    if (score > 0) scored.push({ entry, score });
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => s.entry);
}

/** Find a SymbolEntry by its canonical symbol (exact). */
export function getSymbolEntry(symbol: string): SymbolEntry | undefined {
  return SYMBOL_DB.find((e) => e.symbol === symbol);
}

/** Asset-class badge color (Tailwind classes). */
export function assetClassColor(cls: AssetClass): string {
  switch (cls) {
    case 'forex':     return 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300';
    case 'index':     return 'bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300';
    case 'commodity': return 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300';
    case 'crypto':    return 'bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-300';
    case 'etf':      return 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300';
    case 'bond':      return 'bg-teal-100 text-teal-700 dark:bg-teal-950 dark:text-teal-300';
    case 'stock':     return 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300';
  }
}
