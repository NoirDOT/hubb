// ─── Regime accuracy tracker ───────────────────────────────────────────────
// Tracks your accuracy by regime. You may be sharp in trending regimes and
// lost in choppy ones. That tells you when to trade and when to sit out.
//
// Input: array of { regime, predicted_direction, actual_direction }.
// Output: per‑regime hit rate and a "tradeable" flag.

export interface RegimeCall {
  regime: string;
  predicted_direction: "up" | "down" | "flat";
  actual_direction: "up" | "down" | "flat";
}

export interface RegimeStats {
  regime: string;
  total: number;
  hits: number;
  hit_rate: number;
  tradeable: boolean; // hit_rate > 0.55 and n >= 10
  note: string;
}

export interface RegimeAccuracyResult {
  regimes: RegimeStats[];
  best_regime: string | null;
  worst_regime: string | null;
  note: string;
}

/** Compute accuracy by regime. */
export function trackRegimeAccuracy(calls: RegimeCall[]): RegimeAccuracyResult {
  const byRegime = new Map<string, { total: number; hits: number }>();

  for (const c of calls) {
    if (!byRegime.has(c.regime)) byRegime.set(c.regime, { total: 0, hits: 0 });
    const s = byRegime.get(c.regime)!;
    s.total++;
    if (c.predicted_direction === c.actual_direction) s.hits++;
  }

  const regimes: RegimeStats[] = [];
  for (const [regime, s] of byRegime) {
    const hitRate = s.total > 0 ? s.hits / s.total : 0;
    regimes.push({
      regime,
      total: s.total,
      hits: s.hits,
      hit_rate: Math.round(hitRate * 100) / 100,
      tradeable: hitRate > 0.55 && s.total >= 10,
      note:
        hitRate > 0.55 && s.total >= 10
          ? "Tradeable — edge confirmed in this regime."
          : s.total < 10
          ? "Insufficient sample — keep logging."
          : "No edge in this regime — sit out.",
    });
  }

  regimes.sort((a, b) => b.hit_rate - a.hit_rate);

  return {
    regimes,
    best_regime: regimes[0]?.regime ?? null,
    worst_regime: regimes[regimes.length - 1]?.regime ?? null,
    note: `${regimes.length} regimes tracked. Best: ${regimes[0]?.regime ?? "none"}.`,
  };
}