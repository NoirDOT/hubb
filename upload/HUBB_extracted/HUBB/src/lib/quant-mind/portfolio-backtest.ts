// ─────────────────────────────────────────────────────────────────────────────
// portfolio-backtest.ts — Multi-symbol portfolio backtest per idea.
//
// The single-symbol bridge (`idea-backtest.ts`) translates an idea into ONE
// BacktestConfig and runs the engine once on ONE representative symbol.
// That's enough to validate the strategy, but it ignores the fact that an
// idea like "long gold miners on breakout" applies to a SECTOR (GLD + GDX
// + GDXJ + NEM), not just GLD.
//
// This module runs the SAME translated strategy across MULTIPLE symbols,
// then aggregates the per-symbol equity curves + metrics into a portfolio:
//
//   • Pick symbols (use `pickSymbols(idea)` or accept a custom list).
//   • For each symbol: fetch real bars (via the market-data router),
//     translate the idea → config (override the symbol), run the engine,
//     collect metrics + equity curve.
//   • Aggregate: combine per-symbol equity curves into a portfolio equity
//     curve (sum of per-symbol equities at each timestep), compute
//     portfolio-level metrics (totalReturn, Sharpe, max DD, winRate,
//     totalTrades, finalEquity).
//   • Return everything the UI needs to render the portfolio view.
//
// NEVER throws — wraps everything in try/catch so a single bad symbol
// doesn't 500 the whole portfolio. Bad symbols get a per-symbol error
// entry; the portfolio aggregates the symbols that succeeded.
// ─────────────────────────────────────────────────────────────────────────────

import { runBacktest } from "@/lib/backtest/engine";
import type {
  BacktestConfig,
  BacktestMetrics,
  EquityPoint,
  OHLCVBar,
} from "@/lib/backtest/types";
import type { QmTradingIdea } from "@/types/quant-mind";
import {
  translateIdeaToConfig,
  timeframeForHorizon,
  dateRangeForHorizon,
  classifyVerdict,
  pickSymbols,
  type VerdictRule,
  type DataProvenance,
  type FetchRealBarsResult,
} from "@/lib/quant-mind/idea-backtest";
import { fetchMarketBars } from "@/lib/quant-mind/market-data-router";

// ── Public types ────────────────────────────────────────────────────────────

/** One symbol's per-symbol backtest result inside a portfolio run. */
export interface PerSymbolResult {
  symbol: string;
  /** The weight (0-1) assigned to this symbol in the portfolio. */
  weight: number;
  /** Was the per-symbol run successful (engine didn't throw)? */
  ok: boolean;
  /** Error message when `ok === false`. */
  error?: string;
  /** Matched strategy name (from the translator). */
  matchedStrategy: string;
  /** Match confidence 0-1 (from the translator). */
  matchConfidence: number;
  /** Per-symbol metrics (null on engine error). */
  metrics: BacktestMetrics | null;
  /** Per-symbol equity curve (downsampled to ~120 points; empty on error). */
  equityCurve: { t: number; equity: number }[];
  /** Final equity for this symbol's allocated capital. */
  finalEquity: number;
  /** Number of trades taken by the strategy on this symbol. */
  totalTrades: number;
  /** Per-symbol verdict (pass/fail/error) using the per-strategy rule. */
  verdict: "passed" | "failed" | "error";
  /** Verdict reason (engine error message when verdict === "error"). */
  verdictReason: string;
  /** Data source label for the bars used. */
  dataSource: string;
  /** Provenance of the bars (real source + count, or fallback reason). */
  dataProvenance?: DataProvenance;
  /** Engine wall-clock time in ms. */
  engineMs: number;
}

/** Portfolio-level aggregate metrics. */
export interface AggregateMetrics {
  /** Total portfolio return (percent). */
  totalReturn: number;
  /** Annualized Sharpe ratio (per-bar returns, scaled by √252). */
  sharpe: number;
  /** Maximum drawdown as a fraction (0.20 = 20%). */
  maxDrawdown: number;
  /** Win rate across ALL trades from ALL symbols (0-1). */
  winRate: number;
  /** Total trades across ALL symbols. */
  totalTrades: number;
  /** Final portfolio equity (sum of per-symbol final equities). */
  finalEquity: number;
  /** Initial capital (sum of per-symbol initial capitals). */
  initialEquity: number;
}

/** A point on the combined portfolio equity curve. */
export interface PortfolioEquityPoint {
  /** Timestep index (0-based; matches `t` on per-symbol curves). */
  t: number;
  /** Sum of per-symbol equities at this timestep. */
  equity: number;
}

/** Full result of a portfolio backtest run. */
export interface PortfolioBacktestResult {
  /** Idea ID (echoed back for client state matching). */
  ideaId: string;
  /** Idea title (snapshot at run time). */
  ideaTitle: string;
  /** Per-symbol results (one per symbol in the input list, in order). */
  symbols: PerSymbolResult[];
  /** Aggregate portfolio metrics (computed from the successful symbols). */
  portfolio: AggregateMetrics;
  /** Combined portfolio equity curve (downsampled to ~120 points). */
  equityCurve: PortfolioEquityPoint[];
  /** The weights actually used (after validation + normalisation). */
  weights: Record<string, number>;
  /** Total run wall-clock time in ms. */
  durationMs: number;
  /** Did the whole pipeline complete without an unrecoverable error? */
  ok: boolean;
  /** Top-level error message when `ok === false`. */
  error?: string;
  /** ISO timestamp of the run. */
  runAt: string;
}

// ── Options ─────────────────────────────────────────────────────────────────

export interface RunPortfolioBacktestOptions {
  /**
   * Pre-fetched real bars per symbol. When provided AND non-empty for a
   * given symbol, the engine uses them directly (skips the market-data
   * router for that symbol). Useful for testing / cache reuse.
   */
  realBars?: Record<string, OHLCVBar[]>;
  /**
   * Override the symbol list. When omitted, `pickSymbols(idea)` is used.
   * Capped to 5 symbols.
   */
  symbols?: string[];
  /**
   * Weighting scheme: "equal" (default) gives each symbol 1/N of the
   * initial capital; "custom" uses `customWeights` (validated to sum to
   * ~1.0, normalised if slightly off).
   */
  weights?: "equal" | "custom";
  /**
   * Custom weights per symbol (only used when `weights === "custom"`).
   * Keys are symbols, values are weights (any positive numbers — they
   * get normalised to sum to 1.0). Symbols not in this map default to 0.
   */
  customWeights?: Record<string, number>;
  /**
   * Total initial capital to split across symbols (default 10000).
   * Per-symbol initial capital = totalCapital × weight.
   */
  totalCapital?: number;
  /**
   * Optional verdict-rule overrides (per-field patches to the per-strategy
   * category rule). Forwarded to `classifyVerdict()` for each symbol.
   */
  verdictOverrides?: Partial<VerdictRule>;
}

// ── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Fetch real bars for a specific symbol + idea, mirroring
 * `fetchRealBarsForIdea` from idea-backtest.ts but with the symbol
 * overridable. NEVER throws — returns `{ bars: [], source: "synthetic" }`
 * on any failure so the caller can fall back to the synthetic generator.
 */
export async function fetchRealBarsForSymbol(
  idea: QmTradingIdea,
  symbol: string
): Promise<FetchRealBarsResult> {
  try {
    const timeframe = timeframeForHorizon(String(idea.time_horizon ?? ""));
    const { start, end } = dateRangeForHorizon(idea.time_horizon ?? "", "alpaca");
    const result = await fetchMarketBars({
      symbol,
      timeframe,
      startDate: start,
      endDate: end,
      preferSource: "auto",
    });
    return {
      bars: result.bars,
      source: result.source,
      attemptedSources: result.attemptedSources,
      error: result.error,
    };
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.warn(
      `[portfolio-backtest] fetchRealBarsForSymbol failed for ${symbol}: ${msg}`
    );
    return {
      bars: [],
      source: "synthetic",
      attemptedSources: [],
      error: `Real-bars fetcher threw: ${msg}`,
    };
  }
}

/**
 * Validate + normalise custom weights.
 *
 *   • Drops zero/negative/NaN entries.
 *   • Keeps only weights for symbols in the input list.
 *   • Defaults missing symbols to 0.
 *   • If the sum is 0 (no valid weights), falls back to equal weight.
 *   • If the sum is non-zero but ≠ 1, normalises proportionally.
 *
 * Returns `{ weights, normalised }` — `normalised` is true when the
 * original weights summed to ~1.0 (within ±0.05) and didn't need
 * rescaling.
 */
function normaliseWeights(
  symbols: string[],
  custom: Record<string, number> | undefined
): { weights: Record<string, number>; normalised: boolean } {
  if (!custom) {
    // No custom weights → equal weight.
    const w = 1 / symbols.length;
    const out: Record<string, number> = {};
    for (const s of symbols) out[s] = w;
    return { weights: out, normalised: true };
  }
  // Filter to symbols in the list + drop bad values.
  const filtered: Record<string, number> = {};
  for (const s of symbols) {
    const v = custom[s];
    if (typeof v === "number" && isFinite(v) && v > 0) {
      filtered[s] = v;
    } else {
      filtered[s] = 0;
    }
  }
  const sum = Object.values(filtered).reduce((a, b) => a + b, 0);
  if (sum === 0) {
    // All-zero custom weights → fall back to equal weight.
    const w = 1 / symbols.length;
    const out: Record<string, number> = {};
    for (const s of symbols) out[s] = w;
    return { weights: out, normalised: true };
  }
  const normalised = Math.abs(sum - 1) < 0.05;
  if (normalised) {
    return { weights: filtered, normalised: true };
  }
  // Normalise proportionally.
  const out: Record<string, number> = {};
  for (const s of symbols) {
    out[s] = filtered[s] / sum;
  }
  return { weights: out, normalised: false };
}

/**
 * Downsample an equity curve to ~N points (uniform sampling).
 * Returns `[{ t, equity }, ...]` where `t` is the bar index.
 */
function downsampleEquity(
  curve: EquityPoint[],
  targetPoints: number
): { t: number; equity: number }[] {
  if (curve.length === 0) return [];
  const step = Math.max(1, Math.floor(curve.length / targetPoints));
  const out: { t: number; equity: number }[] = [];
  for (let i = 0; i < curve.length; i += step) {
    out.push({ t: i, equity: curve[i].equity });
  }
  // Always include the last point so the curve ends at the final equity.
  const last = curve[curve.length - 1];
  if (out.length === 0 || out[out.length - 1].t !== curve.length - 1) {
    out.push({ t: curve.length - 1, equity: last.equity });
  }
  return out;
}

/**
 * Compute portfolio-level metrics from the per-symbol results.
 *
 *   • totalReturn  — aggregate (finalEquity - initialEquity) / initialEquity × 100.
 *   • sharpe       — computed from the per-timestep portfolio returns
 *                    (sum of per-symbol returns at each timestep), scaled
 *                    by √252 (assuming daily bars).
 *   • maxDrawdown  — peak-to-trough on the combined equity curve.
 *   • winRate      — total winning trades / total trades across all symbols.
 *   • totalTrades  — sum of per-symbol trade counts.
 *   • finalEquity  — sum of per-symbol final equities.
 *   • initialEquity — sum of per-symbol initial capitals.
 */
function computeAggregateMetrics(
  perSymbol: PerSymbolResult[]
): AggregateMetrics {
  const successful = perSymbol.filter((p) => p.ok && p.metrics);
  if (successful.length === 0) {
    return {
      totalReturn: 0,
      sharpe: 0,
      maxDrawdown: 0,
      winRate: 0,
      totalTrades: 0,
      finalEquity: 0,
      initialEquity: 0,
    };
  }

  const finalEquity = successful.reduce((s, p) => s + p.finalEquity, 0);
  // Initial capital per symbol = finalEquity / (1 + return) — but we
  // don't have that directly. Instead, use the per-symbol metrics:
  // perSymbol.initialCapital ≈ finalEquity_symbol / (1 + totalReturn_symbol/100).
  // The cleanest approach is to track the allocated capital from the
  // caller — but since we already have it on the per-symbol result via
  // the engine's `config.initialCapital`, we reconstruct it here.
  // Actually we stored `finalEquity` (which is the engine's
  // result.finalEquity for that symbol's allocated capital) — to get
  // initialEquity we use the engine's metrics:
  //   initialEquity_symbol = finalEquity_symbol / (1 + totalReturn_symbol/100)
  // (with totalReturn in percent).
  // Defensive against zero/NaN.
  let initialEquity = 0;
  for (const p of successful) {
    const tr = p.metrics?.totalReturn ?? 0;
    const factor = 1 + tr / 100;
    const ie = factor !== 0 ? p.finalEquity / factor : p.finalEquity;
    initialEquity += isFinite(ie) ? ie : 0;
  }
  // Fallback: if the reconstruction produced 0 (e.g. all symbols had
  // totalReturn = -100%), use the sum of finalEquities as a safe floor.
  if (initialEquity === 0) initialEquity = finalEquity;

  const totalReturn =
    initialEquity !== 0
      ? ((finalEquity - initialEquity) / initialEquity) * 100
      : 0;

  // ── Sharpe ratio from combined equity curve ──────────────────────────
  // Build a combined per-timestep return series by summing per-symbol
  // equity at each timestep, then computing per-step returns.
  const maxLen = Math.max(
    ...successful.map((p) => p.equityCurve.length)
  );
  const portfolioReturns: number[] = [];
  let prevEquity = initialEquity;
  for (let t = 1; t < maxLen; t++) {
    let equityAtT = 0;
    let anyAtT = false;
    for (const p of successful) {
      if (t < p.equityCurve.length) {
        equityAtT += p.equityCurve[t].equity;
        anyAtT = true;
      } else {
        // Carry forward the last known equity for shorter curves.
        const last = p.equityCurve[p.equityCurve.length - 1];
        if (last) equityAtT += last.equity;
      }
    }
    if (anyAtT && prevEquity > 0) {
      portfolioReturns.push((equityAtT - prevEquity) / prevEquity);
    }
    prevEquity = equityAtT;
  }
  const sharpe = computeSharpe(portfolioReturns);

  // ── Max drawdown on the combined equity curve ───────────────────────
  // Walk the combined curve, track running peak, compute drawdown.
  const combinedCurve: { t: number; equity: number }[] = [];
  for (let t = 0; t < maxLen; t++) {
    let equityAtT = 0;
    for (const p of successful) {
      if (t < p.equityCurve.length) {
        equityAtT += p.equityCurve[t].equity;
      } else {
        const last = p.equityCurve[p.equityCurve.length - 1];
        if (last) equityAtT += last.equity;
      }
    }
    combinedCurve.push({ t, equity: equityAtT });
  }
  const maxDrawdown = computeMaxDrawdown(combinedCurve);

  // ── Win rate across all trades ──────────────────────────────────────
  const totalTrades = successful.reduce(
    (s, p) => s + (p.totalTrades ?? 0),
    0
  );
  // We don't have per-trade PnL at this level (it would require
  // serialising every trade from every symbol). Instead, approximate
  // the win rate as the weighted average of per-symbol win rates
  // (weighted by trade count) — this is exact when the per-symbol win
  // rates are computed identically.
  let weightedWins = 0;
  let totalTradesForWR = 0;
  for (const p of successful) {
    const wr = p.metrics?.winRate ?? 0;
    const nt = p.totalTrades ?? 0;
    weightedWins += wr * nt;
    totalTradesForWR += nt;
  }
  const winRate = totalTradesForWR > 0 ? weightedWins / totalTradesForWR : 0;

  return {
    totalReturn,
    sharpe,
    maxDrawdown,
    winRate,
    totalTrades,
    finalEquity,
    initialEquity,
  };
}

/** Annualized Sharpe ratio from a series of per-period returns. */
function computeSharpe(returns: number[]): number {
  if (returns.length < 2) return 0;
  const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
  const variance =
    returns.reduce((s, r) => s + (r - mean) ** 2, 0) / returns.length;
  const std = Math.sqrt(variance);
  if (std === 0) return 0;
  // Annualize assuming daily bars (√252).
  return (mean / std) * Math.sqrt(252);
}

/** Max drawdown as a fraction (0.20 = 20%) from an equity curve. */
function computeMaxDrawdown(
  curve: { t: number; equity: number }[]
): number {
  if (curve.length < 2) return 0;
  let peak = curve[0].equity;
  let maxDd = 0;
  for (const p of curve) {
    if (p.equity > peak) peak = p.equity;
    if (peak > 0) {
      const dd = (peak - p.equity) / peak;
      if (dd > maxDd) maxDd = dd;
    }
  }
  return maxDd;
}

// ── Top-level runner ────────────────────────────────────────────────────────

/**
 * Run a portfolio backtest across multiple symbols for the same idea.
 *
 * For each symbol: fetch real bars (via the market-data router), translate
 * the idea → config (override the symbol), run the engine, collect metrics
 * + equity curve. Then aggregate into a portfolio (combined equity curve +
 * portfolio metrics).
 *
 * NEVER throws — wraps everything in try/catch. Bad symbols get a
 * per-symbol error entry; the portfolio aggregates the successful ones.
 *
 * @param idea  The source trading idea.
 * @param opts  Optional overrides: realBars, symbols, weights, customWeights,
 *              totalCapital, verdictOverrides.
 */
export async function runPortfolioBacktest(
  idea: QmTradingIdea,
  opts?: RunPortfolioBacktestOptions
): Promise<PortfolioBacktestResult> {
  const t0 = Date.now();
  const runAt = new Date().toISOString();
  try {
    // ── Resolve symbols (cap at 5) ───────────────────────────────────
    const requested = (opts?.symbols ?? [])
      .map((s) => String(s).trim().toUpperCase())
      .filter((s) => s.length > 0);
    const symbols: string[] =
      requested.length > 0
        ? requested.slice(0, 5)
        : pickSymbols(idea).slice(0, 5);
    if (symbols.length === 0) {
      // Defensive — pickSymbols always returns at least one symbol, but
      // guard against the unexpected.
      symbols.push("AAPL");
    }

    // ── Resolve weights ──────────────────────────────────────────────
    const scheme = opts?.weights ?? "equal";
    const { weights } =
      scheme === "custom"
        ? normaliseWeights(symbols, opts?.customWeights)
        : normaliseWeights(symbols, undefined);

    // ── Total capital ────────────────────────────────────────────────
    const totalCapital = opts?.totalCapital ?? 10000;

    // ── Translate the idea once (template + base config) ─────────────
    // We re-translate per symbol with the symbol override, but the
    // translator's strategy match is deterministic w.r.t. the idea
    // text — so we can translate once and reuse the strategy params +
    // date range across all symbols.
    const baseTranslation = translateIdeaToConfig(idea);
    const verdictOverrides = opts?.verdictOverrides;

    // ── Per-symbol runs ──────────────────────────────────────────────
    const perSymbol: PerSymbolResult[] = [];
    for (const symbol of symbols) {
      const weight = weights[symbol] ?? 0;
      const allocatedCapital = Math.max(0, totalCapital * weight);
      // Skip zero-weight symbols gracefully (still record an entry so
      // the UI can show the symbol + zero weight).
      if (weight === 0 || allocatedCapital === 0) {
        perSymbol.push({
          symbol,
          weight: 0,
          ok: false,
          error: "Zero weight — skipped.",
          matchedStrategy: baseTranslation.template.strategyName,
          matchConfidence: baseTranslation.confidence,
          metrics: null,
          equityCurve: [],
          finalEquity: 0,
          totalTrades: 0,
          verdict: "error",
          verdictReason: "Zero weight — skipped.",
          dataSource: "n/a",
          engineMs: 0,
        });
        continue;
      }

      const tStart = Date.now();
      try {
        // ── Fetch real bars for this symbol (or use provided ones) ──
        const realBarsResult: FetchRealBarsResult =
          opts?.realBars && opts.realBars[symbol] && opts.realBars[symbol].length > 0
            ? {
                bars: opts.realBars[symbol],
                source: "pre-fetched",
                attemptedSources: ["pre-fetched"],
              }
            : await fetchRealBarsForSymbol(idea, symbol);

        const useRealBars = realBarsResult.bars.length > 0;
        const dataProvenance: DataProvenance = useRealBars
          ? {
              source: realBarsResult.source,
              attemptedSources: realBarsResult.attemptedSources,
              barsFetched: realBarsResult.bars.length,
            }
          : {
              source: `synthetic (fallback: ${realBarsResult.error || "no real bars"})`,
              attemptedSources: realBarsResult.attemptedSources,
              barsFetched: 0,
              fallbackReason: realBarsResult.error || "no real bars returned",
            };

        // ── Build config for this symbol (override symbol + capital) ──
        // When real bars were fetched, switch the date range to "alpaca"
        // mode (real now anchored) so the engine's date filter passes —
        // otherwise the bars (real, recent) get stripped by the
        // translator's default synthetic-mode dates (Jan 2023 → May 2025).
        const realBarsDateRange = useRealBars
          ? dateRangeForHorizon(idea.time_horizon ?? "", "alpaca")
          : null;
        const config: BacktestConfig = {
          ...baseTranslation.config,
          symbol,
          initialCapital: allocatedCapital,
          ...(realBarsDateRange
            ? { startDate: realBarsDateRange.start, endDate: realBarsDateRange.end }
            : {}),
          ...(useRealBars
            ? {
                preFetchedBars: realBarsResult.bars,
                dataSource: realBarsResult.source as BacktestConfig["dataSource"],
              }
            : {}),
        };

        // ── Run engine ──────────────────────────────────────────────
        const result = runBacktest(config);
        const cls = classifyVerdict(
          result,
          baseTranslation.template.strategyId,
          verdictOverrides
        );

        // Downsample the equity curve to ~120 points for the response.
        const downsampledCurve = downsampleEquity(
          result.equityCurve ?? [],
          120
        );

        perSymbol.push({
          symbol,
          weight,
          ok: true,
          matchedStrategy: baseTranslation.template.strategyName,
          matchConfidence: baseTranslation.confidence,
          metrics: result.metrics,
          equityCurve: downsampledCurve,
          finalEquity: result.finalEquity,
          totalTrades: result.metrics.totalTrades,
          verdict: cls.verdict,
          verdictReason: cls.reason,
          dataSource: useRealBars
            ? realBarsResult.source
            : "synthetic",
          dataProvenance,
          engineMs: Date.now() - tStart,
        });
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        perSymbol.push({
          symbol,
          weight,
          ok: false,
          error: msg,
          matchedStrategy: baseTranslation.template.strategyName,
          matchConfidence: baseTranslation.confidence,
          metrics: null,
          equityCurve: [],
          finalEquity: allocatedCapital, // assume capital preserved on error
          totalTrades: 0,
          verdict: "error",
          verdictReason: `Engine error: ${msg}`,
          // Preserve the per-strategy rule (or verdictOverrides-patched
          // rule) on error runs too — the UI shows it in the table.
          dataSource: "n/a",
          engineMs: Date.now() - tStart,
        });
      }
    }

    // ── Aggregate portfolio metrics ──────────────────────────────────
    const portfolio = computeAggregateMetrics(perSymbol);

    // ── Combined portfolio equity curve ──────────────────────────────
    // At each timestep t, sum the per-symbol equities. Symbols with
    // shorter curves carry their last value forward.
    const successful = perSymbol.filter((p) => p.ok && p.equityCurve.length > 0);
    let portfolioEquityCurve: PortfolioEquityPoint[] = [];
    if (successful.length > 0) {
      const maxLen = Math.max(
        ...successful.map((p) => p.equityCurve.length)
      );
      const out: PortfolioEquityPoint[] = [];
      for (let t = 0; t < maxLen; t++) {
        let equityAtT = 0;
        for (const p of successful) {
          if (t < p.equityCurve.length) {
            equityAtT += p.equityCurve[t].equity;
          } else {
            const last = p.equityCurve[p.equityCurve.length - 1];
            if (last) equityAtT += last.equity;
          }
        }
        out.push({ t, equity: equityAtT });
      }
      // Downsample to ~120 points to keep the response payload sane.
      portfolioEquityCurve = downsamplePortfolioEquity(out, 120);
    }

    const ok = perSymbol.some((p) => p.ok);
    const error = ok ? undefined : "All per-symbol runs failed.";

    return {
      ideaId: idea.id,
      ideaTitle: idea.title,
      symbols: perSymbol,
      portfolio,
      equityCurve: portfolioEquityCurve,
      weights,
      durationMs: Date.now() - t0,
      ok,
      error,
      runAt,
    };
  } catch (e: unknown) {
    // Top-level catch — any unexpected throw becomes a structured error.
    const msg = e instanceof Error ? e.message : String(e);
    return {
      ideaId: idea.id,
      ideaTitle: idea.title,
      symbols: [],
      portfolio: {
        totalReturn: 0,
        sharpe: 0,
        maxDrawdown: 0,
        winRate: 0,
        totalTrades: 0,
        finalEquity: 0,
        initialEquity: 0,
      },
      equityCurve: [],
      weights: {},
      durationMs: Date.now() - t0,
      ok: false,
      error: `Portfolio backtest failed: ${msg}`,
      runAt,
    };
  }
}

/** Downsample a portfolio equity curve to ~N points (uniform sampling). */
function downsamplePortfolioEquity(
  curve: PortfolioEquityPoint[],
  targetPoints: number
): PortfolioEquityPoint[] {
  if (curve.length === 0) return [];
  const step = Math.max(1, Math.floor(curve.length / targetPoints));
  const out: PortfolioEquityPoint[] = [];
  for (let i = 0; i < curve.length; i += step) {
    out.push(curve[i]);
  }
  // Always include the last point.
  const last = curve[curve.length - 1];
  if (out.length === 0 || out[out.length - 1].t !== last.t) {
    out.push(last);
  }
  return out;
}

// ── Persistence types (mirrors the Prisma QmIdeaPortfolioBacktest row) ──────
//
// The DB CRUD helpers (savePortfolioBacktestRun, getLatestPortfolioBacktest,
// listPortfolioBacktests, rowToPortfolioBacktest) live in
// `portfolio-backtest-persist.ts` — same split as the single-symbol bridge
// (idea-backtest.ts holds the runner, idea-backtest-persist.ts holds CRUD).
// The persist file imports the types below.

/**
 * Shape returned to the API/UI (Prisma row → friendly object).
 * Mirrors `BacktestRow` in idea-backtest-persist.ts.
 */
export interface PortfolioBacktestRow {
  id: string;
  ideaId: string;
  ideaTitle: string;
  symbols: string[];
  weights: Record<string, number>;
  perSymbol: PerSymbolResult[];
  portfolio: AggregateMetrics;
  equityCurve: PortfolioEquityPoint[];
  // Headline metrics (denormalised for easy querying / sorting).
  totalReturn: number;
  sharpeRatio: number;
  maxDrawdown: number;
  totalTrades: number;
  finalEquity: number;
  durationMs: number;
  errorMessage: string | null;
  createdAt: string;
}
// force HMR re-eval
