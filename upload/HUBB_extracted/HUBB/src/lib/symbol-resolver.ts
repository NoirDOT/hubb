/**
 * QuantForge — Smart Symbol Resolver (TypeScript)
 *
 * Mirrors the Python engine's symbol_resolver.py.
 * Normalizes user-entered ticker symbols into Yahoo Finance-compatible format.
 *
 * Handles:
 *   - Forex pairs: EURUSD → EURUSD=X, EUR/USD → EURUSD=X, EUR-USD → EURUSD=X
 *   - Crypto: BTC → BTC-USD, ETH → ETH-USD, BTCUSD → BTC-USD
 *   - Indices: SPX → ^GSPC, NDX → ^NDX, VIX → ^VIX
 *   - Stocks/ETFs: passed through as-is (upper-cased)
 */

const FOREX_CURRENCIES = new Set([
  'USD', 'EUR', 'GBP', 'JPY', 'CHF', 'AUD', 'NZD', 'CAD',
  'SEK', 'NOK', 'DKK', 'SGD', 'HKD', 'ZAR', 'MXN', 'BRL',
  'CNY', 'INR', 'KRW', 'TWD', 'THB', 'TRY', 'PLN', 'CZK',
  'HUF', 'ILS', 'PHP', 'MYR', 'IDR', 'SAR', 'AED', 'CLP',
  'COP', 'PEN', 'ARS', 'RUB', 'RON', 'BGN', 'HRK', 'ISK',
  // Commodity pseudo-currencies (Yahoo Finance treats them as forex)
  'XAU', 'XAG', 'XPT', 'XPD',
]);

const CRYPTO_BASES = new Set([
  'BTC', 'ETH', 'XRP', 'LTC', 'BCH', 'ADA', 'DOT', 'LINK',
  'XLM', 'DOGE', 'UNI', 'SOL', 'MATIC', 'AVAX', 'ATOM', 'FTT',
  'ALGO', 'NEAR', 'APT', 'ARB', 'OP', 'SHIB', 'PEPE', 'FIL',
  'ETC', 'XMR', 'EOS', 'AAVE', 'MKR', 'SNX', 'COMP', 'YFI',
  'SAND', 'MANA', 'AXS', 'CRV', 'LDO', 'RUNE', 'INJ', 'SEI',
  'SUI', 'TIA', 'JUP', 'WIF', 'BNB', 'TRX', 'TON', 'HBAR',
  'VET', 'ICP', 'FET', 'RENDER', 'IMX', 'ENS',
]);

const INDEX_ALIASES: Record<string, string> = {
  SPX: '^GSPC', SP500: '^GSPC', 'S&P500': '^GSPC', SANDP500: '^GSPC',
  NDX: '^NDX', NASDAQ100: '^NDX', NDQ: '^NDX',
  DJI: '^DJI', DOW: '^DJI', DOW30: '^DJI',
  VIX: '^VIX', RUT: '^RUT', RUSSELL2000: '^RUT',
  FTSE: '^FTSE', FTSE100: '^FTSE',
  DAX: '^GDAXI', CAC: '^FCHI', CAC40: '^FCHI',
  IBEX: '^IBEX', SMI: '^SSMI',
  NIKKEI: '^N225', NIKKEI225: '^N225',
  HSI: '^HSI', HANGSENG: '^HSI',
  SSE: '000001.SS', SHANGHAI: '000001.SS',
  ASX200: '^AXJO', NSEI: '^NSEI', NIFTY50: '^NSEI', SENSEX: '^BSESN',
  GDOW: '^GDOW', GSPTSE: '^GSPTSE',
};

export interface ResolvedSymbol {
  original: string;
  resolved: string;
  asset_type: 'forex' | 'crypto' | 'index' | 'stock' | 'etf';
  display: string;
  quote_currency: string;
}

function isForexPair(symbol: string): boolean {
  if (symbol.length !== 6) return false;
  const base = symbol.slice(0, 3);
  const quote = symbol.slice(3);
  return FOREX_CURRENCIES.has(base) && FOREX_CURRENCIES.has(quote);
}

function isCryptoPair(symbol: string): string | null {
  if (CRYPTO_BASES.has(symbol)) return symbol;
  const quotes = ['USDT', 'BUSD', 'USD', 'EUR', 'GBP', 'BTC', 'ETH'];
  for (const quote of quotes) {
    if (symbol.endsWith(quote) && symbol.length > quote.length) {
      const base = symbol.slice(0, -quote.length);
      if (CRYPTO_BASES.has(base)) return base;
    }
  }
  return null;
}

export function resolveSymbol(raw: string): ResolvedSymbol {
  const original = raw.trim();
  const symbol = original.toUpperCase().replace(/\s+/g, '');

  // Already in Yahoo Finance forex format: EURUSD=X
  if (symbol.endsWith('=X')) {
    const base = symbol.replace('=X', '');
    if (isForexPair(base)) {
      return {
        original, resolved: symbol, asset_type: 'forex',
        display: `${base.slice(0, 3)}/${base.slice(3)}`, quote_currency: base.slice(3),
      };
    }
  }

  // Already ^GSPC, ^NDX, etc.
  if (symbol.startsWith('^')) {
    return { original, resolved: symbol, asset_type: 'index', display: symbol, quote_currency: 'USD' };
  }

  // Already BTC-USD, ETH-USD, etc. — or forex like EUR-USD → EURUSD=X
  if (symbol.includes('-')) {
    const parts = symbol.split('-');
    if (parts.length === 2) {
      // Check forex first: EUR-USD → EURUSD=X
      if (FOREX_CURRENCIES.has(parts[0]) && FOREX_CURRENCIES.has(parts[1])) {
        return {
          original, resolved: `${parts[0]}${parts[1]}=X`, asset_type: 'forex',
          display: `${parts[0]}/${parts[1]}`, quote_currency: parts[1],
        };
      }
      // Crypto: BTC-USD
      if (CRYPTO_BASES.has(parts[0])) {
        return {
          original, resolved: symbol, asset_type: 'crypto',
          display: `${parts[0]}/${parts[1]}`, quote_currency: parts[1],
        };
      }
    }
    return { original, resolved: symbol, asset_type: 'stock', display: symbol, quote_currency: 'USD' };
  }

  // Index aliases
  if (INDEX_ALIASES[symbol]) {
    return { original, resolved: INDEX_ALIASES[symbol], asset_type: 'index', display: symbol, quote_currency: 'USD' };
  }

  // Slash-separated forex: EUR/USD → EURUSD=X
  if (symbol.includes('/')) {
    const parts = symbol.split('/');
    if (parts.length === 2) {
      const [base, quote] = parts;
      if (FOREX_CURRENCIES.has(base) && FOREX_CURRENCIES.has(quote)) {
        return {
          original, resolved: `${base}${quote}=X`, asset_type: 'forex',
          display: `${base}/${quote}`, quote_currency: quote,
        };
      }
    }
  }

  // Dot-separated forex: EUR.USD → EURUSD=X
  if (symbol.includes('.')) {
    const parts = symbol.split('.');
    if (parts.length === 2) {
      const [base, quote] = parts;
      if (FOREX_CURRENCIES.has(base) && FOREX_CURRENCIES.has(quote)) {
        return {
          original, resolved: `${base}${quote}=X`, asset_type: 'forex',
          display: `${base}/${quote}`, quote_currency: quote,
        };
      }
      return { original, resolved: symbol, asset_type: 'stock', display: symbol, quote_currency: 'USD' };
    }
  }

  // 6-char no-separator forex: EURUSD → EURUSD=X
  if (isForexPair(symbol)) {
    return {
      original, resolved: `${symbol}=X`, asset_type: 'forex',
      display: `${symbol.slice(0, 3)}/${symbol.slice(3)}`, quote_currency: symbol.slice(3),
    };
  }

  // Crypto: BTC → BTC-USD, BTCUSD → BTC-USD
  const cryptoBase = isCryptoPair(symbol);
  if (cryptoBase) {
    return {
      original, resolved: `${cryptoBase}-USD`, asset_type: 'crypto',
      display: `${cryptoBase}/USD`, quote_currency: 'USD',
    };
  }

  // Default: stock/ETF
  return { original, resolved: symbol, asset_type: 'stock', display: symbol, quote_currency: 'USD' };
}

export function resolveToYfinance(raw: string): string {
  return resolveSymbol(raw).resolved;
}
