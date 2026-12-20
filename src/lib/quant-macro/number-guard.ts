// ─── Number guard ────────────────────────────────────────────────────────────
//
// The engine makes every number. A note that contains a number not present in
// its input is rejected. Matching is tolerant of rounding (e.g. a note may
// show 13.4 while the input holds 13.42) and of literal strings (e.g. times
// such as "14:30" that appear in an ISO timestamp).
//
// Pure. No I/O.

export interface GuardResult {
  ok: boolean;
  missing: string[];
  checked: number;
}

const NUMBER_RE = /(?<![A-Za-z0-9_.])\d+(?:[.,]\d+)?(?![A-Za-z0-9_])/g;

function parseNum(s: string): number {
  return Number(s.replace(",", "."));
}

/** Pull all numbers from the input JSON, as numbers and as literal strings. */
function inputNumberSet(input: unknown): { values: number[]; text: string } {
  const values: number[] = [];
  const text = JSON.stringify(input ?? "");
  const walk = (v: unknown) => {
    if (typeof v === "number" && Number.isFinite(v)) values.push(v);
    else if (typeof v === "string") {
      const matches = v.match(/\d+(?:[.,]\d+)?/g) ?? [];
      for (const m of matches) {
        const n = parseNum(m);
        if (Number.isFinite(n)) values.push(n);
      }
    } else if (Array.isArray(v)) {
      for (const x of v) walk(x);
    } else if (v && typeof v === "object") {
      for (const x of Object.values(v as Record<string, unknown>)) walk(x);
    }
  };
  walk(input);
  return { values, text };
}

/**
 * Check every number in `note` against `input`.
 * A note number passes when it equals an input number, or matches it after
 * rounding to the note number's decimal places, or appears literally in the
 * input text (covers HH:MM times and dates).
 */
export function checkNumbers(note: string, input: unknown): GuardResult {
  const { values, text } = inputNumberSet(input);
  const noteNums = note.match(NUMBER_RE) ?? [];
  const missing: string[] = [];

  for (const raw of noteNums) {
    const n = parseNum(raw);
    if (!Number.isFinite(n)) continue;
    const dp = raw.includes(".") || raw.includes(",") ? raw.split(/[.,]/)[1].length : 0;

    // Literal time or date form in the input (e.g. 14:30 in 2026-12-04T14:30:00Z).
    const literal = raw.length >= 2 && text.includes(raw);

    const roundMatch = values.some((v) => {
      const factor = 10 ** dp;
      return Math.round(v * factor) / factor === Math.round(n * factor) / factor;
    });
    // Compare the un-rounded value too (sign flip / scale tolerance).
    const closeMatch = values.some((v) => Math.abs(v - n) <= Math.max(0.005, Math.abs(v) * 0.002));

    if (!literal && !roundMatch && !closeMatch) missing.push(raw);
  }

  const uniqueMissing = Array.from(new Set(missing));
  return {
    ok: uniqueMissing.length === 0,
    missing: uniqueMissing,
    checked: noteNums.length,
  };
}
