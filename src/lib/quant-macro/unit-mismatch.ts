// ─── Unit-mismatch detection for macro prints ────────────────────────────────
//
// A proxy FRED series can hold a different unit than the event it fills
// (index level 104.09 for "CPI y/y" whose forecast is 103.673, or payroll
// LEVELS for a "Change" event). Using the raw difference as a surprise would
// print nonsense magnitudes. This pure rule flags those cases so callers can
// use the SIGN of the surprise only. Ported from the post-event card work.

export interface UnitMismatchInput {
  eventName: string;
  actual: number | null;
  forecast: number | null;
  previous?: number | null;
}

const PERCENT_NAME_HINT = /\b(y\/y|m\/m|q\/q|yoy|mom|qoq)\b|%/i;
const CHANGE_NAME_HINT = /\bchange\b/i;

/**
 * True when actual/forecast are probably not in the units the event name
 * implies:
 *  - percent-type event (y/y, m/m, %, …) with a value outside ±20, or
 *  - "Change" event whose actual is a large level (>1000) while the forecast
 *    is not on the same scale (or vice versa), or
 *  - a >5× scale gap between actual and forecast/previous.
 */
export function detectUnitMismatch(input: UnitMismatchInput): boolean {
  const { eventName, actual, forecast, previous } = input;
  if (actual == null || forecast == null) return false;
  const name = eventName ?? "";

  if (PERCENT_NAME_HINT.test(name) && (Math.abs(actual) > 20 || Math.abs(forecast) > 20)) {
    return true;
  }

  if (CHANGE_NAME_HINT.test(name)) {
    const aBig = Math.abs(actual) > 1000;
    const fBig = Math.abs(forecast) > 1000;
    if (aBig !== fBig) return true;
  }

  const refs = [forecast, previous].filter(
    (v): v is number => v != null && Number.isFinite(v) && v !== 0
  );
  for (const ref of refs) {
    const ratio = Math.abs(actual) / Math.abs(ref);
    // Scale gap: actual >5× or <1/5 of a reference, when both are non-trivial.
    if (Math.abs(actual) > 1 && Math.abs(ref) > 1 && (ratio > 5 || ratio < 0.2)) {
      return true;
    }
  }
  return false;
}
