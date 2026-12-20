// ─── Kill criteria ───────────────────────────────────────────────────────────
//
// For each model or class: the out-of-sample condition at which it is retired.
// Example: worse than the do-nothing baseline over two consecutive quarters.
// Pure evaluation; results are printed by the scoring job.

export type ModelClass =
  | "reaction_model"
  | "gate"
  | "direction_state"
  | "headline_tagger"
  | "regime_v2";

export interface KillCriterion {
  modelClass: ModelClass;
  metric: string;
  /** higher_is_worse for error scores (Brier); lower_is_worse for EV. */
  direction: "higher_is_worse" | "lower_is_worse";
  baseline: string;
  quarters: number;
  rule: string;
}

export const KILL_CRITERIA: KillCriterion[] = [
  {
    modelClass: "reaction_model",
    metric: "brier",
    direction: "higher_is_worse",
    baseline: "do nothing (0.25 Brier on a coin flip) / random",
    quarters: 2,
    rule: "Retire if Brier is worse than the do-nothing baseline for 2 quarters in a row.",
  },
  {
    modelClass: "gate",
    metric: "ev",
    direction: "lower_is_worse",
    baseline: "stand aside always (EV 0)",
    quarters: 2,
    rule: "Retire if gate EV is below the stand-aside baseline for 2 quarters in a row.",
  },
  {
    modelClass: "direction_state",
    metric: "hit_rate",
    direction: "lower_is_worse",
    baseline: "coin flip (0.50)",
    quarters: 4,
    rule: "Retire the state rule if +5d hit rate is below 0.50 for 4 quarters.",
  },
  {
    modelClass: "headline_tagger",
    metric: "precision",
    direction: "lower_is_worse",
    baseline: "random 0.25",
    quarters: 2,
    rule: "Retire the tagger if high-impact precision is below 0.25 for 2 quarters.",
  },
  {
    modelClass: "regime_v2",
    metric: "brier",
    direction: "higher_is_worse",
    baseline: "always calm",
    quarters: 2,
    rule: "Retire regime v2 if it is worse than the always-calm baseline for 2 quarters.",
  },
];

export interface QuarterResult {
  quarter: string; // "2026-Q4"
  score: number;
  baseline: number;
}

export interface KillEvaluation {
  retire: boolean;
  reason: string;
  streak: number;
}

/** Pure: evaluate the trailing quarters against one class's criterion. */
export function evaluateKillCriteria(
  modelClass: ModelClass,
  quarters: QuarterResult[]
): KillEvaluation {
  const criterion = KILL_CRITERIA.find((c) => c.modelClass === modelClass);
  if (!criterion) return { retire: false, reason: "no criterion defined", streak: 0 };
  if (quarters.length < criterion.quarters) {
    return {
      retire: false,
      reason: `not enough history: ${quarters.length}/${criterion.quarters} quarters`,
      streak: 0,
    };
  }
  const tail = quarters.slice(-criterion.quarters);
  const worse = (q: QuarterResult) =>
    criterion.direction === "higher_is_worse"
      ? q.score > q.baseline
      : q.score < q.baseline;
  let streak = 0;
  for (let i = quarters.length - 1; i >= 0; i--) {
    if (worse(quarters[i])) streak++;
    else break;
  }
  const retire = tail.every(worse);
  return {
    retire,
    reason: retire
      ? `score is worse than the baseline for ${criterion.quarters} quarters in a row (${criterion.metric})`
      : `trailing ${criterion.quarters}-quarter window is not all worse than the baseline`,
    streak,
  };
}
