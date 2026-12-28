// ─── CB-meeting surprise asymmetry (CognitoMacro framing, measured) ──────────
//
// "With 18bp of tightening priced into tomorrow's BoE decision, a 25bp hike
// is a 7bp hawkish surprise while a hold is an 18bp dovish surprise." That
// arithmetic — scenario surprises from what is priced — needs only the
// implied path and the next meeting date. This module computes it from the
// free sources HUBB already has:
//
//   USD: front CME 3M SOFR contract (Yahoo) vs the effective fed funds rate
//        (DFF) — priced change through the front-contract window. Meeting-
//        agnostic: it is labelled "through front contract", not "next meeting".
//   GBP: BoE SONIA OIS spot at the meeting tenor vs the 1-month spot
//        (official BoE curve, same family the BoE itself uses).
//   Others: no confirmed free OIS/futures source (ECB/BoJ/RBA/BoC/RBNZ/SNB)
//        — rows read "not priced on free data", never a guessed number.
//
// Meeting dates: deliberately NOT hard-coded. The repo already removed stale
// hard-coded meeting dates once (see central-banks.ts honesty notes); this
// module repeats that rule. Fill NEXT_MEETING_HINTS from the official
// calendar when it is refreshed; until then cards read TBD and only the
// meeting-agnostic USD front-contract pricing is shown.

import { fetchFredSeries } from "./fred";
import { fetchImpliedPathProxy } from "./implied-path";
import { getBoeOisSpotCurve, spotAtTenor } from "./boe-ois";
import { CURRENCY_META } from "./constants";

/**
 * Hand-maintained next-meeting dates (ISO 8601 UTC). Empty until the official
 * calendar is checked — a stale date is worse than TBD. Keep in sync with the
 * bank calendars quarterly; parseMeetingHint nulls any date already past.
 */
export const NEXT_MEETING_HINTS: Record<string, string> = {};

export function parseMeetingHint(iso: string | undefined, today: Date = new Date()): Date | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  const d = new Date(t);
  // Stale guard: a meeting date in the past means the hint was not refreshed.
  return d.getTime() > today.getTime() ? d : null;
}

/** Months from today until a future date, rounded to 0.1 (curve tenor input). */
export function monthsUntil(target: Date, today: Date = new Date()): number {
  return Math.round(((target.getTime() - today.getTime()) / (30.44 * 86400000)) * 10) / 10;
}

export interface ScenarioRow {
  label: "hike" | "hold" | "cut";
  /** The policy move in bp (step / 0 / −step). */
  moveBp: number;
  /** Scenario minus priced, in bp: what the market would be surprised by. */
  surpriseBp: number;
}

/**
 * Pure: scenario surprise table. Priced 18bp + step 25bp → hike +7, hold −18,
 * cut −43 (the Dec-16 BoE example this module exists to generalise).
 */
export function scenarioRows(pricedBp: number, stepBp: number): ScenarioRow[] {
  const r = Math.round;
  return [
    { label: "hike", moveBp: stepBp, surpriseBp: r(stepBp - pricedBp) },
    { label: "hold", moveBp: 0, surpriseBp: r(0 - pricedBp) },
    { label: "cut", moveBp: -stepBp, surpriseBp: r(-stepBp - pricedBp) },
  ];
}

export type AsymmetryVerdict = "hawkish_risk_dominates" | "dovish_risk_dominates" | "balanced";

/** Pure: which tail is bigger. Hawkish risk = how hawkish a hike would feel
 * (|hike surprise|); dovish risk = how dovish a hold would feel (|hold
 * surprise|) — the two live options vs what is priced, per the Dec-16
 * framing. A cut tail would only dominate in an easing regime. */
export function asymmetryVerdict(rows: ScenarioRow[]): AsymmetryVerdict {
  const hike = rows.find((r) => r.label === "hike")!;
  const hold = rows.find((r) => r.label === "hold")!;
  const hawkRisk = Math.abs(hike.surpriseBp);
  const dovishRisk = Math.abs(hold.surpriseBp);
  if (hawkRisk > dovishRisk * 1.5) return "hawkish_risk_dominates";
  if (dovishRisk > hawkRisk * 1.5) return "dovish_risk_dominates";
  return "balanced";
}

/** Pure: one honest sentence, in the CognitoMacro framing. */
export function asymmetrySentence(rows: ScenarioRow[], verdict: AsymmetryVerdict): string {
  const hike = rows.find((r) => r.label === "hike")!;
  const hold = rows.find((r) => r.label === "hold")!;
  const fmt = (bp: number) => `${bp > 0 ? "+" : ""}${bp}bp`;
  const tail =
    verdict === "dovish_risk_dominates"
      ? "risk is skewed towards a dovish surprise"
      : verdict === "hawkish_risk_dominates"
        ? "risk is skewed towards a hawkish surprise"
        : "risks are broadly balanced";
  return `A hike is a ${fmt(hike.surpriseBp)} surprise, a hold is a ${fmt(hold.surpriseBp)} surprise — ${tail}.`;
}

export interface MeetingAsymmetryRow {
  ccy: string;
  bank: string;
  nextMeetingUtc: string | null;
  meetingNote: string;
  /** bp of tightening (+) / easing (−) priced through the labelled window. */
  pricedBp: number | null;
  /** What the priced number actually covers (front contract / meeting tenor). */
  pricedThrough: string | null;
  stepBp: number;
  scenarios: ScenarioRow[] | null;
  verdict: AsymmetryVerdict | null;
  sentence: string | null;
  source: string;
}

const NO_FREE_SOURCE =
  "No confirmed free OIS/futures source for this bank (see docs/ideas-for-improvement/05).";

/** Gather all bank rows from the free sources. Never throws. */
export async function getMeetingAsymmetry(today: Date = new Date()): Promise<MeetingAsymmetryRow[]> {
  const rows: MeetingAsymmetryRow[] = [];

  // ── USD: front SOFR contract vs effective fed funds ────────────────────
  try {
    const [proxy, dffSeries] = await Promise.all([
      fetchImpliedPathProxy(today),
      fetchFredSeries("DFF").catch(() => [] as Array<{ date: string; value: number }>),
    ]);
    const dff = [...dffSeries].filter((p) => Number.isFinite(p.value)).at(-1)?.value ?? null;
    if (proxy && dff != null) {
      const front = proxy.implied_rates_pct[0];
      if (front != null) {
        const pricedBp = Math.round((front - dff) * 100);
        const scenarios = scenarioRows(pricedBp, 25);
        const verdict = asymmetryVerdict(scenarios);
        rows.push({
          ccy: "USD",
          bank: CURRENCY_META.USD?.cb ?? "Fed",
          nextMeetingUtc: null,
          meetingNote: "next meeting TBD — fill NEXT_MEETING_HINTS from the official calendar",
          pricedBp,
          pricedThrough: `front contract ${proxy.contracts[0]} (≈3m window)`,
          stepBp: 25,
          scenarios,
          verdict,
          sentence: asymmetrySentence(scenarios, verdict),
          source: proxy.source + "; DFF via FRED",
        });
      }
    }
  } catch {
    /* USD row omitted on failure */
  }

  // ── GBP: BoE OIS spot at the meeting tenor vs 1-month spot ─────────────
  try {
    const curve = await getBoeOisSpotCurve();
    const hint = parseMeetingHint(NEXT_MEETING_HINTS["GBP"], today);
    if (curve && hint) {
      const tenor = monthsUntil(hint, today);
      const s = spotAtTenor(curve.points, tenor);
      const base = spotAtTenor(curve.points, 1);
      if (s != null && base != null) {
        const pricedBp = Math.round((s - base) * 100);
        const scenarios = scenarioRows(pricedBp, 25);
        const verdict = asymmetryVerdict(scenarios);
        rows.push({
          ccy: "GBP",
          bank: CURRENCY_META.GBP?.cb ?? "BoE",
          nextMeetingUtc: hint.toISOString(),
          meetingNote: "from NEXT_MEETING_HINTS (hand-checked calendar)",
          pricedBp,
          pricedThrough: `OIS spot at ${tenor}m vs 1m (curve ${curve.asof})`,
          stepBp: 25,
          scenarios,
          verdict,
          sentence: asymmetrySentence(scenarios, verdict),
          source: "Bank of England SONIA OIS curve (official, daily)",
        });
      }
    }
  } catch {
    /* GBP row omitted on failure */
  }

  // ── The rest: honest no-data rows so the table shows the gap, not blanks ─
  for (const ccy of ["EUR", "JPY", "AUD", "CAD", "NZD", "CHF"]) {
    rows.push({
      ccy,
      bank: CURRENCY_META[ccy]?.cb ?? ccy,
      nextMeetingUtc: null,
      meetingNote: "TBD",
      pricedBp: null,
      pricedThrough: null,
      stepBp: 25,
      scenarios: null,
      verdict: null,
      sentence: null,
      source: NO_FREE_SOURCE,
    });
  }

  return rows;
}
