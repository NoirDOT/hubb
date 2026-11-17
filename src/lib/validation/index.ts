// ============================================================
// QuantForge – Validation Gauntlet Engine
// 9-stage edge-verification gauntlet: tests whether a strategy's
// edge is real or overfitted. Each stage scores 0-100.
// ============================================================

import type {
  BacktestConfig,
  BacktestResult,
  Trade,
  ValidationStageKey,
  ValidationStageResult,
  ValidationResult,
} from '@/lib/backtest/types';
import { runBacktest } from '@/lib/backtest/engine';
import { getSymbolData } from '@/lib/backtest/data';
import { getStrategyById } from '@/lib/strategies/registry';

// ── Re-export VALIDATION_STAGE_META from types ──
export { VALIDATION_STAGE_META } from '@/lib/backtest/types';
export type { ValidationStageKey, ValidationStageResult, ValidationResult };

// ── Normal Distribution Helpers ──────────────────────────────

function normCDF(x: number): number {
  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const p = 0.3275911;

  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x) / Math.SQRT2;
  const t = 1.0 / (1.0 + p * ax);
  const y = 1.0 - (((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t * Math.exp(-ax * ax));
  return 0.5 * (1.0 + sign * y);
}

function normPPF(prob: number): number {
  if (prob <= 0) return -Infinity;
  if (prob >= 1) return Infinity;
  if (prob < 0.5) return -normPPF(1 - prob);

  const t = Math.sqrt(-2 * Math.log(1 - prob));
  const c0 = 2.515517;
  const c1 = 0.802853;
  const c2 = 0.010328;
  const d1 = 1.432788;
  const d2 = 0.189269;
  const d3 = 0.001308;

  return t - (c0 + c1 * t + c2 * t * t) / (1 + d1 * t + d2 * t * t + d3 * t * t * t);
}

// ── PRNG: Mulberry32 ─────────────────────────────────────────

function mulberry32(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ── Helpers ──────────────────────────────────────────────────

function tradeReturn(t: Trade): number {
  const cost = t.entryPrice * t.quantity;
  if (cost === 0) return 0;
  return t.netPnl / cost;
}

function getTradeReturns(result: BacktestResult): number[] {
  return result.trades.map(tradeReturn);
}

function mean(arr: number[]): number {
  if (arr.length === 0) return 0;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

function std(arr: number[]): number {
  if (arr.length <= 1) return 0;
  const m = mean(arr);
  const variance = arr.reduce((sum, x) => sum + (x - m) ** 2, 0) / arr.length;
  return Math.sqrt(variance);
}

function median(sorted: number[]): number {
  if (sorted.length === 0) return 0;
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return (sorted[mid - 1] + sorted[mid]) / 2;
  }
  return sorted[mid];
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

// ── Stage 1: In-Sample Performance ───────────────────────────

function stageInSample(config: BacktestConfig): ValidationStageResult {
  const result = runBacktest(config);
  const { sharpeRatio, totalReturn } = result.metrics;

  const passed = sharpeRatio > 0.5 && totalReturn > 0;
  const score = clamp(sharpeRatio * 20, 0, 100);

  return {
    stage: 'in_sample',
    status: passed ? 'pass' : 'fail',
    score: Math.round(score * 100) / 100,
    summary: `Sharpe: ${sharpeRatio.toFixed(2)}, Total Return: ${(totalReturn * 100).toFixed(2)}%. ${passed ? 'Passes' : 'Fails'} threshold (Sharpe > 0.5, Return > 0).`,
    details: { sharpeRatio, totalReturn },
  };
}

// ── Stage 2: Out-of-Sample Stability ─────────────────────────

function stageOutOfSample(config: BacktestConfig): ValidationStageResult {
  const allData = getSymbolData(config.symbol, 600);
  const barsInRange = allData.filter(
    (b) => b.date >= config.startDate && b.date <= config.endDate
  );

  if (barsInRange.length < 60) {
    return {
      stage: 'out_of_sample',
      status: 'fail',
      score: 0,
      summary: 'Insufficient data for OOS split (need at least 60 bars).',
      details: { error: 'insufficient_data' },
    };
  }

  const splitIdx = Math.floor(barsInRange.length * 0.7);
  const isEndDate = barsInRange[splitIdx - 1].date;
  const oosStartDate = barsInRange[splitIdx].date;

  const isConfig: BacktestConfig = { ...config, endDate: isEndDate };
  const oosConfig: BacktestConfig = { ...config, startDate: oosStartDate };

  const isResult = runBacktest(isConfig);
  const oosResult = runBacktest(oosConfig);

  const isSharpe = isResult.metrics.sharpeRatio;
  const oosSharpe = oosResult.metrics.sharpeRatio;

  if (Math.abs(isSharpe) < 0.001) {
    const score = oosSharpe > 0 ? 50 : 0;
    return {
      stage: 'out_of_sample',
      status: score > 25 ? 'pass' : 'fail',
      score: Math.round(score * 100) / 100,
      summary: `IS Sharpe: ${isSharpe.toFixed(2)}, OOS Sharpe: ${oosSharpe.toFixed(2)}. In-sample Sharpe near zero.`,
      details: { isSharpe, oosSharpe },
    };
  }

  const ratio = oosSharpe / isSharpe;
  const passed = ratio > 0.5;
  const score = clamp(ratio * 100, 0, 100);

  return {
    stage: 'out_of_sample',
    status: passed ? 'pass' : 'fail',
    score: Math.round(score * 100) / 100,
    summary: `IS Sharpe: ${isSharpe.toFixed(2)}, OOS Sharpe: ${oosSharpe.toFixed(2)}, Ratio: ${ratio.toFixed(2)}. ${passed ? 'Passes' : 'Fails'} threshold (ratio > 0.5).`,
    details: { isSharpe, oosSharpe, ratio },
  };
}

// ── Stage 3: Statistical Significance ────────────────────────

function stageSignificance(config: BacktestConfig): ValidationStageResult {
  const result = runBacktest(config);
  const returns = getTradeReturns(result);

  if (returns.length < 5) {
    return {
      stage: 'significance',
      status: 'fail',
      score: 0,
      summary: `Need at least 5 trades for significance test, got ${returns.length}.`,
      details: { tradeCount: returns.length },
    };
  }

  const n = returns.length;
  const m = mean(returns);
  const s = std(returns);

  if (s === 0) {
    return {
      stage: 'significance',
      status: m > 0 ? 'pass' : 'fail',
      score: m > 0 ? 100 : 0,
      summary: `All ${n} trades have identical returns (${(m * 100).toFixed(3)}%).`,
      details: { meanReturn: m, tradeCount: n },
    };
  }

  const tStat = (m / s) * Math.sqrt(n);
  const passed = tStat > 2.0;
  const score = clamp(tStat * 25, 0, 100);

  return {
    stage: 'significance',
    status: passed ? 'pass' : 'fail',
    score: Math.round(score * 100) / 100,
    summary: `t-statistic: ${tStat.toFixed(3)} from ${n} trades. ${passed ? 'Passes' : 'Fails'} threshold (t > 2.0).`,
    details: { tStat, tradeCount: n, meanReturn: m },
  };
}

// ── Stage 4: Monte Carlo Resilience ──────────────────────────

function stageMonteCarlo(config: BacktestConfig): ValidationStageResult {
  const result = runBacktest(config);
  const returns = getTradeReturns(result);

  if (returns.length < 5) {
    return {
      stage: 'monte_carlo',
      status: 'fail',
      score: 0,
      summary: `Need at least 5 trades for Monte Carlo, got ${returns.length}.`,
      details: { tradeCount: returns.length },
    };
  }

  const capital = config.initialCapital ?? 0;
  const simulations = 1000;
  const random = mulberry32(42);
  const finalEquities: number[] = [];

  for (let sim = 0; sim < simulations; sim++) {
    let equity = capital;
    for (let i = 0; i < returns.length; i++) {
      const idx = Math.floor(random() * returns.length);
      const r = returns[idx];
      const positionValue = equity * ((config.positionSizePct ?? 0) / 100);
      equity += positionValue * r;
    }
    finalEquities.push(equity);
  }

  finalEquities.sort((a, b) => a - b);
  const p5Idx = Math.floor(simulations * 0.05);
  const p5 = finalEquities[Math.max(0, p5Idx)] ?? finalEquities[0];

  const passed = p5 > capital;
  const score = clamp((p5 / capital - 1) * 200 + 50, 0, 100);

  return {
    stage: 'monte_carlo',
    status: passed ? 'pass' : 'fail',
    score: Math.round(score * 100) / 100,
    summary: `${simulations} bootstrap simulations. P5 final equity: $${p5.toFixed(2)} vs $${capital.toFixed(2)} capital. ${passed ? 'Passes' : 'Fails'} (P5 > capital).`,
    details: { p5Equity: p5, capital, simulations },
  };
}

// ── Stage 5: Deflated Sharpe Ratio ───────────────────────────

function stageDeflatedSharpe(config: BacktestConfig, nParamVariations: number = 10): ValidationStageResult {
  const result = runBacktest(config);
  const { sharpeRatio, totalTrades } = result.metrics;

  if (totalTrades < 2) {
    return {
      stage: 'deflated_sharpe',
      status: 'fail',
      score: 0,
      summary: `Need at least 2 trades for deflated Sharpe, got ${totalTrades}.`,
      details: { tradeCount: totalTrades },
    };
  }

  const nTrials = nParamVariations;
  const EULER_MASCHERONI = 0.5772;
  const e = Math.E;

  const expectedMax =
    (1 - EULER_MASCHERONI) * normPPF(1 - 1 / nTrials) +
    EULER_MASCHERONI * normPPF(1 - 1 / (nTrials * e));

  const z = (sharpeRatio - expectedMax) * Math.sqrt(totalTrades - 1);
  const prob = normCDF(z);

  const passed = prob > 0.90;
  const score = prob * 100;

  return {
    stage: 'deflated_sharpe',
    status: passed ? 'pass' : 'fail',
    score: Math.round(score * 100) / 100,
    summary: `Sharpe: ${sharpeRatio.toFixed(2)}, Expected Max (over ${nTrials} trials): ${expectedMax.toFixed(2)}, Prob: ${(prob * 100).toFixed(1)}%. ${passed ? 'Passes' : 'Fails'} threshold (> 90%).`,
    details: { sharpeRatio, expectedMax, zScore: z, probability: prob, nTrials },
  };
}

// ── Stage 6: Cost Sensitivity ────────────────────────────────

function stageCostSensitivity(config: BacktestConfig): ValidationStageResult {
  const stressedConfig: BacktestConfig = {
    ...config,
    commissionPerTrade: (config.commissionPerTrade ?? 0) * 3,
    slippagePct: (config.slippagePct ?? 0) * 3,
  };

  const result = runBacktest(stressedConfig);
  const { totalReturn } = result.metrics;

  const passed = totalReturn > 0;
  const score = clamp(totalReturn * 300 + 50, 0, 100);

  return {
    stage: 'cost_sensitivity',
    status: passed ? 'pass' : 'fail',
    score: Math.round(score * 100) / 100,
    summary: `With 3× costs: Total return: ${(totalReturn * 100).toFixed(2)}%. ${passed ? 'Passes' : 'Fails'} (return > 0).`,
    details: { totalReturn, stressedCommission: stressedConfig.commissionPerTrade, stressedSlippage: stressedConfig.slippagePct },
  };
}

// ── Stage 7: Parameter Robustness ────────────────────────────

function stageParameterRobustness(config: BacktestConfig): ValidationStageResult {
  const strategy = getStrategyById(config.strategyId);
  if (!strategy) {
    return {
      stage: 'parameter_robustness',
      status: 'fail',
      score: 0,
      summary: `Strategy not found: ${config.strategyId}`,
      details: { error: 'strategy_not_found' },
    };
  }

  const baseResult = runBacktest(config);
  const baseSharpe = baseResult.metrics.sharpeRatio;

  const periodParamNames = strategy.paramDefs
    .filter((pd) => {
      const name = pd.name.toLowerCase();
      return name.includes('period') || name.includes('fast') || name.includes('slow') || name.includes('signal') || name.includes('ma') || name.includes('atr') || pd.defaultValue >= 5;
    })
    .map((pd) => pd.name);

  const paramsToPerturb = periodParamNames.length > 0 ? periodParamNames : Object.keys(config.strategyParams ?? {});

  if (paramsToPerturb.length === 0) {
    return {
      stage: 'parameter_robustness',
      status: 'warn',
      score: 50,
      summary: 'No parameters to perturb. Giving neutral score.',
      details: {},
    };
  }

  const perturbations = [-0.2, -0.1, 0.1, 0.2];
  const neighborSharpes: number[] = [];

  for (const paramName of paramsToPerturb) {
    const baseValue = (config.strategyParams ?? {})[paramName];
    if (baseValue === undefined) continue;

    for (const pct of perturbations) {
      const newValue = Math.round(baseValue * (1 + pct));
      if (newValue < 1) continue;

      const perturbedConfig: BacktestConfig = {
        ...config,
        strategyParams: { ...(config.strategyParams ?? {}), [paramName]: newValue },
      };

      try {
        const perturbedResult = runBacktest(perturbedConfig);
        neighborSharpes.push(perturbedResult.metrics.sharpeRatio);
      } catch {
        // Skip failed perturbations
      }
    }
  }

  if (neighborSharpes.length === 0) {
    return {
      stage: 'parameter_robustness',
      status: 'warn',
      score: 0,
      summary: 'All perturbed parameter backtests failed.',
      details: {},
    };
  }

  neighborSharpes.sort((a, b) => a - b);
  const medNeighbor = median(neighborSharpes);

  let ratio: number;
  if (Math.abs(baseSharpe) < 0.001) {
    ratio = medNeighbor > 0 ? 1.0 : 0.0;
  } else {
    ratio = medNeighbor / baseSharpe;
  }

  const passed = ratio > 0.6;
  const score = clamp(ratio * 100, 0, 100);

  return {
    stage: 'parameter_robustness',
    status: passed ? 'pass' : 'fail',
    score: Math.round(score * 100) / 100,
    summary: `Base Sharpe: ${baseSharpe.toFixed(2)}, Median neighbor Sharpe: ${medNeighbor.toFixed(2)} (${neighborSharpes.length} perturbations). Ratio: ${ratio.toFixed(2)}. ${passed ? 'Passes' : 'Fails'} threshold (> 0.6).`,
    details: { baseSharpe, medNeighbor, ratio, perturbationCount: neighborSharpes.length },
  };
}

// ── Stage 8: Regime Consistency ──────────────────────────────

function stageRegime(config: BacktestConfig): ValidationStageResult {
  const result = runBacktest(config);

  if (result.trades.length === 0) {
    return {
      stage: 'regime',
      status: 'fail',
      score: 0,
      summary: 'No trades to analyze for regime consistency.',
      details: {},
    };
  }

  const allData = getSymbolData(config.symbol, 600);
  const barsInRange = allData.filter(
    (b) => b.date >= config.startDate && b.date <= config.endDate
  );

  if (barsInRange.length < 21) {
    return {
      stage: 'regime',
      status: 'fail',
      score: 0,
      summary: 'Need at least 21 bars for regime classification.',
      details: {},
    };
  }

  const dateRegime = new Map<string, 'bear' | 'sideways' | 'bull'>();

  for (let i = 20; i < barsInRange.length; i++) {
    const ret20 = (barsInRange[i].close - barsInRange[i - 20].close) / barsInRange[i - 20].close;
    let regime: 'bear' | 'sideways' | 'bull';
    if (ret20 < -0.005) regime = 'bear';
    else if (ret20 > 0.005) regime = 'bull';
    else regime = 'sideways';
    dateRegime.set(barsInRange[i].date, regime);
  }

  const regimePnl = new Map<string, { totalPnl: number; count: number }>();
  const regimes: ('bear' | 'sideways' | 'bull')[] = ['bear', 'sideways', 'bull'];

  for (const regime of regimes) {
    regimePnl.set(regime, { totalPnl: 0, count: 0 });
  }

  for (const trade of result.trades) {
    const regime = dateRegime.get(trade.exitDate);
    if (regime) {
      const entry = regimePnl.get(regime)!;
      entry.totalPnl += trade.netPnl;
      entry.count++;
    }
  }

  let positiveRegimes = 0;
  const regimeDetails: string[] = [];

  for (const regime of regimes) {
    const data = regimePnl.get(regime)!;
    const isPositive = data.totalPnl > 0 && data.count > 0;
    if (isPositive) positiveRegimes++;
    regimeDetails.push(`${regime}: ${data.count} trades, PnL $${data.totalPnl.toFixed(2)} ${isPositive ? '✓' : '✗'}`);
  }

  const passed = positiveRegimes >= 2;
  const score = (positiveRegimes / 3) * 100;

  return {
    stage: 'regime',
    status: passed ? 'pass' : 'fail',
    score: Math.round(score * 100) / 100,
    summary: `${positiveRegimes}/3 regimes with positive returns. ${regimeDetails.join(' | ')}. ${passed ? 'Passes' : 'Fails'} threshold (≥ 2/3).`,
    details: { positiveRegimes, regimeDetails },
  };
}

// ── Stage 9: Prop Firm Compliance ────────────────────────────

function stagePropFirm(config: BacktestConfig): ValidationStageResult {
  const result = runBacktest(config);
  const { metrics, equityCurve } = result;

  let maxDailyDD = 0;
  for (let i = 1; i < equityCurve.length; i++) {
    const dailyReturn = (equityCurve[i].equity - equityCurve[i - 1].equity) / equityCurve[i - 1].equity;
    if (dailyReturn < maxDailyDD) {
      maxDailyDD = dailyReturn;
    }
  }
  const maxDailyDDPct = Math.abs(maxDailyDD);

  const maxTotalDD = metrics.maxDrawdown;
  const totalReturn = metrics.totalReturn;

  const dailyDDOk = maxDailyDDPct < 0.05;
  const totalDDOk = maxTotalDD < 0.10;
  const returnOk = totalReturn > 0.10;

  const dailyDDScore = clamp((0.05 - maxDailyDDPct) / 0.05, 0, 1) * 33.33;
  const totalDDScore = clamp((0.10 - maxTotalDD) / 0.10, 0, 1) * 33.33;
  const returnScore = clamp((totalReturn - 0.10) / 0.40, 0, 1) * 33.34;

  const score = dailyDDScore + totalDDScore + returnScore;
  const passed = dailyDDOk && totalDDOk && returnOk;

  return {
    stage: 'prop_firm',
    status: passed ? 'pass' : 'fail',
    score: Math.round(score * 100) / 100,
    summary: `Max daily DD: ${(maxDailyDDPct * 100).toFixed(2)}% ${dailyDDOk ? '✓' : '✗'} | Max total DD: ${(maxTotalDD * 100).toFixed(2)}% ${totalDDOk ? '✓' : '✗'} | Total return: ${(totalReturn * 100).toFixed(2)}% ${returnOk ? '✓' : '✗'}. ${passed ? 'Passes all' : 'Fails some'} checks.`,
    details: { maxDailyDDPct, maxTotalDD, totalReturn, dailyDDOk, totalDDOk, returnOk },
  };
}

// ── Main Validation Function ─────────────────────────────────

/**
 * Run the full 9-stage validation gauntlet on a backtest config.
 * Each stage is wrapped in try/catch so one failure doesn't crash others.
 */
export function runValidationGauntlet(config: BacktestConfig, nParamVariations?: number): ValidationResult {
  const stageRunners: Array<() => ValidationStageResult> = [
    () => stageInSample(config),
    () => stageOutOfSample(config),
    () => stageSignificance(config),
    () => stageMonteCarlo(config),
    () => stageDeflatedSharpe(config, nParamVariations),
    () => stageCostSensitivity(config),
    () => stageParameterRobustness(config),
    () => stageRegime(config),
    () => stagePropFirm(config),
  ];

  const stages: ValidationStageResult[] = [];

  for (const runner of stageRunners) {
    try {
      stages.push(runner());
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      const stageIdx = stages.length;
      const stageKeys: ValidationStageKey[] = ['in_sample', 'out_of_sample', 'significance', 'monte_carlo', 'deflated_sharpe', 'cost_sensitivity', 'parameter_robustness', 'regime', 'prop_firm'];
      stages.push({
        stage: stageKeys[stageIdx] ?? 'in_sample',
        status: 'fail',
        score: 0,
        summary: `Stage crashed: ${errorMsg}`,
        details: { error: errorMsg },
      });
    }
  }

  const validStages = stages.filter((s) => s.status !== 'warn');
  const edgeScore =
    validStages.length > 0
      ? validStages.reduce((sum, s) => sum + s.score, 0) / validStages.length
      : 0;

  return {
    stages,
    edgeScore: Math.round(edgeScore * 100) / 100,
  };
}
