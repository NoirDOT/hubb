// ─── CVaR / Expected Shortfall Risk Engine ─────────────────────────────────
//
// Pure-TypeScript implementation of historical Value-at-Risk (VaR), Conditional
// VaR (Expected Shortfall), and a dynamic Kelly position-sizing modifier that
// scales exposure based on tail-risk. No scipy / no external libraries.
//
// ── Key concepts ──────────────────────────────────────────────────────────
//
//  • Value at Risk (VaR) at confidence c (e.g. 0.95): the loss threshold that
//    is exceeded with probability (1 − c). For historical VaR we sort the
//    observed returns and read off the (1 − c) percentile.
//
//      VaR_95 = the 5th-percentile return  (we lose at least this 5% of days)
//
//    Returns a negative number for a loss (the conventional quant-finance
//    convention). Callers can flip the sign to express it as a positive
//    "loss magnitude".
//
//  • Conditional VaR (CVaR) / Expected Shortfall: the AVERAGE loss among all
//    returns that breach VaR. It answers the question "if we DO breach VaR,
//    what's the average damage?" — which is what the Basel committee considers
//    the more honest measure of tail risk.
//
//      CVaR_95 = mean(returns where returns ≤ VaR_95)
//
//  • Dynamic Kelly: the full Kelly fraction maximises long-run log-wealth
//    growth but can suffer catastrophic drawdowns in practice. We scale it
//    based on CVaR relative to the trader's max-drawdown tolerance:
//      - If |CVaR| > tolerance: scale Kelly DOWN proportionally
//        (kelly' = kelly × tolerance / |cvar|).
//      - If |CVaR| < tolerance / 2: scale Kelly UP slightly (× 1.25) because
//        the tail is thinner than expected — but cap at baseKelly × 1.5.
//      - Otherwise: leave Kelly at its base value.
//
//    The cap prevents a run of low-volatility days from pushing the sizing
//    into dangerous territory.
//
//  • RiskReport aggregates VaR/CVaR at the 95% and 99% confidence levels,
//    picks a discrete risk level (low/moderate/high/extreme), and emits a
//    human-readable recommendation string.
//
// All functions are pure (no I/O, no side effects) so they can be unit-tested
// or called from any context (API routes, edge functions, scripts).

// ── Types ────────────────────────────────────────────────────────────────

/**
 * A position as understood by the risk report. The fields we use are
 * `direction`, `entryPrice`, `quantity`, and `symbol`. The interface is a
 * strict subset of `Position` in `@/lib/backtest/types` so callers can pass
 * their full Position objects through unchanged.
 */
export interface RiskPosition {
  direction: "long" | "short";
  entryPrice: number;
  quantity: number;
  symbol: string;
}

export type RiskLevel = "low" | "moderate" | "high" | "extreme";

export interface RiskReport {
  /** Historical VaR at 95% confidence (negative = loss). */
  var95: number;
  /** Historical VaR at 99% confidence (negative = loss). */
  var99: number;
  /** Conditional VaR (Expected Shortfall) at 95% confidence (negative = loss). */
  cvar95: number;
  /** Conditional VaR (Expected Shortfall) at 99% confidence (negative = loss). */
  cvar99: number;
  /** Dynamic Kelly fraction adjusted for CVaR (in [0, baseKelly × 1.5]). */
  dynamicKelly: number;
  /** Discrete risk level — derived from |CVaR_95| relative to a 5% tolerance. */
  riskLevel: RiskLevel;
  /** Human-readable recommendation string. */
  recommendation: string;
}

// ── Core helpers ─────────────────────────────────────────────────────────

/**
 * Return the (1 − confidence) percentile of an array of returns via linear
 * interpolation between the two closest order statistics (Type 7 / R default).
 *
 * If the array is empty, returns 0. Returns a negative number when the
 * percentile corresponds to a loss (which is the usual case for tail risk).
 *
 * The math: for a percentile p ∈ [0, 1] and array length n, the index into
 * the sorted array is `h = (n − 1) × p`. The integer floor `lo = floor(h)`
 * and the fractional part `f = h − lo` give us the two anchors `sorted[lo]`
 * and `sorted[lo + 1]`; the interpolated value is `sorted[lo] + f × (sorted[lo + 1] − sorted[lo])`.
 */
export function percentile(values: number[], p: number): number {
  if (!Number.isFinite(p) || p < 0 || p > 1) {
    throw new Error(`percentile: p must be in [0, 1], got ${p}`);
  }
  if (values.length === 0) return 0;
  if (values.length === 1) return values[0];

  // Copy + sort ascending so we don't mutate the caller's array.
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  const h = (n - 1) * p;
  const lo = Math.floor(h);
  const hi = Math.min(lo + 1, n - 1);
  const f = h - lo;
  return sorted[lo] + f * (sorted[hi] - sorted[lo]);
}

/**
 * Historical Value at Risk.
 *
 * Returns the (1 − confidence) percentile of the returns distribution.
 * Convention: returns a NEGATIVE number for a loss. Callers can flip the sign
 * to express VaR as a positive "loss magnitude".
 *
 *   var95 = -0.03  →  "we are 95% confident we won't lose more than 3%"
 *
 * @param returns    Array of period returns (e.g. daily P&L % per trade or per bar).
 *                   Positive = profit, negative = loss. NaNs/Infinities are dropped.
 * @param confidence Confidence level in [0, 1). 0.95 = 95% confidence.
 */
export function computeVaR(returns: number[], confidence: number): number {
  if (!Number.isFinite(confidence) || confidence <= 0 || confidence >= 1) {
    throw new Error(
      `computeVaR: confidence must be in (0, 1), got ${confidence}`
    );
  }
  const clean = returns.filter(
    (r) => Number.isFinite(r)
  );
  if (clean.length === 0) return 0;

  // (1 − confidence) percentile: 5th percentile for confidence = 0.95.
  return percentile(clean, 1 - confidence);
}

/**
 * Conditional VaR / Expected Shortfall.
 *
 * The average of all returns at-or-below the historical VaR threshold. This is
 * the "if we breach VaR, what's the average damage?" quantity — Basel
 * committee prefers it over plain VaR because it captures the shape of the
 * tail, not just its start.
 *
 * Returns a NEGATIVE number for a loss.
 *
 * @param returns    Array of period returns.
 * @param confidence Confidence level in [0, 1).
 */
export function computeCVaR(returns: number[], confidence: number): number {
  if (!Number.isFinite(confidence) || confidence <= 0 || confidence >= 1) {
    throw new Error(
      `computeCVaR: confidence must be in (0, 1), got ${confidence}`
    );
  }
  const clean = returns.filter((r) => Number.isFinite(r));
  if (clean.length === 0) return 0;

  const varThreshold = percentile(clean, 1 - confidence);

  // Tail = all returns at-or-below the VaR threshold (i.e. worse than VaR).
  const tail = clean.filter((r) => r <= varThreshold);

  if (tail.length === 0) {
    // The percentile was interpolated between two order statistics so no
    // observation lies exactly at-or-below it. Fall back to the single worst
    // observation — this is the conservative (largest loss) estimate.
    const sorted = [...clean].sort((a, b) => a - b);
    return sorted[0];
  }

  // Average of the tail (Expected Shortfall).
  const sum = tail.reduce((acc, r) => acc + r, 0);
  return sum / tail.length;
}

/**
 * Dynamic Kelly position-sizing modifier.
 *
 * Adjusts a base Kelly fraction based on the magnitude of CVaR (Expected
 * Shortfall) relative to a max-drawdown tolerance.
 *
 *  • If |CVaR| > tolerance:  scale Kelly DOWN proportionally
 *    `kelly' = kelly × tolerance / |cvar|`  (i.e. the worse the tail, the
 *     smaller the bet — so the implied drawdown stays within tolerance).
 *  • If |CVaR| < tolerance / 2: scale Kelly UP slightly (× 1.25) because the
 *    tail is thinner than the trader's pain threshold — there's room to lean
 *    in. Capped at `baseKelly × 1.5`.
 *  • Otherwise: leave Kelly at its base value.
 *
 * Returns a non-negative Kelly fraction, capped at `baseKelly × 1.5`.
 *
 * @param baseKelly             The base Kelly fraction (e.g. 0.25 for "quarter Kelly").
 * @param cvar                   CVaR value (negative for a loss).
 * @param maxDrawdownTolerance   The trader's max acceptable drawdown (e.g. 0.10
 *                               for 10%). Must be > 0.
 */
export function computeDynamicKelly(
  baseKelly: number,
  cvar: number,
  maxDrawdownTolerance: number
): number {
  if (!Number.isFinite(baseKelly) || baseKelly < 0) {
    throw new Error(`computeDynamicKelly: baseKelly must be ≥ 0, got ${baseKelly}`);
  }
  if (!Number.isFinite(maxDrawdownTolerance) || maxDrawdownTolerance <= 0) {
    throw new Error(
      `computeDynamicKelly: maxDrawdownTolerance must be > 0, got ${maxDrawdownTolerance}`
    );
  }

  // |CVaR| is the loss magnitude (CVaR is conventionally negative for a loss).
  const tailLoss = Math.abs(cvar);

  // Cap: never exceed baseKelly × 1.5.
  const cap = baseKelly * 1.5;

  if (tailLoss > maxDrawdownTolerance) {
    // Tail is worse than tolerance — scale DOWN proportionally so the
    // implied drawdown stays within tolerance.
    // kelly' = kelly × tolerance / |cvar|
    const scale = maxDrawdownTolerance / tailLoss;
    const adjusted = baseKelly * scale;
    // Clamp to [0, cap] for safety.
    return Math.max(0, Math.min(adjusted, cap));
  }

  if (tailLoss < maxDrawdownTolerance / 2) {
    // Tail is significantly thinner than tolerance — scale UP (× 1.25).
    const adjusted = baseKelly * 1.25;
    return Math.max(0, Math.min(adjusted, cap));
  }

  // Tail is within tolerance — leave Kelly at its base value.
  return baseKelly;
}

// ── Risk Report ───────────────────────────────────────────────────────────

/**
 * Map a CVaR magnitude (loss as a fraction of equity) to a discrete risk
 * level. The thresholds are calibrated for daily returns of a retail FX/equity
 * trader:
 *
 *   |CVaR_95| < 1.5%  →  "low"
 *   |CVaR_95| < 3.0%  →  "moderate"
 *   |CVaR_95| < 5.0%  →  "high"
 *   |CVaR_95| ≥ 5.0%  →  "extreme"
 *
 * The 5% "extreme" threshold matches the default daily loss limit on the
 * "position-size" rule in `createDefaultRiskRules` (5% daily loss limit).
 */
function riskLevelFromCVar(cvar95: number): RiskLevel {
  const loss = Math.abs(cvar95);
  if (loss < 0.015) return "low";
  if (loss < 0.03) return "moderate";
  if (loss < 0.05) return "high";
  return "extreme";
}

/**
 * Build a human-readable recommendation string from the risk metrics + the
 * trader's current open positions.
 *
 * The recommendation weaves together:
 *  • the risk level (high/extreme → caution),
 *  • the Kelly advice (scale up / leave / scale down),
 *  • the concentration check (too many positions / oversized single position).
 */
function buildRecommendation(
  level: RiskLevel,
  dynamicKelly: number,
  baseKelly: number,
  positions: RiskPosition[]
): string {
  const lines: string[] = [];

  // ── Risk-level callout
  switch (level) {
    case "low":
      lines.push(
        "Tail risk is low — CVaR_95 below 1.5%. Standard position sizing is acceptable."
      );
      break;
    case "moderate":
      lines.push(
        "Tail risk is moderate (1.5-3% CVaR_95). Use standard risk controls: per-trade stop, daily loss limit, max 3-4 open positions."
      );
      break;
    case "high":
      lines.push(
        "Tail risk is high (3-5% CVaR_95). Tighten stops, halve new-entry size, and avoid correlated adds until CVaR normalises."
      );
      break;
    case "extreme":
      lines.push(
        "Tail risk is EXTREME (CVaR_95 ≥ 5%). Recommend: no new entries, tighten stops on existing positions, consider full risk-off until the regime clears."
      );
      break;
  }

  // ── Kelly advice
  if (dynamicKelly < baseKelly * 0.5) {
    lines.push(
      `Dynamic Kelly reduced to ${(dynamicKelly * 100).toFixed(2)}% (vs base ${(baseKelly * 100).toFixed(2)}%) — tail risk is pressuring position sizing.`
    );
  } else if (dynamicKelly > baseKelly) {
    lines.push(
      `Dynamic Kelly scaled UP to ${(dynamicKelly * 100).toFixed(2)}% (base ${(baseKelly * 100).toFixed(2)}%) — tail is thin enough to lean in slightly.`
    );
  } else {
    lines.push(
      `Dynamic Kelly holding at base ${(baseKelly * 100).toFixed(2)}% — CVaR within tolerance band.`
    );
  }

  // ── Concentration check
  if (positions.length >= 5) {
    lines.push(
      `${positions.length} open positions — consider pruning to reduce cognitive load and correlation exposure.`
    );
  }

  // Per-symbol concentration: any single symbol > 25% of total lots is flagged.
  const totalLots = positions.reduce((s, p) => s + Math.abs(p.quantity), 0);
  if (totalLots > 0) {
    const perSymbol = new Map<string, number>();
    for (const p of positions) {
      perSymbol.set(
        p.symbol,
        (perSymbol.get(p.symbol) ?? 0) + Math.abs(p.quantity)
      );
    }
    for (const [sym, lots] of perSymbol) {
      if (lots / totalLots > 0.25) {
        lines.push(
          `Concentration alert: ${sym} is ${((lots / totalLots) * 100).toFixed(0)}% of total lots — consider diversifying.`
        );
      }
    }
  }

  return lines.join(" ");
}

/**
 * Compute the full risk report for a portfolio given a returns series.
 *
 * @param positions  Currently open positions (for the concentration check + recommendation).
 * @param returns    Period returns series (e.g. daily P&L % over the last N days).
 * @param baseKelly   Optional base Kelly fraction. Defaults to 0.25 (quarter-Kelly) which is
 *                    the standard conservative default for retail traders.
 * @param tolerance   Optional max drawdown tolerance. Defaults to 0.05 (5%) which matches
 *                    the default daily loss limit in `createDefaultRiskRules`.
 */
export function riskReport(
  positions: RiskPosition[],
  returns: number[],
  baseKelly: number = 0.25,
  tolerance: number = 0.05
): RiskReport {
  const var95 = computeVaR(returns, 0.95);
  const var99 = computeVaR(returns, 0.99);
  const cvar95 = computeCVaR(returns, 0.95);
  const cvar99 = computeCVaR(returns, 0.99);

  const dynamicKelly = computeDynamicKelly(baseKelly, cvar95, tolerance);
  const riskLevel = riskLevelFromCVar(cvar95);
  const recommendation = buildRecommendation(
    riskLevel,
    dynamicKelly,
    baseKelly,
    positions
  );

  return {
    var95,
    var99,
    cvar95,
    cvar99,
    dynamicKelly,
    riskLevel,
    recommendation,
  };
}
