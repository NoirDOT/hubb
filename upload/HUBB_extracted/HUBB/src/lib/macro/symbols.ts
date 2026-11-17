export interface MacroSymbol {
  yahoo: string;
  label: string;
  category: 'equities' | 'volatility' | 'rates' | 'fx' | 'commodities' | 'crypto';
  unit?: string;
  decimals?: number;
}

export const DEFAULT_SYMBOLS: MacroSymbol[] = [
  { yahoo: '^GSPC',  label: 'S&P 500',      category: 'equities',    decimals: 2 },
  { yahoo: '^IXIC',  label: 'NASDAQ',        category: 'equities',    decimals: 2 },
  { yahoo: '^DJI',   label: 'DOW',           category: 'equities',    decimals: 2 },
  { yahoo: '^RUT',   label: 'Russell 2000',  category: 'equities',    decimals: 2 },
  { yahoo: '^VIX',   label: 'VIX',           category: 'volatility',  decimals: 2 },
  { yahoo: '^IRX',   label: '13W T-Bill',    category: 'rates',       unit: '%', decimals: 3 },
  { yahoo: '^FVX',   label: '5Y Treasury',    category: 'rates',       unit: '%', decimals: 3 },
  { yahoo: '^TNX',   label: '10Y Treasury',   category: 'rates',       unit: '%', decimals: 3 },
  { yahoo: '^TYX',   label: '30Y Treasury',   category: 'rates',       unit: '%', decimals: 3 },
  { yahoo: 'DX-Y.NYB',  label: 'DXY',          category: 'fx',          decimals: 3 },
  { yahoo: 'EURUSD=X',  label: 'EUR/USD',      category: 'fx',          decimals: 4 },
  { yahoo: 'GBPUSD=X',  label: 'GBP/USD',      category: 'fx',          decimals: 4 },
  { yahoo: 'USDJPY=X',  label: 'USD/JPY',      category: 'fx',          decimals: 2 },
  { yahoo: 'GC=F',   label: 'Gold',          category: 'commodities', unit: '$', decimals: 2 },
  { yahoo: 'CL=F',   label: 'WTI Crude',     category: 'commodities', unit: '$', decimals: 2 },
  { yahoo: 'NG=F',   label: 'Nat Gas',       category: 'commodities', unit: '$', decimals: 3 },
  { yahoo: 'HG=F',   label: 'Copper',        category: 'commodities', unit: '$', decimals: 3 },
  { yahoo: 'BTC-USD', label: 'Bitcoin',       category: 'crypto',      unit: '$', decimals: 0 },
];
