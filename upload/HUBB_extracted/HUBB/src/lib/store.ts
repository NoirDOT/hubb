// ============================================================
// QuantForge – Store with Timeframe Support 🆕
// ============================================================

import { create } from 'zustand';
import type {
  StrategyDefinition,
  BacktestResult,
  OptimizationResult,
  SensitivityResult,
  MonteCarloResult,
  ValidationResult,
  StrategyVersion,
  WalkForwardWindow,
  PortfolioBacktestResult,
  RiskRule,
  RiskCheckResult,
  StressTestResult,
  StressTestWindow,
  OptimizationGridResult,
  ReplayStep,
  PerformanceAttribution,
  RegimePeriod,
  AlertConfig,
  AlertEvent,
  Timeframe, // 🆕
} from '@/lib/backtest/types';

export interface AppState {
  // Strategy & symbol selection
  strategies: StrategyDefinition[];
  symbols: {
    symbol: string;
    description: string;
    startPrice: number;
    annualReturn: number;
    annualVolatility: number;
  }[];
  selectedStrategyId: string | null;
  strategyParams: Record<string, number>;

  // Config
  selectedSymbol: string;
  startDate: string;
  endDate: string;
  initialCapital: number;
  commissionPerTrade: number;
  slippagePct: number;
  positionSizePct: number;
  /** Risk per trade % (0 = disabled, uses positionSizePct). 1 = risk 1% of equity at stop. */
  riskPerTradePct: number;
  /** Stop-loss % (0 = disabled). 2 = exit on 2% adverse move. Required to activate risk sizing. */
  stopLossPct: number;
  /** Take-profit as R-multiple (0 = disabled). 2 = exit at 2× stop distance. */
  takeProfitR: number;
  
  // 🆕 Timeframe for backtesting
  selectedTimeframe: Timeframe;

  // Backtest
  backtestResult: BacktestResult | null;
  isRunning: boolean;

  // UI
  activeTab: string;

  // Optimization
  optimizationResults: OptimizationResult[];
  isOptimizing: boolean;

  // Sensitivity
  sensitivityResults: SensitivityResult[];

  // Monte Carlo
  monteCarloResult: MonteCarloResult | null;
  isAnalyzing: boolean;

  // Validation
  validationResult: ValidationResult | null;
  isValidating: boolean;

  // NEW Phase state
  strategyVersions: StrategyVersion[];
  selectedVersionId: string | null;

  walkForwardResults: WalkForwardWindow[];
  isWalkForwardRunning: boolean;

  portfolioResult: PortfolioBacktestResult | null;
  isPortfolioRunning: boolean;

  riskRules: RiskRule[];
  riskCheckResult: RiskCheckResult | null;
  killSwitchActive: boolean;

  stressTestResults: StressTestResult[];
  isStressTesting: boolean;

  optimizationGridResult: OptimizationGridResult | null;
  isOptimizationGridRunning: boolean;

  replaySteps: ReplayStep[];
  replayIndex: number;
  isReplaying: boolean;

  performanceAttribution: PerformanceAttribution | null;
  isAttributing: boolean;

  regimePeriods: RegimePeriod[];
  isDetectingRegime: boolean;

  alertConfigs: AlertConfig[];
  alertEvents: AlertEvent[];
  isAlertConfiguring: boolean;

  activeDeploymentTab: string;

  // Data Source
  dataSourceMode: 'auto' | 'mt5' | 'alpaca' | 'yfinance' | 'csv' | 'synthetic';
  alpacaApiKey: string;
  alpacaApiSecret: string;
  alpacaIsPaper: boolean;
  alpacaConnected: boolean;
  yfinanceSymbol: string;
  csvFileName: string | null;
  csvData: any[] | null;
  isFetchingData: boolean;

  // Tournament
  tournamentResult: any | null;
  isTournamentRunning: boolean;
  tournamentHistory: any[];

  // AI Agent
  aiGeneratedStrategy: any | null;
  aiExplanation: any | null;
  isAiGenerating: boolean;

  // Paper Trading
  paperPositions: any[];
  paperTradeLog: any[];
  isPaperTrading: boolean;
  paperKillSwitch: boolean;

  // Python Engine
  pythonEngineConnected: boolean;

  // Strategy Import
  customStrategies: StrategyDefinition[];
  importNotification: {
    type: 'success' | 'error' | 'info';
    message: string;
    strategyName?: string;
    timestamp: number;
  } | null;
  isImporting: boolean;

  // Engine mode
  engineMode?: "custom" | "nautilus";

  // Global
  error: string | null;
}

export interface AppActions {
  setStrategies: (strategies: StrategyDefinition[]) => void;
  setSymbols: (
    symbols: {
      symbol: string;
      description: string;
      startPrice: number;
      annualReturn: number;
      annualVolatility: number;
    }[]
  ) => void;
  selectStrategy: (id: string) => void;
  updateParam: (name: string, value: number) => void;
  setConfig: (
    config: Partial<
      Pick<
        AppState,
        | 'selectedSymbol'
        | 'startDate'
        | 'endDate'
        | 'initialCapital'
        | 'commissionPerTrade'
        | 'slippagePct'
        | 'positionSizePct'
        | 'riskPerTradePct'
        | 'stopLossPct'
        | 'takeProfitR'
        | 'selectedTimeframe' // 🆕
      >
    >
  ) => void;
  setBacktestResult: (result: BacktestResult | null) => void;
  setIsRunning: (running: boolean) => void;
  setActiveTab: (tab: string) => void;
  setOptimizationResults: (results: OptimizationResult[]) => void;
  setIsOptimizing: (optimizing: boolean) => void;
  addSensitivityResult: (result: SensitivityResult) => void;
  clearSensitivityResults: () => void;
  setMonteCarloResult: (result: MonteCarloResult | null) => void;
  setIsAnalyzing: (analyzing: boolean) => void;
  setValidationResult: (result: ValidationResult | null) => void;
  setIsValidating: (validating: boolean) => void;
  setError: (error: string | null) => void;

  // NEW Phase actions
  setStrategyVersions: (versions: StrategyVersion[]) => void;
  addStrategyVersion: (version: StrategyVersion) => void;
  setSelectedVersionId: (id: string | null) => void;

  setWalkForwardResults: (results: WalkForwardWindow[]) => void;
  setIsWalkForwardRunning: (running: boolean) => void;

  setPortfolioResult: (result: PortfolioBacktestResult | null) => void;
  setIsPortfolioRunning: (running: boolean) => void;

  setRiskRules: (rules: RiskRule[]) => void;
  setRiskCheckResult: (result: RiskCheckResult | null) => void;
  setKillSwitchActive: (active: boolean) => void;

  setStressTestResults: (results: StressTestResult[]) => void;
  setIsStressTesting: (testing: boolean) => void;

  setOptimizationGridResult: (result: OptimizationGridResult | null) => void;
  setIsOptimizationGridRunning: (running: boolean) => void;

  setReplaySteps: (steps: ReplayStep[]) => void;
  setReplayIndex: (index: number) => void;
  setIsReplaying: (replaying: boolean) => void;

  setPerformanceAttribution: (attribution: PerformanceAttribution | null) => void;
  setIsAttributing: (attributing: boolean) => void;

  setRegimePeriods: (periods: RegimePeriod[]) => void;
  setIsDetectingRegime: (detecting: boolean) => void;

  setAlertConfigs: (configs: AlertConfig[]) => void;
  setAlertEvents: (events: AlertEvent[]) => void;
  addAlertEvent: (event: AlertEvent) => void;
  /** Convenience alias for `setAlertConfigs([...configs, newConfig])`. */
  addAlertConfig: (config: AlertConfig) => void;
  /** Patch an existing alert config in-place by id. */
  updateAlertConfig: (id: string, patch: Partial<AlertConfig>) => void;
  setIsAlertConfiguring: (configuring: boolean) => void;

  setActiveDeploymentTab: (tab: string) => void;

  // Data Source actions
  setDataSourceMode: (mode: 'synthetic' | 'alpaca' | 'yfinance' | 'csv') => void;
  setAlpacaApiKey: (key: string) => void;
  setAlpacaApiSecret: (secret: string) => void;
  setAlpacaIsPaper: (paper: boolean) => void;
  setAlpacaConnected: (connected: boolean) => void;
  setYfinanceSymbol: (symbol: string) => void;
  setCsvFileName: (name: string | null) => void;
  setCsvData: (data: any[] | null) => void;
  setIsFetchingData: (fetching: boolean) => void;

  // Tournament actions
  setTournamentResult: (result: any | null) => void;
  setIsTournamentRunning: (running: boolean) => void;
  setTournamentHistory: (history: any[]) => void;

  // AI Agent actions
  setAiGeneratedStrategy: (strategy: any | null) => void;
  setAiExplanation: (explanation: any | null) => void;
  setIsAiGenerating: (generating: boolean) => void;

  // Paper Trading actions
  setPaperPositions: (positions: any[]) => void;
  setPaperTradeLog: (log: any[]) => void;
  setIsPaperTrading: (trading: boolean) => void;
  setPaperKillSwitch: (active: boolean) => void;

  // Python Engine actions
  setPythonEngineConnected: (connected: boolean) => void;

  // Strategy Import actions
  addCustomStrategy: (strategy: StrategyDefinition) => void;
  removeCustomStrategy: (id: string) => void;
  setImportNotification: (notification: AppState['importNotification']) => void;
  clearImportNotification: () => void;
  setIsImporting: (importing: boolean) => void;
}

export const useAppStore = create<AppState & AppActions>()((set) => ({
  // Strategy & symbol selection
  strategies: [],
  symbols: [],
  selectedStrategyId: null,
  strategyParams: {},

  // Config
  selectedSymbol: 'SPY',
  startDate: '2023-06-01',
  endDate: '2025-06-01',
  initialCapital: 100000,
  commissionPerTrade: 1.0,
  slippagePct: 0.001,
  positionSizePct: 95,
  // Risk-per-trade sizing — both 0 means "disabled" (use positionSizePct).
  // When both > 0 (e.g. risk 1%, stop 2%), the engine sizes positions so the
  // loss at the stop equals riskPerTradePct of equity, and exits at the stop.
  riskPerTradePct: 0,
  stopLossPct: 0,
  takeProfitR: 0,

  // 🆕 Timeframe - default to 1h for better testing of strategies like SAR
  // Default timeframe: 1d (daily) — works with yfinance out of the box.
  // Was '1h' (intraday) which requires MT5 — fails if the bridge isn't running.
  selectedTimeframe: '1d',

  // Backtest
  backtestResult: null,
  isRunning: false,

  // UI
  activeTab: 'backtest',

  // Optimization
  optimizationResults: [],
  isOptimizing: false,

  // Sensitivity
  sensitivityResults: [],

  // Monte Carlo
  monteCarloResult: null,
  isAnalyzing: false,

  // Validation
  validationResult: null,
  isValidating: false,

  // NEW Phase state
  strategyVersions: [],
  selectedVersionId: null,

  walkForwardResults: [],
  isWalkForwardRunning: false,

  portfolioResult: null,
  isPortfolioRunning: false,

  riskRules: [
    {
      id: 'position-size',
      name: 'Max Position Size',
      maxPositionPct: 25,
      maxLeverage: 1,
      dailyLossLimit: 0.05,
      maxDrawdownPct: 0.10,
      maxOpenPositions: 5,
      maxCorrelation: 0.7,
      isActive: true,
    },
  ],
  riskCheckResult: null,
  killSwitchActive: false,

  stressTestResults: [],
  isStressTesting: false,

  optimizationGridResult: null,
  isOptimizationGridRunning: false,

  replaySteps: [],
  replayIndex: 0,
  isReplaying: false,

  performanceAttribution: null,
  isAttributing: false,

  regimePeriods: [],
  isDetectingRegime: false,

  alertConfigs: [],
  alertEvents: [],
  isAlertConfiguring: false,

  activeDeploymentTab: 'risk',

  // Data Source — default to 'yfinance' so backtests work out of the box
  // without needing MT5 or Alpaca keys. The user can switch to 'mt5' or
  // 'alpaca' manually if they have those configured. 'auto' resolves to
  // mt5 for intraday timeframes, which fails if the MT5 bridge isn't running.
  dataSourceMode: 'yfinance',
  alpacaApiKey: '',
  alpacaApiSecret: '',
  alpacaIsPaper: true,
  alpacaConnected: false,
  yfinanceSymbol: '',
  csvFileName: null,
  csvData: null,
  isFetchingData: false,

  // Global
  error: null,

  // ── Actions ──

  setStrategies: (strategies) => set({ strategies }),

  setSymbols: (symbols) => set({ symbols }),

  selectStrategy: (id) => {
    const state = useAppStore.getState();
    const strategy = state.strategies.find((s) => s.id === id);
    const defaultParams: Record<string, number> = {};
    if (strategy) {
      for (const pd of strategy.paramDefs) {
        defaultParams[pd.name] = strategy.defaultParams[pd.name] ?? pd.defaultValue;
      }
    }
    
    // 🆕 Auto-set timeframe if strategy has preferred timeframe
    const newTimeframe = strategy?.preferredTimeframe ?? state.selectedTimeframe;
    
    set({
      selectedStrategyId: id,
      strategyParams: defaultParams,
      selectedTimeframe: newTimeframe, // 🆕 Update timeframe
      backtestResult: null,
      optimizationResults: [],
      sensitivityResults: [],
      monteCarloResult: null,
      validationResult: null,
      error: null,
    });
  },

  updateParam: (name, value) =>
    set((state) => ({
      strategyParams: { ...state.strategyParams, [name]: value },
    })),

  setConfig: (config) => set((state) => ({ ...state, ...config })),

  setBacktestResult: (result) => set({ backtestResult: result }),

  setIsRunning: (running) => set({ isRunning: running }),

  setActiveTab: (tab) => set({ activeTab: tab }),

  setOptimizationResults: (results) => set({ optimizationResults: results }),

  setIsOptimizing: (optimizing) => set({ isOptimizing: optimizing }),

  addSensitivityResult: (result) =>
    set((state) => ({
      sensitivityResults: [...state.sensitivityResults, result],
    })),

  clearSensitivityResults: () => set({ sensitivityResults: [] }),

  setMonteCarloResult: (result) => set({ monteCarloResult: result }),

  setIsAnalyzing: (analyzing) => set({ isAnalyzing: analyzing }),

  setValidationResult: (result) => set({ validationResult: result }),

  setIsValidating: (validating) => set({ isValidating: validating }),

  setError: (error) => set({ error }),

  // NEW Phase actions
  setStrategyVersions: (versions) => set({ strategyVersions: versions }),
  addStrategyVersion: (version) =>
    set((state) => ({ strategyVersions: [...state.strategyVersions, version] })),
  setSelectedVersionId: (id) => set({ selectedVersionId: id }),

  setWalkForwardResults: (results) => set({ walkForwardResults: results }),
  setIsWalkForwardRunning: (running) => set({ isWalkForwardRunning: running }),

  setPortfolioResult: (result) => set({ portfolioResult: result }),
  setIsPortfolioRunning: (running) => set({ isPortfolioRunning: running }),

  setRiskRules: (rules) => set({ riskRules: rules }),
  setRiskCheckResult: (result) => set({ riskCheckResult: result }),
  setKillSwitchActive: (active) => set({ killSwitchActive: active }),

  setStressTestResults: (results) => set({ stressTestResults: results }),
  setIsStressTesting: (testing) => set({ isStressTesting: testing }),

  setOptimizationGridResult: (result) => set({ optimizationGridResult: result }),
  setIsOptimizationGridRunning: (running) => set({ isOptimizationGridRunning: running }),

  setReplaySteps: (steps) => set({ replaySteps: steps }),
  setReplayIndex: (index) => set({ replayIndex: index }),
  setIsReplaying: (replaying) => set({ isReplaying: replaying }),

  setPerformanceAttribution: (attribution) => set({ performanceAttribution: attribution }),
  setIsAttributing: (attributing) => set({ isAttributing: attributing }),

  setRegimePeriods: (periods) => set({ regimePeriods: periods }),
  setIsDetectingRegime: (detecting) => set({ isDetectingRegime: detecting }),

  setAlertConfigs: (configs) => set({ alertConfigs: configs }),
  setAlertEvents: (events) => set({ alertEvents: events }),
  addAlertEvent: (event) =>
    set((state) => ({ alertEvents: [...state.alertEvents, event] })),
  addAlertConfig: (config) =>
    set((state) => ({ alertConfigs: [...state.alertConfigs, config] })),
  updateAlertConfig: (id, patch) =>
    set((state) => ({
      alertConfigs: state.alertConfigs.map((c) =>
        c.id === id ? { ...c, ...patch } : c
      ),
    })),
  setIsAlertConfiguring: (configuring) => set({ isAlertConfiguring: configuring }),

  setActiveDeploymentTab: (tab) => set({ activeDeploymentTab: tab }),

  // Data Source actions
  setDataSourceMode: (mode) => set({ dataSourceMode: mode }),
  setAlpacaApiKey: (key) => set({ alpacaApiKey: key }),
  setAlpacaApiSecret: (secret) => set({ alpacaApiSecret: secret }),
  setAlpacaIsPaper: (paper) => set({ alpacaIsPaper: paper }),
  setAlpacaConnected: (connected) => set({ alpacaConnected: connected }),
  setYfinanceSymbol: (symbol) => set({ yfinanceSymbol: symbol }),
  setCsvFileName: (name) => set({ csvFileName: name }),
  setCsvData: (data) => set({ csvData: data }),
  setIsFetchingData: (fetching) => set({ isFetchingData: fetching }),

  // Tournament
  tournamentResult: null,
  isTournamentRunning: false,
  tournamentHistory: [],
  setTournamentResult: (result) => set({ tournamentResult: result }),
  setIsTournamentRunning: (running) => set({ isTournamentRunning: running }),
  setTournamentHistory: (history) => set({ tournamentHistory: history }),

  // AI Agent
  aiGeneratedStrategy: null,
  aiExplanation: null,
  isAiGenerating: false,
  setAiGeneratedStrategy: (strategy) => set({ aiGeneratedStrategy: strategy }),
  setAiExplanation: (explanation) => set({ aiExplanation: explanation }),
  setIsAiGenerating: (generating) => set({ isAiGenerating: generating }),

  // Paper Trading
  paperPositions: [],
  paperTradeLog: [],
  isPaperTrading: false,
  paperKillSwitch: false,
  setPaperPositions: (positions) => set({ paperPositions: positions }),
  setPaperTradeLog: (log) => set({ paperTradeLog: log }),
  setIsPaperTrading: (trading) => set({ isPaperTrading: trading }),
  setPaperKillSwitch: (active) => set({ paperKillSwitch: active }),

  // Python Engine
  pythonEngineConnected: false,
  setPythonEngineConnected: (connected) => set({ pythonEngineConnected: connected }),

  // Strategy Import
  customStrategies: [],
  importNotification: null,
  isImporting: false,
  addCustomStrategy: (strategy) =>
    set((state) => ({
      customStrategies: [...state.customStrategies, strategy],
      strategies: [...state.strategies, strategy],
    })),
  removeCustomStrategy: (id) =>
    set((state) => ({
      customStrategies: state.customStrategies.filter((s) => s.id !== id),
      strategies: state.strategies.filter((s) => s.id !== id),
    })),
  setImportNotification: (notification) => set({ importNotification: notification }),
  clearImportNotification: () => set({ importNotification: null }),
  setIsImporting: (importing) => set({ isImporting: importing }),
}));
