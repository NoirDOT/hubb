// ─── Regime suite: one composite read from independent components ───────────
//
// The checklist's regime item, done properly: regime v2 (policy stance +
// inflation/labour trends) is one component. This suite adds the dollar-smile
// leg, the leading-edge surprise momentum and the curve-slope change, scores
// each component's dollar direction (+1 firm / −1 soft / 0 unreadable), and
// reports the composite label WITH disagreements named — never averaged away.
// Pure function; the explainer supplies stored engine values only.

import type { DollarSmileLeg } from "./macro-explainer";

export interface RegimeSuiteInputs {
  policyStance: string | null;
  inflationTrend: string | null;
  labourTrend: string | null;
  smileLeg: DollarSmileLeg;
  usdMomentum: number | null;
  slopeChgBp: number | null;
  vix: number | null;
}

export interface RegimeSuiteResult {
  label: "firm-dollar regime" | "soft-dollar regime" | "mixed / transitional regime";
  /** Sum of component signs: + firm dollar, − soft dollar. */
  score: number;
  firm: string[];
  soft: string[];
  unreadable: string[];
}

export function classifyRegimeSuite(inp: RegimeSuiteInputs): RegimeSuiteResult {
  const firm: string[] = [];
  const soft: string[] = [];
  const unreadable: string[] = [];

  if (inp.policyStance === "tightening") firm.push("policy tightening");
  else if (inp.policyStance === "easing") soft.push("policy easing");
  else unreadable.push("policy stance");

  if (inp.inflationTrend === "rising") firm.push("rising inflation");
  else if (inp.inflationTrend === "falling") soft.push("falling inflation");
  else unreadable.push("inflation trend");

  if (inp.labourTrend === "falling") soft.push("softening labour");
  else if (inp.labourTrend === "rising") firm.push("firm labour");
  else unreadable.push("labour trend");

  if (inp.smileLeg === "haven/funding" || inp.smileLeg === "us-exceptionalism") firm.push(`smile: ${inp.smileLeg}`);
  else if (inp.smileLeg === "soft-middle") soft.push("smile: soft-middle");
  else unreadable.push("smile leg");

  if (inp.usdMomentum != null && Number.isFinite(inp.usdMomentum) && inp.usdMomentum !== 0) {
    if (inp.usdMomentum > 0) firm.push("surprise momentum +");
    else soft.push("surprise momentum −");
  } else unreadable.push("surprise momentum");

  if (inp.slopeChgBp != null && Number.isFinite(inp.slopeChgBp)) {
    if (inp.slopeChgBp < 0) soft.push("curve flattening");
    else if (inp.slopeChgBp > 0) firm.push("curve steepening");
    else unreadable.push("curve slope change");
  } else unreadable.push("curve slope change");

  if (inp.vix != null && Number.isFinite(inp.vix)) {
    if (inp.vix >= 22) firm.push("elevated VIX (haven bid)");
    else if (inp.vix < 18) soft.push("calm VIX");
  } else unreadable.push("VIX");

  const score = firm.length - soft.length;
  const label =
    score >= 3 ? "firm-dollar regime" : score <= -3 ? "soft-dollar regime" : "mixed / transitional regime";
  return { label, score, firm, soft, unreadable };
}
