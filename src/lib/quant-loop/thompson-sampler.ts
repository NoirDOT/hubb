// ─────────────────────────────────────────────────────────────────────────────
// quant-loop/thompson-sampler.ts — Multi-armed bandit over (family × regime).
//
// Replaces the substring filter in poc_epistemic_loop.py:
//   if "Momentum" in f: avoid_families.append("Momentum")
//
// Thompson sampling: maintain a Beta(α, β) prior per (family, regime).
// SUCCESS bumps α, FAILED bumps β. To pick the next family, sample from each
// Beta posterior and take the argmax — this naturally balances exploration
// (high-variance priors get sampled high sometimes) with exploitation
// (high-success priors get sampled high most of the time).
//
// Default prior: Beta(1, 1) = Uniform. So the first cycle for each
// (family, regime) pair is a uniform random pick — exactly what we want
// before we have any evidence.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db";
import type { MechanismFamily, RegimeLabel, SearchPrior } from "./types";
import { MECHANISM_FAMILIES } from "./types";

/**
 * Sample from a Beta(α, β) distribution using two Gamma draws.
 *
 * Beta(α, β) = G(α) / (G(α) + G(β))  where G is Gamma.
 *
 * We use the Marsaglia-Tsang method for Gamma sampling. Good enough for
 * Thompson sampling — we don't need cryptographic-quality randomness.
 */
function sampleBeta(alpha: number, beta: number): number {
  // Clamp to avoid degenerate cases
  const a = Math.max(0.01, alpha);
  const b = Math.max(0.01, beta);

  const x = sampleGamma(a);
  const y = sampleGamma(b);
  return x / (x + y);
}

/**
 * Marsaglia-Tsang Gamma sampler. Shape k >= 1; for k < 1 we use the
 * boosting trick (sample Gamma(k+1) and raise to power 1/k).
 */
function sampleGamma(k: number): number {
  if (k < 1) {
    const u = Math.random();
    return sampleGamma(k + 1) * Math.pow(u, 1 / k);
  }
  const d = k - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  while (true) {
    let x: number, v: number;
    do {
      x = sampleNormal();
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = Math.random();
    if (u < 1 - 0.0331 * x * x * x * x) return d * v;
    if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}

/**
 * Box-Muller normal sample.
 */
function sampleNormal(): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/**
 * Get or create the SearchPrior row for (family, regime).
 *
 * Creates with default Beta(1, 1) on first access.
 */
async function getOrCreatePrior(
  family: MechanismFamily,
  regime: RegimeLabel
): Promise<SearchPrior> {
  const row = await db.qlSearchPrior.upsert({
    where: {
      mechanismFamily_regimeLabel: {
        mechanismFamily: family,
        regimeLabel: regime,
      },
    },
    update: {},
    create: {
      mechanismFamily: family,
      regimeLabel: regime,
      alpha: 1.0,
      beta: 1.0,
      trials: 0,
      successes: 0,
      failures: 0,
    },
  });

  return {
    mechanismFamily: row.mechanismFamily as MechanismFamily,
    regimeLabel: row.regimeLabel as RegimeLabel,
    alpha: row.alpha,
    beta: row.beta,
    trials: row.trials,
    successes: row.successes,
    failures: row.failures,
  };
}

/**
 * Sample a mechanism family for the next hypothesis, given the current regime.
 *
 * Returns the family with the highest Beta(α, β) draw. Falls back to uniform
 * random on any error.
 *
 * @param regimeLabel Current market regime
 * @param excludeFamilies Optional families to exclude (e.g. saturated ones)
 */
export async function sampleNextFamily(
  regimeLabel: RegimeLabel,
  excludeFamilies: MechanismFamily[] = []
): Promise<{ family: MechanismFamily; priors: SearchPrior[] }> {
  const candidates = MECHANISM_FAMILIES.filter(
    (f) => !excludeFamilies.includes(f)
  );

  if (candidates.length === 0) {
    // Edge case — everything excluded. Pick uniformly.
    const family = MECHANISM_FAMILIES[
      Math.floor(Math.random() * MECHANISM_FAMILIES.length)
    ] as MechanismFamily;
    return { family, priors: [] };
  }

  const priors: SearchPrior[] = [];
  for (const family of candidates) {
    const prior = await getOrCreatePrior(family, regimeLabel);
    prior.sampledScore = sampleBeta(prior.alpha, prior.beta);
    priors.push(prior);
  }

  // Argmax over sampled scores
  let bestFamily = candidates[0];
  let bestScore = priors[0].sampledScore ?? 0;
  for (let i = 1; i < priors.length; i++) {
    const score = priors[i].sampledScore ?? 0;
    if (score > bestScore) {
      bestScore = score;
      bestFamily = candidates[i];
    }
  }

  return { family: bestFamily, priors };
}

/**
 * Update the SearchPrior for (family, regime) after a backtest outcome.
 *
 * SUCCESS → α += 1, successes += 1
 * FAILED  → β += 1, failures  += 1
 * (error  → β += 0.5 — partial penalty, less harsh than a clean failure)
 *
 * @param family The mechanism family that was tested
 * @param regimeLabel The regime it was tested under
 * @param outcome "success" | "failed" | "error"
 * @param epochHoldoutActive If true, skip the update (epoch holdout — never
 *   feed this cycle's outcome back into the prior)
 */
export async function updatePrior(
  family: MechanismFamily,
  regimeLabel: RegimeLabel,
  outcome: "success" | "failed" | "error",
  epochHoldoutActive = false
): Promise<SearchPrior | null> {
  if (epochHoldoutActive) {
    return null; // holdout — don't contaminate the prior
  }

  const prior = await getOrCreatePrior(family, regimeLabel);

  let newAlpha = prior.alpha;
  let newBeta = prior.beta;
  let newSuccesses = prior.successes;
  let newFailures = prior.failures;

  if (outcome === "success") {
    newAlpha += 1;
    newSuccesses += 1;
  } else if (outcome === "failed") {
    newBeta += 1;
    newFailures += 1;
  } else {
    // error — partial penalty
    newBeta += 0.5;
    newFailures += 1;
  }

  await db.qlSearchPrior.update({
    where: {
      mechanismFamily_regimeLabel: {
        mechanismFamily: family,
        regimeLabel: regimeLabel,
      },
    },
    data: {
      alpha: newAlpha,
      beta: newBeta,
      trials: prior.trials + 1,
      successes: newSuccesses,
      failures: newFailures,
      lastUpdated: new Date(),
    },
  });

  return {
    mechanismFamily: family,
    regimeLabel: prior.regimeLabel,
    alpha: newAlpha,
    beta: newBeta,
    trials: prior.trials + 1,
    successes: newSuccesses,
    failures: newFailures,
  };
}

/**
 * Get all priors for a given regime (for the UI heatmap).
 */
export async function getPriorsForRegime(
  regimeLabel: RegimeLabel
): Promise<SearchPrior[]> {
  const rows = await db.qlSearchPrior.findMany({
    where: { regimeLabel },
    orderBy: { mechanismFamily: "asc" },
  });
  return rows.map((r) => ({
    mechanismFamily: r.mechanismFamily as MechanismFamily,
    regimeLabel: r.regimeLabel as RegimeLabel,
    alpha: r.alpha,
    beta: r.beta,
    trials: r.trials,
    successes: r.successes,
    failures: r.failures,
  }));
}

/**
 * Get all priors across all regimes (for the full heatmap).
 */
export async function getAllPriors(): Promise<SearchPrior[]> {
  const rows = await db.qlSearchPrior.findMany({
    orderBy: [{ regimeLabel: "asc" }, { mechanismFamily: "asc" }],
  });
  return rows.map((r) => ({
    mechanismFamily: r.mechanismFamily as MechanismFamily,
    regimeLabel: r.regimeLabel as RegimeLabel,
    alpha: r.alpha,
    beta: r.beta,
    trials: r.trials,
    successes: r.successes,
    failures: r.failures,
  }));
}
