// ─── Invalidation trigger monitor ──────────────────────────────────────────
// For every piece of advice, writes the single data point that would flip the
// view. Monitors for it. Prevents holding a stale thesis.
//
// Input: a view (event_code, direction, trigger condition) + current data.
// Output: whether the view is still valid or should be flipped.

export interface View {
  event_code: string;
  direction: "hawkish" | "dovish" | "neutral";
  trigger: string;           // human‑readable trigger condition
  trigger_field: string;      // machine‑readable field to monitor
  trigger_threshold: number;  // value that would flip the view
  trigger_operator: ">" | "<" | ">=" | "<=" | "!=";
}

export interface InvalidationResult {
  view_still_valid: boolean;
  flipped: boolean;
  reason: string;
  current_value: number;
  threshold: number;
}

/** Check if a view's invalidation trigger has fired. */
export function checkInvalidation(
  view: View,
  currentValue: number
): InvalidationResult {
  let flipped = false;
  switch (view.trigger_operator) {
    case ">":
      flipped = currentValue > view.trigger_threshold;
      break;
    case "<":
      flipped = currentValue < view.trigger_threshold;
      break;
    case ">=":
      flipped = currentValue >= view.trigger_threshold;
      break;
    case "<=":
      flipped = currentValue <= view.trigger_threshold;
      break;
    case "!=":
      flipped = currentValue !== view.trigger_threshold;
      break;
  }

  const reason = flipped
    ? `Invalidation triggered: ${view.trigger_field} ${view.trigger_operator} ${view.trigger_threshold} (current: ${currentValue}). View flips.`
    : `View still valid: ${view.trigger_field} = ${currentValue} (threshold: ${view.trigger_operator} ${view.trigger_threshold}).`;

  return {
    view_still_valid: !flipped,
    flipped,
    reason,
    current_value: currentValue,
    threshold: view.trigger_threshold,
  };
}