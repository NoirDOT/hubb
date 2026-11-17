// ─── ICT Scanner Types ──────────────────────────────────────────────────────
//
// Central type definitions for the ICT/SMC scanner subsystem.
// Consumed by: lib/ict-scanner/*, routes/quantforge/IctScannerPage, app/api/ict-scanner/*

// ─── Primitives ─────────────────────────────────────────────────────────────

export type IctDirection = 'LONG' | 'SHORT';

export type IctKillzone = 'london' | 'new_york' | 'asian' | 'off_session';

export type IctStrategyStatus = 'active' | 'testing' | 'archived';

// ─── Signal ─────────────────────────────────────────────────────────────────

export interface IctSignal {
  id?: string;
  type?: 'ob' | 'fvg' | 'liquidity' | 'breaker';
  direction: 'bullish' | 'bearish' | 'LONG' | 'SHORT';
  timestamp?: string;
  price?: number;
  confidence?: number;
  label?: string;
  /** Strategy that generated this signal */
  strategyId?: string;
  /** Instrument symbol */
  symbol?: string;
  /** Killzone when signal was detected */
  killzone?: IctKillzone;
  /** Suggested entry price */
  entry?: number;
  /** Stop loss price */
  stop?: number;
  /** Take profit / target price */
  target?: number;
  /** Risk-reward ratio */
  rr?: number;
  sl?: number;
  tp?: number;
  reason?: string;
  timeframe?: string;
  strategy?: string;
  strategyName?: string;
}

// ─── OHLCV Bar ──────────────────────────────────────────────────────────────

export interface IctBar {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  timestamp?: number;
}

export interface IctEnrichedBar extends IctBar {
  /** 14-period Average True Range */
  atr14: number;
  /** 20-period EMA */
  ema20: number;
  /** 50-period EMA */
  ema50: number;
  /** Previous Daily High */
  pdh: number;
  /** Previous Daily Low */
  pdl: number;
  pdPosition?: number;
  pdZone?: "premium" | "discount" | "equilibrium";
  atr?: number;
}

// ─── Strategy ───────────────────────────────────────────────────────────────

export interface IctStrategy {
  id: string;
  name: string;
  concept: string;
  category: string;
  timeframe: string;
  instruments: string[];
  entryRules: string[];
  invalidation: string;
  rMultiple: number;
  winRate: number;
  sampleSize: number;
  confidence: number;
  tags: string[];
  status: IctStrategyStatus;
}

// ─── Scan Config ────────────────────────────────────────────────────────────

export interface IctScanConfig {
  strategies?: string[];
  instruments?: string[];
  timeframe?: string;
  minConfidence?: number;
}

// ─── Scan Result ────────────────────────────────────────────────────────────

export interface IctScanResult {
  id: string;
  timestamp: string;
  timeframe: string;
  symbolsScanned: number;
  strategiesChecked: number;
  totalSignals: number;
  signals: IctSignal[];
  config: IctScanConfig;
  killzone: IctKillzone;
  signalsBySymbol: Record<string, number>;
  source: 'live' | 'sample';
}

// ─── API Response Shapes ────────────────────────────────────────────────────

export interface IctScannerResponse {
  scan: IctScanResult | null;
  strategies: IctStrategy[];
  source: 'live' | 'sample';
}

export interface IctScanDetailResponse {
  scan: IctScanResult;
}

export interface IctStrategiesResponse {
  strategies: IctStrategy[];
  count: number;
}
