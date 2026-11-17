// ============================================================
// QuantForge – Core Type Definitions
// Event-driven backtesting engine types + extended Phase types
// ============================================================

/** Single OHLCV bar */
export interface OHLCVBar {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

/** Trade direction */
export type Direction = 'long' | 'short';

/** A completed round-trip trade */
export interface Trade {
  id: string;
  symbol: string;
  direction: Direction;
  entryDate: string;
  exitDate: string;
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  grossPnl: number;
  commission: number;
  slippageCost: number;
  netPnl: number;
  returnPct: number;
  holdingBars: number;
  entryReason: string;
  exitReason: string;
}

/** Equity curve point */
export interface EquityPoint {
  date: string;
  equity: number;
  drawdown: number;
  drawdownPct: number;
}

/** Comprehensive backtest metrics */
export interface BacktestMetrics {
  totalReturn: number;
  annualizedReturn: number;
  buyAndHoldReturn: number;
  alpha: number;
  maxDrawdown: number;
  maxDrawdownDuration: number;
  annualizedVolatility: number;
  downsideDeviation: number;
  sharpeRatio: number;
  sortinoRatio: number;
  calmarRatio: number;
  totalTrades: number;
  longTrades: number;
  shortTrades: number;
  winRate: number;
  longWinRate: number;
  shortWinRate: number;
  profitFactor: number;
  avgTrade: number;
  avgWin: number;
  avgLoss: number;
  maxConsecutiveWins: number;
  maxConsecutiveLosses: number;
  avgHoldingBars: number;
  winLossRatio: number;
  totalCommission: number;
  totalSlippage: number;
  expectancy: number;
  recoveryFactor: number;
  finalEquity?: number;
}

/** Full backtest result */
export interface BacktestResult {
  id: string;
  strategyName: string;
  symbol: string;
  startDate: string;
  endDate: string;
  initialCapital: number;
  finalEquity: number;
  equityCurve: EquityPoint[];
  trades: Trade[];
  metrics: BacktestMetrics;
  config: BacktestConfig;
  duration: number;
}

// ── SUPPORTED TIMEFRAMES ──────────────────────────────────────

/** Available timeframes for backtesting */
export type Timeframe = '1m' | '5m' | '15m' | '30m' | '1h' | '4h' | '1d' | '1w';

/** Timeframe configuration with metadata */
export interface TimeframeConfig {
  value: Timeframe;
  label: string;
  description: string;
  barsPerDay: number;       // How many bars in a trading day
  tradingDaysPerYear: number; // Effective trading days for calculations
}

/** All supported timeframes */
export const TIMEFRAME_PRESETS: TimeframeConfig[] = [
  { value: '1m', label: '1 Minute', description: 'High-frequency scalping', barsPerDay: 390, tradingDaysPerYear: 252 * 390 },
  { value: '5m', label: '5 Minutes', description: 'Intraday scalping', barsPerDay: 78, tradingDaysPerYear: 252 * 78 },
  { value: '15m', label: '15 Minutes', description: 'Short-term intraday', barsPerDay: 26, tradingDaysPerYear: 252 * 26 },
  { value: '30m', label: '30 Minutes', description: 'Medium intraday', barsPerDay: 13, tradingDaysPerYear: 252 * 13 },
  { value: '1h', label: '1 Hour', description: 'Hourly swing trading', barsPerDay: 6, tradingDaysPerYear: 252 * 6 },
  { value: '4h', label: '4 Hours', description: 'Swing/position trading', barsPerDay: 2, tradingDaysPerYear: 252 * 2 },
  { value: '1d', label: 'Daily', description: 'Position/day trading', barsPerDay: 1, tradingDaysPerYear: 252 },
  { value: '1w', label: 'Weekly', description: 'Long-term investing', barsPerDay: 0.2, tradingDaysPerYear: 52 },
];

/** Get timeframe config by value */
export function getTimeframeConfig(timeframe: Timeframe): TimeframeConfig {
  return TIMEFRAME_PRESETS.find(t => t.value === timeframe) ?? TIMEFRAME_PRESETS[6]; // Default to daily
}

/** Backtest configuration — NOW WITH TIMEFRAME ✅ */
// Find this interface in your types file and ADD the timeframe field:

export interface BacktestConfig {
  strategyId: string;
  symbol: string;
  startDate: string;
  endDate: string;
  initialCapital?: number;
  commissionPerTrade?: number;
  slippagePct?: number;
  positionSizePct?: number;
  /**
   * Risk per trade as a percent of equity (e.g. 1 = risk 1% of equity at the
   * stop). When set together with `stopLossPct`, enables risk-based position
   * sizing (overrides `positionSizePct`): size = (equity * riskPerTradePct/100)
   * / (entryPrice * stopLossPct/100). The trade is exited at the stop price.
   * 0 (or undefined) = disabled, falls back to `positionSizePct`.
   */
  riskPerTradePct?: number;
  /**
   * Stop-loss as a percent adverse move (e.g. 2 = exit if price moves 2%
   * against entry). Required for risk-based sizing. 0 (or undefined) = no
   * stop-loss exit (strategy signals only).
   */
  stopLossPct?: number;
  /**
   * Take-profit as a multiple of risk (R-multiple). E.g. 2 = exit at 2× the
   * stop-loss distance in the favorable direction. 0 (or undefined) = no
   * take-profit exit (strategy signals or stop-loss only).
   */
  takeProfitR?: number;
  strategyParams?: Record<string, number>;
  bars?: number;
  // ✅ ADD THIS FIELD:
  timeframe?: string;  // '1m' | '5m' | '15m' | '1h' | '4h' | '1d' | '1w'
  dataSource?: 'auto' | 'synthetic' | 'alpaca' | 'yfinance' | 'csv' | 'mt5';
  preFetchedBars?: OHLCVBar[];  // Pre-fetched bars (from Alpaca, etc.)
  /**
   * Engine selection for backtest execution:
   * - "custom" (default) — bar-by-bar loop backtester
   * - "nautilus" — nautilus-trader's Cython+Rust event-driven engine
   * - "vectorbt" — vectorbt's vectorized Portfolio API (fastest for path-
   *   independent strategies; ~100x faster than custom for optimization sweeps)
   */
  engine?: 'custom' | 'nautilus' | 'vectorbt';

}

/** Optimization result for a single parameter set */
export interface OptimizationResult {
  params: Record<string, number>;
  metrics: BacktestMetrics;
  finalEquity: number;
  totalReturn: number;
  sharpeRatio: number;
  maxDrawdown: number;
}

/** Parameter sensitivity data point */
export interface SensitivityPoint {
  paramValue: number;
  totalReturn: number;
  sharpeRatio: number;
  maxDrawdown: number;
  profitFactor: number;
  totalTrades: number;
  winRate: number;
}

/** Parameter sensitivity result for one parameter */
export interface SensitivityResult {
  paramName: string;
  baseValue: number;
  testedValues: SensitivityPoint[];
  range: { min: number; max: number; step: number };
}

/** Monte Carlo simulation result */
export interface MonteCarloResult {
  percentile5: number;
  percentile25: number;
  percentile50: number;
  percentile75: number;
  percentile95: number;
  meanFinalEquity: number;
  meanReturn: number;
  meanSharpe: number;
  meanMaxDrawdown: number;
  percentProfitable: number;
  simulations: number;
}

/** Strategy signal emitted by a strategy */
export type SignalType = 'BUY' | 'SELL' | 'EXIT_LONG' | 'EXIT_SHORT';

export interface StrategySignal {
  type: SignalType;
  bar: OHLCVBar;
  barIndex: number;
  reason: string;
  strength?: number;
}

/** Strategy parameter definition */
export interface StrategyParamDef {
  name: string;
  label: string;
  defaultValue: number;
  min: number;
  max: number;
  step: number;
  description: string;
}

/** Strategy definition */
export interface StrategyDefinition {
  id: string;
  name: string;
  description: string;
  category: string;
  paramDefs: StrategyParamDef[];
  defaultParams: Record<string, number>;
  generate: (bars: OHLCVBar[], params: Record<string, number>) => StrategySignal[];
  /** Optional: preferred timeframe for this strategy */
  preferredTimeframe?: Timeframe;
}

/** Position state for the engine */
export interface Position {
  direction: Direction;
  entryPrice: number;
  entryDate: string;
  entryBarIndex: number;
  quantity: number;
  entryReason: string;
}

/** DataWall enforcement — ensures causal data access */
export class DataWall {
  private bars: OHLCVBar[];
  private currentIndex: number;

  constructor(bars: OHLCVBar[]) {
    this.bars = bars;
    this.currentIndex = -1;
  }

  advance(): OHLCVBar | null {
    this.currentIndex++;
    return this.currentIndex < this.bars.length
      ? this.bars[this.currentIndex]
      : null;
  }

  getBars(): OHLCVBar[] {
    return this.bars.slice(0, this.currentIndex + 1);
  }

  getCurrentIndex(): number {
    return this.currentIndex;
  }

  getTotalBars(): number {
    return this.bars.length;
  }
}

// ── Rule-based Strategy Types ──

export type IndicatorType = 'sma' | 'ema' | 'rsi' | 'macd' | 'atr' | 'bb' | 'stoch' | 'adx' | 'kama' | 'supertrend' | 'donchian';

export type Operator = 'gt' | 'lt' | 'gte' | 'lte' | 'eq' | 'cross_above' | 'cross_below';

export interface IndicatorDef {
  type: IndicatorType;
  params: Record<string, number>;
  outputKey: string; // e.g. 'rsi_14', 'sma_20', 'bb_upper'
}

export interface Rule {
  indicatorA: string; // outputKey of indicator A
  indicatorB?: string; // outputKey of indicator B (or use value below)
  value?: number;     // literal threshold
  operator: Operator;
}

export type PositionSizingType = 'fixed_pct' | 'kelly' | 'atr_scaled' | 'risk_parity';

export interface PositionSizingConfig {
  type: PositionSizingType;
  fixedPct?: number;
  kellyFraction?: number;
  atrMultiplier?: number;
  riskPerTradePct?: number;
}

export interface PartialExit {
  triggerRule: Rule;
  exitPct: number; // percentage of position to close (0-100)
}

// ── Validation Gauntlet Types ──

export type ValidationStageKey =
  | 'in_sample' | 'out_of_sample' | 'significance' | 'monte_carlo'
  | 'deflated_sharpe' | 'cost_sensitivity' | 'parameter_robustness' | 'regime'
  | 'prop_firm';

export interface ValidationStageResult {
  stage: ValidationStageKey;
  status: 'pass' | 'fail' | 'warn';
  score: number;
  summary: string;
  details: Record<string, unknown>;
  /** Convenience alias for `stage`. Optional. */
  id?: string;
  /** Convenience alias for `details` as a string. Optional. */
  detail?: string;
  /** Convenience alias for `status === 'pass'`. Optional. */
  passed?: boolean;
}

export interface ValidationResult {
  stages: ValidationStageResult[];
  edgeScore: number;
  /** Convenience alias for `edgeScore`. Optional. */
  passed?: boolean;
  /** Human-readable summary of the validation gauntlet. Optional. */
  summary?: string;
}

export const VALIDATION_STAGE_META: { key: ValidationStageKey; title: string; short: string; description: string; gate: string }[] = [
  { key: 'in_sample', title: 'In-Sample Performance', short: 'IS Check', description: 'Runs the strategy on the full dataset. Must show positive risk-adjusted returns (Sharpe > 0.5) to proceed.', gate: 'Sharpe > 0.5 and total return > 0' },
  { key: 'out_of_sample', title: 'Out-of-Sample Decay', short: 'OOS Test', description: 'Splits data 70/30. The OOS Sharpe must retain at least 50% of the in-sample Sharpe, proving the edge generalizes.', gate: 'OOS/IS Sharpe ratio > 0.5' },
  { key: 'significance', title: 'Statistical Significance', short: 'T-Test', description: 'One-sample t-test on trade returns vs zero. A t-stat > 2.0 means the mean return is statistically different from zero.', gate: 't-statistic > 2.0' },
  { key: 'monte_carlo', title: 'Monte Carlo Resilience', short: 'MC Sim', description: 'Bootstrap 1000 equity curves by resampling trades with replacement. The 5th percentile final equity must exceed starting capital.', gate: 'P5 final equity > starting capital' },
  { key: 'deflated_sharpe', title: 'Deflated Sharpe Ratio', short: 'DSR', description: 'Adjusts the Sharpe ratio for the number of parameter variations tested. Accounts for multiple testing bias.', gate: 'Deflated Sharpe probability > 0.90' },
  { key: 'cost_sensitivity', title: 'Cost Stress Test', short: 'Cost 3x', description: 'Re-runs the backtest with commission and slippage multiplied by 3x. The strategy must still be profitable.', gate: 'Total return > 0 at 3x costs' },
  { key: 'parameter_robustness', title: 'Parameter Perturbation', short: 'Perturb', description: 'Perturbs each indicator period by ±10% and ±20%. The median neighbor Sharpe must retain at least 60% of the peak.', gate: 'Median neighbor/peak Sharpe > 0.6' },
  { key: 'regime', title: 'Regime Consistency', short: 'Regimes', description: 'Classifies bars into bull/sideways/bear regimes by 20-day momentum. Strategy must be profitable in at least 2 of 3 regimes.', gate: 'Positive in ≥ 2 of 3 regimes' },
  { key: 'prop_firm', title: 'Prop Firm Suitability', short: 'Prop Firm', description: 'Evaluates against prop firm constraints: daily drawdown limits, total drawdown limits, profit targets. Default benchmark: FTMO rules.', gate: 'Passes firm-specific constraints' },
];

// ── Phase Types (NEW) ──

/** Strategy version for version control */
export interface StrategyVersion {
  id: string;
  strategyId: string;
  version: number;
  code: string;
  paramsJson: string;
  changelog: string;
  sharpe: number;
  totalReturn: number;
  maxDrawdown: number;
  parentId: string | null;
  createdAt: string;
  /** Parsed params object (decoded from paramsJson). Optional convenience field. */
  params?: Record<string, any>;
  /** Snapshot of BacktestMetrics for this version. Optional. */
  metrics?: BacktestMetrics;
  /** Display label for the version (e.g. "v3 — RSI tuning"). Optional. */
  label?: string;
}

/** Walk-forward analysis window */
export interface WalkForwardWindow {
  windowIndex: number;
  inStart: string;
  inEnd: string;
  outStart: string;
  outEnd: string;
  inSharpe: number;
  outSharpe: number;
  inReturn: number;
  outReturn: number;
  decay: number; // outSharpe / inSharpe
  /** Convenience alias for `inStart`. Optional. */
  isStart?: string;
  /** Convenience alias for `inEnd`. Optional. */
  isEnd?: string;
  /** Convenience alias for `outStart`. Optional. */
  oosStart?: string;
  /** Convenience alias for `outEnd`. Optional. */
  oosEnd?: string;
  /** Convenience alias for `inSharpe`. Optional. */
  isSharpe?: number;
  /** Convenience alias for `outSharpe`. Optional. */
  oosSharpe?: number;
  /** Convenience alias for `decay`. Optional. */
  decayRatio?: number;
}

/** Portfolio backtest result */
export interface PortfolioBacktestResult {
  symbols: string[];
  weights: Record<string, number>;
  correlationMatrix: number[][];
  portfolioEquity: EquityPoint[];
  portfolioMetrics: BacktestMetrics;
}

/** Risk rule */
export interface RiskRule {
  id: string;
  name: string;
  maxPositionPct: number;
  maxLeverage: number;
  dailyLossLimit: number;
  maxDrawdownPct: number;
  maxOpenPositions: number;
  maxCorrelation: number;
  isActive: boolean;
}

/** Risk check result */
export interface RiskCheckResult {
  passed: boolean;
  violations: string[];
  killSwitch?: boolean;
  checkedAt?: string;
}

/** Stress test window definition */
export interface StressTestWindow {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  description: string;
}

/** Stress test result for a single window */
export interface StressTestResult {
  windowId: string;
  totalReturn: number;
  maxDrawdown: number;
  sharpeRatio: number;
  trades: number;
  status: 'pass' | 'fail';
  /** Display name for the stress test window. Optional. */
  name?: string;
  /** Convenience alias for `status === 'pass'`. Optional. */
  passed?: boolean;
}

/** Market regime type — includes both HMM-internal labels and panel-friendly labels */
export type RegimeType = 'trending' | 'mean_reverting' | 'high_vol' | 'low_vol' | 'bull' | 'bear' | 'sideways';

/** Regime period classification */
export interface RegimePeriod {
  startDate: string;
  endDate: string;
  regime: RegimeType;
  confidence: number;
  /** Total return over this regime window (fraction, e.g. 0.05 = 5%). Optional. */
  returnPct?: number;
  /** Sharpe ratio over this regime window. Optional. */
  sharpe?: number;
  /** Number of trades in this regime window. Optional. */
  tradeCount?: number;
}

/** Alert configuration */
export interface AlertConfig {
  id: string;
  type: string;
  severity: 'info' | 'warning' | 'critical';
  threshold: number;
  channel: 'toast' | 'webhook' | 'email';
  webhookUrl: string;
  isActive: boolean;
  /** Convenience alias for `isActive`. Optional. */
  enabled?: boolean;
}

/** Alert event */
export interface AlertEvent {
  id: string;
  configId?: string;
  message: string;
  severity: 'info' | 'warning' | 'critical';
  triggeredAt: string;
  isRead?: boolean;
  /** Convenience alias for `type`. Some callers send `alertType` instead of using `configId`. Optional. */
  alertType?: string;
}

/** Optimization method */
export type OptimizationMethod = 'grid' | 'random' | 'bayesian';

/** Optimization grid result */
export interface OptimizationGridResult {
  method: OptimizationMethod;
  paramRanges: Record<string, { min: number; max: number; step: number }>;
  results: { params: Record<string, number>; sharpe: number; totalReturn: number; maxDrawdown: number; trades: number; sharpeRatio?: number; finalEquity?: number; metrics?: BacktestMetrics }[];
  overfitScore: number;
  bestParams: Record<string, number>;
  /** 2D heatmap points (filled by 2-param grid search). Optional. */
  points?: { x: number; y: number; sharpe: number; returnPct: number; maxDrawdown?: number; trades?: number }[];
  /** Parameter name on the X axis of the heatmap. Optional. */
  paramNameX?: string;
  /** Parameter name on the Y axis of the heatmap. Optional. */
  paramNameY?: string;
}

/** Backtest replay step */
export interface ReplayStep {
  barIndex: number;
  bar: OHLCVBar;
  signal: StrategySignal | null;
  position: Position | null;
  equity: number;
  drawdown: number;
  indicators: Record<string, number>;
}

/** Performance attribution */
export interface PerformanceAttribution {
  totalReturn: number;
  factors: { name: string; contribution: number; weight: number }[];
  /** Total fraction of variance explained by the factor model (0-1). Optional. */
  totalExplained?: number;
  /** Unexplained residual return fraction. Optional. */
  residual?: number;
}
