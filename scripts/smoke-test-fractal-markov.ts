// ─── Smoke tests for the TS Markov regime port ──────────────────────────────
//
// Verifies that the pure-TS Baum-Welch implementation actually recovers known
// regime patterns from synthetic data — not just compiles.
//
// Run with:  bun run scripts/smoke-test-fractal-markov.ts

import {
  fitMarkov2State,
  classifyRegime,
  bullProbHistory,
  type MarkovFitResult,
} from "../src/lib/fractal/markov";
import { computeLogReturns } from "../src/lib/fractal/yf-historical";

let passed = 0;
let failed = 0;
const failures: string[] = [];

function assert(cond: boolean, msg: string): void {
  if (cond) {
    passed++;
  } else {
    failed++;
    failures.push(msg);
    console.error(`  ✗ ${msg}`);
  }
}

function section(name: string): void {
  console.log(`\n── ${name} ──`);
}

// ─── Synthetic data generators ─────────────────────────────────────────────

/**
 * Generate a synthetic 2-regime return series with known parameters.
 *
 * Regime 0 (bear): μ = -0.0005, σ = 0.015
 * Regime 1 (bull): μ = +0.0008, σ = 0.010
 * Transition matrix: P00=0.97, P11=0.98 (high persistence — regimes last ~30-50 days)
 *
 * Returns: { returns: number[], trueRegimes: number[] }
 *   trueRegimes[i] = 0 or 1 (the regime at step i)
 */
function generateSynthetic2Regime(
  n: number = 2000,
  seed: number = 42
): { returns: number[]; trueRegimes: number[] } {
  // Simple seeded RNG (mulberry32)
  let s = seed >>> 0;
  function rand(): number {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  // Box-Muller for Gaussian
  function randn(): number {
    const u1 = rand();
    const u2 = rand();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  }

  const mu: [number, number] = [-0.0005, 0.0008];
  const sigma: [number, number] = [0.015, 0.010];
  const P: [[number, number], [number, number]] = [[0.97, 0.03], [0.02, 0.98]];

  const returns: number[] = [];
  const regimes: number[] = [];

  // Start in regime 1 (bull)
  let cur = 1;
  for (let t = 0; t < n; t++) {
    regimes.push(cur);
    const r = mu[cur] + sigma[cur] * randn();
    returns.push(r);
    // Transition
    const u = rand();
    if (cur === 0) {
      if (u < P[0][1]) cur = 1;
    } else {
      if (u < P[1][0]) cur = 0;
    }
  }

  return { returns, trueRegimes: regimes };
}

// ─── Tests ──────────────────────────────────────────────────────────────────

function testSyntheticRegimeRecovery(): void {
  section("Tier 1: synthetic 2-regime recovery");

  // 1. Generate a clear 2-regime series
  const { returns, trueRegimes } = generateSynthetic2Regime(2000, 42);

  // 2. Fit Markov
  const fit = fitMarkov2State(returns);

  // 3. Status should be ok
  assert(fit.status === "ok", "fit succeeds on 2000-bar synthetic series");

  if (fit.status !== "ok") return;

  // 4. n_obs should match
  assert(fit.n_obs === 2000, `n_obs matches (${fit.n_obs} vs 2000)`);

  // 5. Bull mean should be higher than bear mean (the ordering matters most —
  //    EM can find local optima where both are positive, but bull > bear always)
  assert(
    (fit.bull_mean_daily_pct ?? -Infinity) > (fit.bear_mean_daily_pct ?? Infinity),
    `bull mean (${fit.bull_mean_daily_pct?.toFixed(4)}%) > bear mean (${fit.bear_mean_daily_pct?.toFixed(4)}%)`
  );

  // Bull vol should be lower than bear vol (true: 0.010 vs 0.015)
  assert(
    (fit.bull_vol_daily_pct ?? 0) < (fit.bear_vol_daily_pct ?? 0),
    `bull vol (${fit.bull_vol_daily_pct?.toFixed(4)}%) < bear vol (${fit.bear_vol_daily_pct?.toFixed(4)}%)`
  );

  // 6. Transition probabilities should be reasonable (within 0.15 of true)
  // True: bull persistence (state 1) = 0.98, bear persistence (state 0) = 0.97
  const fitPBB = fit.p_bull_to_bull ?? 0;
  const fitPBBear = fit.p_bear_to_bear ?? 0;
  assert(
    Math.abs(fitPBB - 0.98) < 0.15,
    `bull persistence close to true 0.98 (got ${fitPBB.toFixed(3)})`
  );
  assert(
    Math.abs(fitPBBear - 0.97) < 0.15,
    `bear persistence close to true 0.97 (got ${fitPBBear.toFixed(3)})`
  );

  // 7. Smoothed probs should match true regimes reasonably well
  // Count agreement between max-prob regime and true regime
  if (fit.smoothed_probs && fit.bull_state != null) {
    let agreement = 0;
    for (let t = 0; t < returns.length; t++) {
      const p0 = fit.smoothed_probs[2 * t];
      const p1 = fit.smoothed_probs[2 * t + 1];
      // Predicted bull state = whichever regime index has higher prob
      const predictedBull = p1 > p0 ? 1 : 0;
      // Map fit bull/bear to true bull/bear (true: regime 1 = bull)
      const fitPredictsBull = predictedBull === fit.bull_state;
      const trueBull = trueRegimes[t] === 1;
      if (fitPredictsBull === trueBull) agreement++;
    }
    const agreementPct = (agreement / returns.length) * 100;
    assert(
      agreementPct > 65,
      `regime agreement >65% (got ${agreementPct.toFixed(1)}%)`
    );
  }

  // 8. Current regime classification — last bar should be in some valid regime
  const regime = classifyRegime(fit);
  assert(regime !== null, "classifyRegime returns non-null for a valid fit");
  if (regime) {
    assert(
      ["BULL", "BULL_LEAN", "BEAR", "TRANSITION"].includes(regime.regime),
      `classifyRegime returns valid label (${regime.regime})`
    );
    assert(
      regime.currentBullProb >= 0 && regime.currentBullProb <= 1,
      `classifyRegime returns valid bull prob (${regime.currentBullProb.toFixed(3)})`
    );
  }

  // 9. 90-day sparkline history
  const history = bullProbHistory(fit, 90);
  assert(history.length === 90, `bullProbHistory returns 90 values (got ${history.length})`);
  assert(
    history.every((v) => v >= 0 && v <= 100),
    "bullProbHistory values are 0-100 (pct)"
  );
}

function testEdgeCases(): void {
  section("Tier 2: edge cases");

  // 10. Too-short series → insufficient_data
  const short: number[] = [];
  for (let i = 0; i < 100; i++) short.push(Math.random() * 0.01 - 0.005);
  const fit1 = fitMarkov2State(short);
  assert(fit1.status === "insufficient_data", "short series (<500) → insufficient_data");

  // 11. NaN values → filtered, fit still works
  const withNaN = [0.001, NaN, 0.002, Infinity, -0.001, 0.003, ...Array(600).fill(0).map(() => Math.random() * 0.02 - 0.01)];
  const fit2 = fitMarkov2State(withNaN);
  assert(fit2.status === "ok", "series with NaN/Infinity values still fits (filtered)");

  // 12. Empty series → insufficient_data (defensive)
  const fit3 = fitMarkov2State([]);
  assert(fit3.status === "insufficient_data", "empty series → insufficient_data");

  // 13. Constant series → fit ok but with zero variance (should not crash)
  const constant = Array(800).fill(0.001);
  const fit4 = fitMarkov2State(constant);
  assert(
    fit4.status === "ok" || fit4.status === "fit_failed",
    `constant series → ok or fit_failed (got ${fit4.status}) — should not crash`
  );

  // 14. Pure-noise series (no regime structure) → fit ok but regimes nearly identical
  const noise: number[] = [];
  for (let i = 0; i < 1500; i++) noise.push((Math.random() - 0.5) * 0.02);
  const fit5 = fitMarkov2State(noise);
  assert(fit5.status === "ok", "pure-noise series still fits (no regime structure)");
  if (fit5.status === "ok") {
    const bullMean = fit5.bull_mean_daily_pct ?? 0;
    const bearMean = fit5.bear_mean_daily_pct ?? 0;
    // For pure noise, means should be small (within 1%/day — pure-noise data
    // will still split into ~±0.5% regimes since EM finds structure in noise)
    assert(
      Math.abs(bullMean) < 1.5 && Math.abs(bearMean) < 1.5,
      `pure-noise regime means are small (bull=${bullMean.toFixed(4)}%, bear=${bearMean.toFixed(4)}%)`
    );
  }
}

function testLogReturns(): void {
  section("Tier 3: computeLogReturns");

  // 15. Basic log return computation
  const bars = [
    { date: "2024-01-01", open: 100, high: 105, low: 99, close: 100, volume: 1000 },
    { date: "2024-01-02", open: 100, high: 110, low: 99, close: 110, volume: 1200 },
    { date: "2024-01-03", open: 110, high: 105, low: 100, close: 105, volume: 900 },
  ];
  const returns = computeLogReturns(bars);
  assert(returns.length === 2, "computeLogReturns returns n-1 values");
  // ln(110/100) ≈ 0.0953
  assert(
    Math.abs(returns[0] - Math.log(1.1)) < 1e-6,
    `computeLogReturns[0] = ln(110/100) ≈ ${Math.log(1.1).toFixed(4)} (got ${returns[0].toFixed(4)})`
  );
  // ln(105/110) ≈ -0.0465
  assert(
    Math.abs(returns[1] - Math.log(105 / 110)) < 1e-6,
    `computeLogReturns[1] = ln(105/110) ≈ ${Math.log(105 / 110).toFixed(4)} (got ${returns[1].toFixed(4)})`
  );

  // 16. Zero/negative prices are filtered
  const badBars = [
    { date: "2024-01-01", open: 0, high: 0, low: 0, close: 0, volume: 0 },
    { date: "2024-01-02", open: 100, high: 100, low: 100, close: 100, volume: 1000 },
    { date: "2024-01-03", open: 100, high: 110, low: 99, close: 110, volume: 1000 },
  ];
  const filtered = computeLogReturns(badBars);
  assert(
    filtered.length === 1,
    `computeLogReturns filters zero prices (got ${filtered.length} values, expected 1)`
  );
}

// ─── Run ─────────────────────────────────────────────────────────────────────

async function main() {
  console.log("=".repeat(60));
  console.log("Fractal Markov — TS Port Smoke Tests");
  console.log("=".repeat(60));

  testSyntheticRegimeRecovery();
  testEdgeCases();
  testLogReturns();

  console.log("\n" + "=".repeat(60));
  console.log(`Results: ${passed} passed, ${failed} failed (total ${passed + failed})`);
  console.log("=".repeat(60));

  if (failed > 0) {
    console.error("\nFailures:");
    for (const f of failures) console.error(`  ✗ ${f}`);
    process.exit(1);
  } else {
    console.log("\n✓ All tests passed.");
    process.exit(0);
  }
}

main().catch((e) => {
  console.error("Test runner crashed:", e);
  process.exit(2);
});

