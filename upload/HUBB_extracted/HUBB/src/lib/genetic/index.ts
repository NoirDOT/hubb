// ============================================================
// QuantForge – Genetic Algorithm Strategy Breeder
// Ported from python-engine/app/engine/genetic.py
//
// Evolve strategy parameters via:
//   - Tournament selection
//   - Crossover (parameter blending)
//   - Mutation (random perturbation)
//   - Fitness = Sharpe × (1 − MaxDD) × min(trades/20, 1)
//
// 🆕 AI-Guided Mode (aiGuided: true):
//   - Uses Gemini (via the extraction pool) to analyze fitness
//     patterns and suggest intelligent mutations/crossovers
//   - Falls back to pure-math operators on any Gemini failure
//   - Never exhausts the "chat" pool — background-only
//
// Pure-math port: numpy.random.* → Math.random + Box-Muller;
// scipy is not used. Calls runBacktest from @/lib/backtest/engine.
// ============================================================

import type { BacktestConfig, BacktestMetrics, StrategyDefinition } from '@/lib/backtest/types';
import { runBacktest } from '@/lib/backtest/engine';
import { getStrategyById } from '@/lib/strategies/registry';

// ── Small numeric helpers ─────────────────────────────────────

/** Pick a random element from a non-empty array. */
function randomChoice<T>(arr: readonly T[]): T {
  if (arr.length === 0) {
    throw new Error('randomChoice: empty array');
  }
  return arr[Math.floor(Math.random() * arr.length)];
}

/** Uniform float in [min, max). */
function randomUniform(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

/** Standard-normal sample via Box-Muller transform. */
function randomNormal(mean = 0, std = 1): number {
  // Box-Muller: u1, u2 uniform on (0,1]; z = sqrt(-2 ln u1) * cos(2π u2)
  let u1 = Math.random();
  if (u1 === 0) u1 = Number.MIN_VALUE;
  const u2 = Math.random();
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  return mean + std * z;
}

/** Sample k unique indices from range(n) without replacement (Fisher-Yates partial). */
function sampleUniqueIndices(n: number, k: number): number[] {
  if (k > n) k = n;
  const pool = Array.from({ length: n }, (_, i) => i);
  for (let i = 0; i < k; i++) {
    const j = i + Math.floor(Math.random() * (n - i));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, k);
}

/** Arithmetic mean. Returns 0 for empty arrays. */
function mean(arr: number[]): number {
  if (arr.length === 0) return 0;
  let sum = 0;
  for (const v of arr) sum += v;
  return sum / arr.length;
}

/** Population standard deviation (ddof=0, matching numpy.std default). */
function std(arr: number[]): number {
  if (arr.length === 0) return 0;
  const m = mean(arr);
  let ss = 0;
  for (const v of arr) ss += (v - m) * (v - m);
  return Math.sqrt(ss / arr.length);
}

/** Index of the maximum value in arr (first occurrence wins ties). */
function argmax(arr: number[]): number {
  if (arr.length === 0) return -1;
  let bestIdx = 0;
  let best = arr[0];
  for (let i = 1; i < arr.length; i++) {
    if (arr[i] > best) {
      best = arr[i];
      bestIdx = i;
    }
  }
  return bestIdx;
}

/** Clamp a value to [min, max]. */
function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

// ── Param-range derivation ────────────────────────────────────

/**
 * Convert a TS StrategyDefinition's paramDefs (min/max/step) into
 * the discrete list form used by Python's STRATEGY_REGISTRY.param_ranges.
 *
 * Python's param_ranges is `Record<string, number[]>` — a list of allowed
 * discrete values per parameter. The TS StrategyDefinition type only
 * carries min/max/step, so we expand it into a discrete list here.
 */
function buildParamRanges(strategy: StrategyDefinition): Record<string, number[]> {
  const ranges: Record<string, number[]> = {};
  for (const pd of strategy.paramDefs) {
    const values: number[] = [];
    // Snap step to avoid float drift (e.g. 0.1 → 0.10000000001)
    const decimals = (pd.step.toString().split('.')[1] || '').length;
    for (let v = pd.min; v <= pd.max + 1e-9; v += pd.step) {
      values.push(parseFloat(v.toFixed(decimals)));
    }
    if (values.length === 0) {
      // Fallback: just min and max
      values.push(pd.min, pd.max);
    }
    ranges[pd.name] = values;
  }
  return ranges;
}

/** Build a min/max bounds map from param ranges for clamping. */
function buildParamBounds(paramRanges: Record<string, number[]>): Record<string, { min: number; max: number }> {
  const bounds: Record<string, { min: number; max: number }> = {};
  for (const [key, values] of Object.entries(paramRanges)) {
    if (values.length > 0) {
      bounds[key] = { min: Math.min(...values), max: Math.max(...values) };
    }
  }
  return bounds;
}

function buildDefaultParams(strategy: StrategyDefinition): Record<string, number> {
  const defaults: Record<string, number> = {};
  for (const pd of strategy.paramDefs) {
    defaults[pd.name] = pd.defaultValue;
  }
  // Merge any explicit defaults from the strategy object
  Object.assign(defaults, strategy.defaultParams);
  return defaults;
}

// ── Core GA operators ─────────────────────────────────────────

/**
 * Fitness function: Sharpe × (1 − MaxDD) × min(trades/20, 1).
 *
 * NOTE: In TS, BacktestMetrics.maxDrawdown is a fraction (0.05 = 5%),
 * whereas Python's metrics.max_drawdown_pct was in percentage points (5.0).
 * We therefore use `1 - maxDD` directly (no /100 division).
 */
export function computeFitness(metrics: BacktestMetrics): number {
  const sharpe = metrics.sharpeRatio ?? 0;
  const maxDd = metrics.maxDrawdown ?? 0;
  const trades = metrics.totalTrades ?? 0;
  const fitness = sharpe * Math.max(0, 1 - maxDd) * Math.min(trades / 20, 1);
  return Math.round(fitness * 10000) / 10000;
}

/** Uniform crossover: blend numeric params from two parents. */
export function crossover(parentA: Record<string, number>, parentB: Record<string, number>): Record<string, number> {
  const child: Record<string, number> = {};
  const allKeys = new Set<string>([...Object.keys(parentA), ...Object.keys(parentB)]);
  for (const key of allKeys) {
    if (key in parentA && key in parentB) {
      // Random blend alpha ∈ [0.3, 0.7]
      const alpha = randomUniform(0.3, 0.7);
      child[key] = parentA[key] * alpha + parentB[key] * (1 - alpha);
    } else if (key in parentA) {
      child[key] = parentA[key];
    } else {
      child[key] = parentB[key];
    }
  }
  return child;
}

/** Mutate parameters within allowed ranges. */
export function mutate(
  params: Record<string, number>,
  paramRanges: Record<string, number[]>,
  mutationRate = 0.3,
): Record<string, number> {
  const mutated: Record<string, number> = { ...params };
  for (const [key, value] of Object.entries(mutated)) {
    if (Math.random() < mutationRate && key in paramRanges) {
      const ranges = paramRanges[key];
      if (Array.isArray(ranges) && ranges.length > 1) {
        // Pick a random value from the discrete range
        mutated[key] = randomChoice(ranges);
      } else if (ranges && ranges.length === 1) {
        mutated[key] = ranges[0];
      } else if (Array.isArray(ranges) && ranges.length === 0) {
        // No-op: leave value untouched
      } else {
        // Gaussian perturbation fallback
        const v = value as number;
        const sd = Math.abs(v) * 0.2;
        mutated[key] = v + randomNormal(0, Math.max(sd, 0.1));
      }
    }
  }
  return mutated;
}

/** Tournament selection — best of k random individuals. */
export function tournamentSelect(
  population: Record<string, number>[],
  fitnesses: number[],
  k = 3,
): Record<string, number> {
  const indices = sampleUniqueIndices(population.length, Math.min(k, population.length));
  let bestIdx = indices[0];
  let bestFit = fitnesses[indices[0]];
  for (let i = 1; i < indices.length; i++) {
    if (fitnesses[indices[i]] > bestFit) {
      bestFit = fitnesses[indices[i]];
      bestIdx = indices[i];
    }
  }
  return population[bestIdx];
}

// ── AI-Guided Evolution ───────────────────────────────────────
//
// When aiGuided: true, the breeder uses Gemini (via the extraction pool)
// to:
//   1. Analyze top/bottom individuals' backtest patterns and suggest
//      targeted parameter adjustments (AI-guided mutation)
//   2. Reason about which parameters from each parent complement
//      each other (AI-guided crossover)
//
// Falls back to pure-math operators on any Gemini failure.
// Uses the "extraction" pool so it NEVER exhausts the "chat" pool
// reserved for user-facing AI Coach.

export interface AiMutationInsight {
  /** Which parameters the AI suggested changing. */
  suggestedChanges: Record<string, number>;
  /** The AI's reasoning for the changes. */
  reasoning: string;
  /** Which model was used (for audit). */
  modelUsed: string;
}

/**
 * AI-guided mutation: analyze fitness landscape and suggest targeted
 * parameter adjustments instead of random perturbation.
 *
 * Sends the top-3 and bottom-3 individuals' params + fitness to Gemini
 * and asks it to suggest mutations for the current individual.
 */
async function aiGuidedMutation(
  individual: Record<string, number>,
  paramRanges: Record<string, number[]>,
  paramBounds: Record<string, { min: number; max: number }>,
  topPerformers: Array<{ params: Record<string, number>; fitness: number }>,
  bottomPerformers: Array<{ params: Record<string, number>; fitness: number }>,
  strategyId: string,
  generation: number,
): Promise<{ mutated: Record<string, number>; insight: AiMutationInsight } | null> {
  try {
    // Dynamic import to avoid pulling Gemini into the client bundle
    const { callGemini } = await import('@/lib/quant-mind/gemini-client');

    const prompt = `You are an AI strategy optimization assistant for a genetic algorithm breeder.

Strategy: ${strategyId}
Generation: ${generation + 1}

TOP PERFORMERS (highest fitness = Sharpe × (1 - MaxDD) × min(trades/20, 1)):
${topPerformers.map((p, i) => `  #${i + 1} (fitness=${p.fitness.toFixed(4)}): ${JSON.stringify(p.params)}`).join('\n')}

BOTTOM PERFORMERS (lowest fitness):
${bottomPerformers.map((p, i) => `  #${i + 1} (fitness=${p.fitness.toFixed(4)}): ${JSON.stringify(p.params)}`).join('\n')}

CURRENT INDIVIDUAL TO MUTATE:
${JSON.stringify(individual)}

PARAMETER RANGES:
${Object.entries(paramRanges).map(([k, v]) => `  ${k}: [${v[0]}..${v[v.length - 1]}]`).join('\n')}

TASK: Analyze the patterns in top vs bottom performers. Which parameter values correlate with high fitness? Suggest targeted mutations for the current individual that move it toward the high-fitness region. Be specific with numeric values.

Respond in EXACTLY this JSON format (no other text):
{
  "mutations": { "paramName": newValue, ... },
  "reasoning": "Brief explanation of why these changes should improve fitness"
}

Only include parameters that should change. Omit parameters that should stay the same.`;

    const { content, modelUsed } = await callGemini(
      [{ role: 'user', content: prompt }],
      {
        pool: 'extraction',
        temperature: 0.4,
        maxOutputTokens: 1024,
        timeoutMs: 30_000,
        systemInstruction: 'You are a quantitative strategy optimization AI. Respond only with valid JSON. Be precise with numeric values.',
      },
    );

    // Parse the AI response
    const jsonMatch = content.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return null;

    const parsed = JSON.parse(jsonMatch[0]);
    const mutations: Record<string, number> = parsed.mutations ?? {};
    const reasoning: string = parsed.reasoning ?? '';

    if (typeof mutations !== 'object' || Object.keys(mutations).length === 0) return null;

    // Apply mutations with clamping to valid ranges
    const mutated: Record<string, number> = { ...individual };
    for (const [key, value] of Object.entries(mutations)) {
      if (typeof value === 'number' && key in individual) {
        const bounds = paramBounds[key];
        mutated[key] = bounds ? clamp(value, bounds.min, bounds.max) : value;
        // Round to 2 decimal places
        mutated[key] = Math.round(mutated[key] * 100) / 100;
      }
    }

    return {
      mutated,
      insight: {
        suggestedChanges: mutations,
        reasoning,
        modelUsed,
      },
    };
  } catch (err: any) {
    // Graceful fallback: return null → caller uses random mutation
    console.warn(
      `[genetic/breed] AI-guided mutation failed (gen=${generation + 1}): ${err?.message ?? err}. Falling back to random mutation.`
    );
    return null;
  }
}

/**
 * AI-guided crossover: reason about which parameters from each parent
 * should be inherited by the child, instead of random blending.
 */
async function aiGuidedCrossover(
  parentA: Record<string, number>,
  parentB: Record<string, number>,
  fitnessA: number,
  fitnessB: number,
  paramBounds: Record<string, { min: number; max: number }>,
  strategyId: string,
): Promise<Record<string, number> | null> {
  try {
    const { callGemini } = await import('@/lib/quant-mind/gemini-client');

    const prompt = `You are an AI strategy crossover assistant for a genetic algorithm breeder.

Strategy: ${strategyId}

PARENT A (fitness=${fitnessA.toFixed(4)}):
${JSON.stringify(parentA)}

PARENT B (fitness=${fitnessB.toFixed(4)}):
${JSON.stringify(parentB)}

PARAMETER BOUNDS:
${Object.entries(paramBounds).map(([k, b]) => `  ${k}: [${b.min}..${b.max}]`).join('\n')}

TASK: Create a child that inherits the BEST traits from each parent. For each parameter, decide which parent's value to inherit OR blend them with a specific ratio. The goal is to combine complementary strengths.

Respond in EXACTLY this JSON format (no other text):
{
  "child": { "paramName": value, ... },
  "reasoning": "Brief explanation of inheritance choices"
}

Every parameter must be present in "child". Values must be within bounds.`;

    const { content } = await callGemini(
      [{ role: 'user', content: prompt }],
      {
        pool: 'extraction',
        temperature: 0.3,
        maxOutputTokens: 1024,
        timeoutMs: 30_000,
        systemInstruction: 'You are a quantitative strategy crossover AI. Respond only with valid JSON. Every parameter must have a value within its bounds.',
      },
    );

    const jsonMatch = content.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return null;

    const parsed = JSON.parse(jsonMatch[0]);
    const child: Record<string, number> = parsed.child ?? {};

    if (typeof child !== 'object' || Object.keys(child).length === 0) return null;

    // Validate and clamp all values
    const allKeys = new Set<string>([...Object.keys(parentA), ...Object.keys(parentB)]);
    const validatedChild: Record<string, number> = {};
    for (const key of allKeys) {
      const value = child[key];
      if (typeof value === 'number') {
        const bounds = paramBounds[key];
        validatedChild[key] = bounds ? clamp(value, bounds.min, bounds.max) : value;
        validatedChild[key] = Math.round(validatedChild[key] * 100) / 100;
      } else {
        // Fallback: inherit from fitter parent
        validatedChild[key] = fitnessA >= fitnessB
          ? (parentA[key] ?? parentB[key] ?? 0)
          : (parentB[key] ?? parentA[key] ?? 0);
      }
    }

    return validatedChild;
  } catch (err: any) {
    console.warn(
      `[genetic/breed] AI-guided crossover failed: ${err?.message ?? err}. Falling back to random crossover.`
    );
    return null;
  }
}

// ── Main GA driver ────────────────────────────────────────────

export interface GeneticGenerationLog {
  generation: number;
  best_fitness: number;
  avg_fitness: number;
  best_params: Record<string, number>;
  diversity: number;
  /** AI mutation insights for this generation (only when aiGuided: true). */
  ai_insight?: AiMutationInsight;
  /** How many individuals used AI-guided mutation this generation. */
  ai_mutations_applied?: number;
  /** How many crossovers used AI guidance this generation. */
  ai_crossovers_applied?: number;
}

export interface GeneticBreederResult {
  strategy_id: string;
  symbol: string;
  generations: number;
  population_size: number;
  generation_log: GeneticGenerationLog[];
  evolved_params: Record<string, number> | null;
  default_params: Record<string, number>;
  evolved_fitness: number;
  default_fitness: number;
  improvement: number;
  improvement_pct: number;
  evolved_metrics: BacktestMetrics | null;
  default_metrics: BacktestMetrics | null;
  verdict: 'EVOLVED IMPROVEMENT' | 'DEFAULT SUFFICIENT' | 'NO IMPROVEMENT';
  /** Whether AI-guided mode was active. */
  ai_guided?: boolean;
  /** Total AI mutation calls that succeeded. */
  ai_mutations_total?: number;
  /** Total AI crossover calls that succeeded. */
  ai_crossovers_total?: number;
  /** Gemini model(s) used (for audit/cost tracking). */
  ai_models_used?: string[];
  error?: string;
}

export interface GeneticBreederConfig {
  strategyId: string;
  symbol?: string;
  populationSize?: number;
  generations?: number;
  mutationRate?: number;
  crossoverRate?: number;
  eliteCount?: number;
  dataSource?: 'synthetic' | 'alpaca' | 'yfinance' | 'csv';
  /** Optional pre-fetched bars (passed through to runBacktest). */
  preFetchedBars?: BacktestConfig['preFetchedBars'];
  /** Optional date range */
  startDate?: string;
  endDate?: string;
  /** Optional timeframe */
  timeframe?: string;
  /** Optional backtest config overrides */
  initialCapital?: number;
  commissionPerTrade?: number;
  slippagePct?: number;
  positionSizePct?: number;
  /**
   * 🆕 AI-Guided Evolution: use Gemini (via the extraction pool) to
   * analyze fitness patterns and suggest intelligent mutations/crossovers
   * instead of purely random operators.
   *
   * - Uses the "extraction" pool — NEVER exhausts the "chat" pool
   *   reserved for user-facing AI Coach.
   * - Falls back to random operators on any Gemini failure.
   * - Adds ~1-2 Gemini calls per generation (mutation analysis + crossover).
   * - Default: false (backward-compatible, pure-math evolution).
   */
  aiGuided?: boolean;
}

/**
 * Evolve strategy parameters using a genetic algorithm.
 *
 * Mirrors python-engine `run_genetic_breeder`. Returns a structured result
 * containing the generation log, evolved params, default params, and a verdict.
 *
 * When `aiGuided: true`, uses Gemini to analyze fitness patterns each generation
 * and suggest targeted mutations/crossovers. Falls back gracefully on any failure.
 */
export async function runGeneticBreeder(cfg: GeneticBreederConfig): Promise<GeneticBreederResult> {
  const {
    strategyId,
    symbol = 'SPY',
    populationSize = 20,
    generations = 10,
    mutationRate = 0.3,
    crossoverRate = 0.7,
    eliteCount = 2,
    dataSource = 'synthetic',
    preFetchedBars,
    startDate = '2020-01-01',
    endDate = '2024-12-31',
    timeframe = '1d',
    initialCapital = 100000,
    commissionPerTrade = 1,
    slippagePct = 0.001,
    positionSizePct = 100,
    aiGuided = false,
  } = cfg;

  const strategy: StrategyDefinition | undefined = getStrategyById(strategyId);
  if (!strategy) {
    return {
      strategy_id: strategyId,
      symbol,
      generations,
      population_size: populationSize,
      generation_log: [],
      evolved_params: null,
      default_params: {},
      evolved_fitness: -999,
      default_fitness: 0,
      improvement: 0,
      improvement_pct: 0,
      evolved_metrics: null,
      default_metrics: null,
      verdict: 'NO IMPROVEMENT',
      ai_guided: aiGuided,
      error: `Unknown strategy: ${strategyId}`,
    };
  }

  const paramRanges = buildParamRanges(strategy);
  const defaultParams = buildDefaultParams(strategy);
  const paramBounds = buildParamBounds(paramRanges);

  if (Object.keys(paramRanges).length === 0) {
    return {
      strategy_id: strategyId,
      symbol,
      generations,
      population_size: populationSize,
      generation_log: [],
      evolved_params: null,
      default_params: defaultParams,
      evolved_fitness: -999,
      default_fitness: 0,
      improvement: 0,
      improvement_pct: 0,
      evolved_metrics: null,
      default_metrics: null,
      verdict: 'NO IMPROVEMENT',
      ai_guided: aiGuided,
      error: `Strategy ${strategyId} has no param ranges defined for breeding`,
    };
  }

  // Helper to run a backtest with given params and return metrics (or null on error)
  const runWith = (params: Record<string, number>): BacktestMetrics | null => {
    try {
      const config: BacktestConfig = {
        strategyId,
        symbol,
        startDate,
        endDate,
        initialCapital,
        commissionPerTrade,
        slippagePct,
        positionSizePct,
        strategyParams: params,
        dataSource,
        preFetchedBars,
        timeframe,
      };
      const result = runBacktest(config);
      return result.metrics;
    } catch {
      return null;
    }
  };

  // ── Initialize population ──────────────────────────────────
  const population: Record<string, number>[] = [];
  for (let i = 0; i < populationSize; i++) {
    const individual: Record<string, number> = {};
    for (const [key, ranges] of Object.entries(paramRanges)) {
      if (ranges.length > 0) {
        individual[key] = randomChoice(ranges);
      } else {
        individual[key] = defaultParams[key] ?? 14;
      }
    }
    population.push(individual);
  }

  // Always include default params as the first individual (Python: population[0] = default_params.copy())
  population[0] = { ...defaultParams };

  const generationLog: GeneticGenerationLog[] = [];
  let allTimeBest: Record<string, number> | null = null;
  let allTimeBestFitness = -999;

  // AI tracking
  let aiMutationsTotal = 0;
  let aiCrossoversTotal = 0;
  const aiModelsUsed = new Set<string>();

  for (let gen = 0; gen < generations; gen++) {
    // ── Evaluate fitness ─────────────────────────────────────
    const fitnesses: number[] = [];
    for (const individual of population) {
      const m = runWith(individual);
      if (m) {
        fitnesses.push(computeFitness(m));
      } else {
        fitnesses.push(-999);
      }
    }

    // Track best
    const bestIdx = argmax(fitnesses);
    const bestFitness = fitnesses[bestIdx];
    const bestIndividual = population[bestIdx];

    if (bestFitness > allTimeBestFitness) {
      allTimeBestFitness = bestFitness;
      allTimeBest = { ...bestIndividual };
      // Re-run to capture full metrics (matches Python behavior)
      void runWith(allTimeBest);
    }

    const validFits = fitnesses.filter((f) => f > -999);
    const avgFit = validFits.length > 0 ? mean(validFits) : 0;

    const roundedBestParams: Record<string, number> = {};
    for (const [k, v] of Object.entries(bestIndividual)) {
      roundedBestParams[k] = Math.round(v * 100) / 100;
    }

    // ── AI-Guided Mutation Analysis ──────────────────────────
    let aiInsight: AiMutationInsight | undefined;
    let aiMutationsThisGen = 0;
    let aiCrossoversThisGen = 0;

    if (aiGuided && gen > 0) {
      // After the first generation, use AI to analyze patterns.
      // Collect top-3 and bottom-3 performers.
      const sortedPairs = population
        .map((p, i) => ({ params: p, fitness: fitnesses[i] }))
        .sort((a, b) => b.fitness - a.fitness);
      const top3 = sortedPairs.slice(0, 3);
      const bottom3 = sortedPairs.slice(-3).filter(p => p.fitness > -999);

      // AI-guided mutation for the median individual (the one most likely
      // to benefit from intelligent perturbation)
      const medianIdx = Math.floor(population.length / 2);
      const medianIndividual = population[medianIdx];

      const aiResult = await aiGuidedMutation(
        medianIndividual,
        paramRanges,
        paramBounds,
        top3,
        bottom3.length > 0 ? bottom3 : [{ params: population[population.length - 1], fitness: fitnesses[fitnesses.length - 1] }],
        strategyId,
        gen,
      );

      if (aiResult) {
        // Replace the median individual with the AI-mutated version
        population[medianIdx] = aiResult.mutated;
        aiInsight = aiResult.insight;
        aiModelsUsed.add(aiResult.insight.modelUsed);
        aiMutationsThisGen = 1;
        aiMutationsTotal += 1;
      }
    }

    generationLog.push({
      generation: gen + 1,
      best_fitness: Math.round(bestFitness * 10000) / 10000,
      avg_fitness: Math.round(avgFit * 10000) / 10000,
      best_params: roundedBestParams,
      diversity: Math.round(std(fitnesses) * 10000) / 10000,
      ai_insight: aiInsight,
      ai_mutations_applied: aiMutationsThisGen,
      ai_crossovers_applied: aiCrossoversThisGen,
    });

    // ── Selection & Reproduction ────────────────────────────
    // Sort by fitness descending
    const sortedPairs = population
      .map((p, i) => ({ p, f: fitnesses[i] }))
      .sort((a, b) => b.f - a.f);
    const sortedPop = sortedPairs.map((sp) => sp.p);

    const newPopulation: Record<string, number>[] = [];

    // Elitism: keep top performers
    for (let i = 0; i < Math.min(eliteCount, sortedPop.length); i++) {
      newPopulation.push({ ...sortedPop[i] });
    }

    // Fill rest with crossover + mutation
    while (newPopulation.length < populationSize) {
      const parentA = tournamentSelect(population, fitnesses);
      const parentB = tournamentSelect(population, fitnesses);
      const parentAIdx = population.indexOf(parentA);
      const parentBIdx = population.indexOf(parentB);
      const fitnessA = parentAIdx >= 0 ? fitnesses[parentAIdx] : 0;
      const fitnessB = parentBIdx >= 0 ? fitnesses[parentBIdx] : 0;

      let child: Record<string, number>;

      // AI-guided crossover (one per generation to limit API calls)
      if (aiGuided && gen > 0 && aiCrossoversThisGen === 0 && Math.random() < crossoverRate) {
        const aiChild = await aiGuidedCrossover(
          parentA, parentB, fitnessA, fitnessB, paramBounds, strategyId,
        );
        if (aiChild) {
          child = aiChild;
          aiCrossoversThisGen = 1;
          aiCrossoversTotal += 1;
        } else {
          // Fallback to random crossover
          child = crossover(parentA, parentB);
        }
      } else if (Math.random() < crossoverRate) {
        child = crossover(parentA, parentB);
      } else {
        child = { ...parentA };
      }

      child = mutate(child, paramRanges, mutationRate);
      newPopulation.push(child);
    }

    // Update AI crossover count for this generation's log entry
    if (aiCrossoversThisGen > 0) {
      generationLog[generationLog.length - 1].ai_crossovers_applied = aiCrossoversThisGen;
    }

    population.splice(0, population.length, ...newPopulation);
  }

  // ── Final result ──────────────────────────────────────────
  let finalMetrics: BacktestMetrics | null = null;
  if (allTimeBest) {
    finalMetrics = runWith(allTimeBest);
  }

  // Compare with default
  let defaultFitness = 0;
  let defaultMetrics: BacktestMetrics | null = null;
  const defaultRun = runWith(defaultParams);
  if (defaultRun) {
    defaultMetrics = defaultRun;
    defaultFitness = computeFitness(defaultRun);
  }

  const improvement = allTimeBestFitness - defaultFitness;

  // Round evolved params for output (Python: round(v, 2))
  const roundedEvolved: Record<string, number> | null = allTimeBest
    ? Object.fromEntries(
        Object.entries(allTimeBest).map(([k, v]) => [k, Math.round(v * 100) / 100]),
      )
    : null;

  let improvementPct = 0;
  if (defaultFitness !== 0) {
    improvementPct = (improvement / Math.abs(defaultFitness)) * 100;
  }

  let verdict: GeneticBreederResult['verdict'];
  if (improvement > 0.01) verdict = 'EVOLVED IMPROVEMENT';
  else if (improvement <= 0) verdict = 'DEFAULT SUFFICIENT';
  else verdict = 'NO IMPROVEMENT';

  return {
    strategy_id: strategyId,
    symbol,
    generations,
    population_size: populationSize,
    generation_log: generationLog,
    evolved_params: roundedEvolved,
    default_params: defaultParams,
    evolved_fitness: Math.round(allTimeBestFitness * 10000) / 10000,
    default_fitness: Math.round(defaultFitness * 10000) / 10000,
    improvement: Math.round(improvement * 10000) / 10000,
    improvement_pct: Math.round(improvementPct * 10) / 10,
    evolved_metrics: finalMetrics,
    default_metrics: defaultMetrics,
    verdict,
    ai_guided: aiGuided,
    ai_mutations_total: aiMutationsTotal,
    ai_crossovers_total: aiCrossoversTotal,
    ai_models_used: Array.from(aiModelsUsed),
  };
}
