// ─── Macro explainer: model-by-model reasoning, engine numbers only ─────────
//
// The long-form companion to the guided brief: for each model HUBB already
// runs (regime v2, rate path, direction state, economic surprise index, COT
// crowding, measured reactions, driver attribution, cycle/liquidity check)
// it states the reading, explains what moved,
// and gives the FX implication in plain English. Then it combines the reads
// (including conflicts) and adds per-currency notes and the week ahead.
//
// Rules:
//   - Every number comes from the engine/snapshot/DB. No LLM invents numbers.
//   - Disagreement is reported as disagreement, never averaged away.
//   - Consensus and proxy surprise data are labelled and never pooled.
//   - Missing inputs are stated as unavailable, not filled in.
//
// Delivered to the macro channels (chunked) after the daily brief and shown
// on the Advisor page via /api/quant-macro/explainer.

import { db } from "@/lib/db";
import { getMacroSnapshot } from "./persist";
import { classifyEvent, getAllDirectionStates, parseEventNumber, type DirectionState } from "./direction-state";
import { getLatestRegimeV2, isRegimeV2Fresh, regimeV2Label } from "./regime-v2";
import { getRatePath } from "./rate-path-store";
import { getPreferredEventReactionMap } from "./event-reactions";
import { getDriverAttributionReport } from "./driver-attribution";
import { getSurpriseMomentumIndex } from "./surprise-index";
import { classifyRegimeSuite } from "./regime-suite";
import { pushToChannels } from "@/lib/edgelog/channels";

// ─── Economic surprise index (pure) ─────────────────────────────────────────

export interface SurpriseEventInput {
  currency: string;
  event: string;
  actual: number;
  forecast: number;
  /** Epoch ms of the release. */
  tsMs: number;
}

export interface CurrencySurprise {
  currency: string;
  /** Scaled mean surprise, roughly ±100 = large. */
  activity: number | null;
  inflation: number | null;
  activityN: number;
  inflationN: number;
  /** Change over the last 2 weeks vs the 2 before (same scale). */
  activityChange: number | null;
  inflationChange: number | null;
  lowCoverage: boolean;
}

const SURPRISE_CLIP_Z = 3;
const SURPRISE_SCALE = 50;
const LOW_COVERAGE_N = 20;

function std(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = xs.reduce((s, x) => s + x, 0) / xs.length;
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
}

/**
 * Surprise indices per currency, split Activity (growth/labour/policy) vs
 * Inflation (prices). z = (actual − forecast) / std of this event's surprises
 * in the sample, clipped ±3; the index is 50 × mean(z), clipped ±150.
 * A release with no prior history uses a relative surprise capped ±3.
 */
export function computeSurpriseIndices(
  events: SurpriseEventInput[],
  nowMs: number
): CurrencySurprise[] {
  const byCode = new Map<string, number[]>();
  for (const e of events) {
    const code = `${e.currency}_${e.event}`;
    const arr = byCode.get(code) ?? [];
    arr.push(e.actual - e.forecast);
    byCode.set(code, arr);
  }
  const zOf = (e: SurpriseEventInput): number => {
    const diffs = byCode.get(`${e.currency}_${e.event}`) ?? [];
    const sd = std(diffs);
    const raw = sd > 0 ? (e.actual - e.forecast) / sd : (e.actual - e.forecast) / Math.max(Math.abs(e.forecast), 1);
    return Math.max(-SURPRISE_CLIP_Z, Math.min(SURPRISE_CLIP_Z, raw));
  };
  const twoWeeks = 14 * 86400000;

  const currencies = Array.from(new Set(events.map((e) => e.currency.toUpperCase()))).sort();
  const out: CurrencySurprise[] = [];
  for (const ccy of currencies) {
    const own = events.filter((e) => e.currency.toUpperCase() === ccy);
    const split = own.map((e) => ({
      z: zOf(e),
      tsMs: e.tsMs,
      inflation: classifyEvent(e.event).family === "inflation",
    }));
    const meanOf = (xs: number[]): number | null =>
      xs.length ? Math.round((xs.reduce((s, x) => s + x, 0) / xs.length) * SURPRISE_SCALE) : null;
    const act = split.filter((s) => !s.inflation);
    const inf = split.filter((s) => s.inflation);
    const recentAct = act.filter((s) => s.tsMs >= nowMs - twoWeeks).map((s) => s.z);
    const olderAct = act.filter((s) => s.tsMs < nowMs - twoWeeks).map((s) => s.z);
    const recentInf = inf.filter((s) => s.tsMs >= nowMs - twoWeeks).map((s) => s.z);
    const olderInf = inf.filter((s) => s.tsMs < nowMs - twoWeeks).map((s) => s.z);
    const change = (r: number[], o: number[]): number | null => {
      if (r.length === 0 || o.length === 0) return null;
      const mr = r.reduce((s, x) => s + x, 0) / r.length;
      const mo = o.reduce((s, x) => s + x, 0) / o.length;
      return Math.round((mr - mo) * SURPRISE_SCALE);
    };
    const clipIdx = (v: number | null): number | null =>
      v == null ? null : Math.max(-150, Math.min(150, v));
    out.push({
      currency: ccy,
      activity: clipIdx(meanOf(act.map((s) => s.z))),
      inflation: clipIdx(meanOf(inf.map((s) => s.z))),
      activityN: act.length,
      inflationN: inf.length,
      activityChange: change(recentAct, olderAct),
      inflationChange: change(recentInf, olderInf),
      lowCoverage: act.length + inf.length < LOW_COVERAGE_N,
    });
  }
  return out;
}

// ─── Cycle & liquidity checks (pure) ────────────────────────────────────────
//
// Book-derived disciplines (Willer/Saunders on cycle position and the dollar,
// Koo on balance-sheet recessions, Nissenbaum/Cullen on who moves FX and how
// liquidity vanishes), restated as engine checks. Every input is a stored
// engine number; missing inputs degrade to "unavailable", never a guess.

export type DollarSmileLeg =
  | "haven/funding"
  | "us-exceptionalism"
  | "soft-middle"
  | "mixed"
  | "unavailable";

/**
 * Which dollar-smile leg the current stored data supports:
 *   - haven/funding: risk is elevated (VIX >= 22) — dollars get bid for
 *     safety/funding regardless of local prints.
 *   - us-exceptionalism: US activity surprises are beating AND the curve is
 *     not flattening (no offsetting slowdown repricing).
 *   - soft-middle: risk is calm (VIX < 18) and US activity is missing —
 *     the synchronized-growth middle where the dollar tends to soften.
 *   - mixed: legs conflict. unavailable: neither leg can be read.
 */
export function classifyDollarSmile(input: {
  vix: number | null;
  usdActivity: number | null;
  slopeChgBp: number | null;
}): DollarSmileLeg {
  const { vix, usdActivity, slopeChgBp } = input;
  if (vix != null && vix >= 22) return "haven/funding";
  if (usdActivity != null && usdActivity > 0 && (slopeChgBp == null || slopeChgBp >= 0)) {
    return "us-exceptionalism";
  }
  if (vix != null && vix < 18 && usdActivity != null && usdActivity <= 0) return "soft-middle";
  if (vix == null && usdActivity == null) return "unavailable";
  return "mixed";
}

export type LeadingEdgeAgreement = "agree" | "disagree" | "unavailable";

/**
 * Leading-edge vs coincident check: the decayed 30d surprise-momentum index
 * (leading) against the USD direction state (coincident, set only by
 * direction-setting prints). Disagreement means the state is likely lagging
 * a turn already visible in surprises — reported, never averaged away.
 */
export function leadingEdgeAgreement(
  usdMomentum: number | null,
  stance: string | null | undefined
): LeadingEdgeAgreement {
  if (usdMomentum == null || !Number.isFinite(usdMomentum) || usdMomentum === 0) return "unavailable";
  if (stance !== "hawkish" && stance !== "dovish") return "unavailable";
  const momentumSign = usdMomentum > 0 ? 1 : -1;
  const stanceSign = stance === "hawkish" ? 1 : -1;
  return momentumSign === stanceSign ? "agree" : "disagree";
}

// ─── Report shape (pure) ────────────────────────────────────────────────────

export interface ExplainerModelRow {
  model: string;
  stage: string;
  regime: string;
  reading: string;
}

export interface MacroExplainer {
  asof: string;
  regimeLine: string;
  riskLine: string;
  models: ExplainerModelRow[];
  modelNotes: Array<{ model: string; note: string }>;
  combining: string;
  currencyNotes: Array<{ currency: string; note: string }>;
  weekAhead: string[];
  caveats: string[];
}

function fmtSigned(n: number | null | undefined, digits = 2): string {
  if (n == null || !Number.isFinite(n)) return "—";
  return `${n > 0 ? "+" : ""}${n.toFixed(digits)}`;
}

/** Render as plain text sections (Telegram/Discord friendly). Pure. */
export function renderExplainer(e: MacroExplainer): string {
  const lines: string[] = [];
  lines.push(`TRADE IDEAS — ${e.asof}`);
  lines.push(`Regime: ${e.regimeLine}`);
  lines.push(`Risk: ${e.riskLine}`);
  lines.push("");
  lines.push("MODEL TABLE");
  for (const m of e.models) {
    lines.push(`• ${m.model} | ${m.stage} | ${m.regime}`);
    lines.push(`   ${m.reading}`);
  }
  lines.push("");
  for (const n of e.modelNotes) {
    lines.push(`${n.model} — ${n.note}`);
    lines.push("");
  }
  lines.push(`Combining the reads — ${e.combining}`);
  lines.push("");
  lines.push("BY CURRENCY");
  for (const c of e.currencyNotes) lines.push(`• ${c.currency}: ${c.note}`);
  if (e.weekAhead.length > 0) {
    lines.push("");
    lines.push("WEEK AHEAD (high impact, UTC)");
    for (const w of e.weekAhead) lines.push(`• ${w}`);
  }
  if (e.caveats.length > 0) {
    lines.push("");
    lines.push("CAVEATS");
    for (const c of e.caveats) lines.push(`• ${c}`);
  }
  return lines.join("\n");
}

/** Split text into channel-sized chunks, preferring blank-line boundaries. */
export function chunkText(text: string, max = 3600): string[] {
  if (text.length <= max) return [text];
  const chunks: string[] = [];
  let rest = text;
  while (rest.length > max) {
    const slice = rest.slice(0, max);
    const cut = Math.max(slice.lastIndexOf("\n\n"), slice.lastIndexOf("\n"));
    const at = cut > max * 0.5 ? cut : max;
    chunks.push(rest.slice(0, at).trimEnd());
    rest = rest.slice(at).trimStart();
  }
  if (rest.length > 0) chunks.push(rest);
  return chunks;
}

// ─── DB gatherer ───────────────────────────────────────────────────────────

function snapshotNum(v: unknown): number | null {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Nearest high-impact calendar events in the next 7 days, as short lines. */
function weekAheadLines(calendar: Array<Record<string, any>>, now: Date): string[] {
  const out: string[] = [];
  for (const ev of calendar) {
    if (String(ev?.importance ?? "").toLowerCase() !== "high") continue;
    const iso = ev?.release_ts_utc ?? ev?.ts_utc;
    const ms = iso
      ? Date.parse(iso)
      : ev?.date && ev?.time && ev.time !== "TBD"
        ? Date.parse(`${ev.date}T${ev.time}:00Z`)
        : NaN;
    if (!Number.isFinite(ms)) continue;
    if (ms < now.getTime() - 3600000 || ms > now.getTime() + 7 * 86400000) continue;
    const d = new Date(ms);
    const day = d.toISOString().slice(5, 10);
    const hhmm = d.toISOString().slice(11, 16);
    out.push(`${day} ${hhmm} ${ev.currency} — ${ev.event}`);
  }
  return out.slice(0, 10);
}

/**
 * Build the explainer from stored engine data. Every section degrades
 * honestly: missing inputs become "unavailable" lines, never invented values.
 */
export async function buildMacroExplainer(now: Date = new Date()): Promise<MacroExplainer> {
  const snap = (await getMacroSnapshot()) as Record<string, any> | null;
  const regime = (snap?.regime ?? {}) as Record<string, any>;
  const risk = (snap?.risk_sentiment ?? {}) as Record<string, any>;
  const states = await getAllDirectionStates();
  const latestV2 = await getLatestRegimeV2();
  const v2 = latestV2 && isRegimeV2Fresh(latestV2, now) ? latestV2 : null;
  const rateRows = await getRatePath(30);
  const lastRate = rateRows[rateRows.length - 1] ?? null;
  const prevRate = rateRows.length > 5 ? rateRows[rateRows.length - 6] : null;
  const { map: reactions, surpriseKind } = await getPreferredEventReactionMap();

  const vix = snapshotNum(regime.vix);
  const spxChg = snapshotNum(regime.spx_chg);
  const pRiskOff = snapshotNum(regime.p_risk_off);

  // Regime + risk lines.
  const regimeLine = v2
    ? `${regimeV2Label(v2)}${v2.pBear != null ? `; bear-state probability ${(v2.pBear * 100).toFixed(0)}%` : ""}.`
    : `No fresh regime snapshot (${String(snap?.regime?.regime_label ?? "unavailable")}).`;
  const riskLine =
    vix == null
      ? "Unavailable (no VIX in the snapshot)."
      : vix < 15
        ? `Risk on (VIX ${vix.toFixed(2)} — calm)${pRiskOff != null ? `, model risk-off probability ${(pRiskOff * 100).toFixed(0)}%` : ""}.`
        : vix < 20
          ? `Neutral (VIX ${vix.toFixed(2)})${pRiskOff != null ? `, risk-off probability ${(pRiskOff * 100).toFixed(0)}%` : ""}.`
          : vix < 30
            ? `Risk off (VIX ${vix.toFixed(2)} elevated)${pRiskOff != null ? `, risk-off probability ${(pRiskOff * 100).toFixed(0)}%` : ""}.`
            : `Crisis caution (VIX ${vix.toFixed(2)}).`;

  // Surprise index from logged consensus events.
  let surpriseRows: CurrencySurprise[] = [];
  let surpriseKindUsed: string = "none";
  try {
    const since = new Date(now.getTime() - 56 * 86400000);
    const evs = await db.qmEvent.findMany({
      where: {
        actual: { not: null },
        forecastLast: { not: null },
        surpriseKind: { in: ["consensus", "proxy"] },
        releaseTsUtc: { gte: since, lte: now },
      },
      orderBy: { releaseTsUtc: "asc" },
      take: 4000,
      select: { currency: true, event: true, actual: true, forecastLast: true, releaseTsUtc: true, surpriseKind: true },
    });
    // One kind only, never pooled: consensus if present, else proxy (and say so).
    const consensus = evs.filter((e) => e.surpriseKind === "consensus");
    const use = consensus.length >= 10 ? consensus : evs.filter((e) => e.surpriseKind === "proxy");
    surpriseKindUsed = consensus.length >= 10 ? "consensus" : use.length > 0 ? "proxy" : "none";
    const inputs: SurpriseEventInput[] = [];
    for (const e of use) {
      if (surpriseKindUsed === "proxy" && ["EUR", "GBP", "JPY"].includes(e.currency.toUpperCase())) continue;
      const a = parseEventNumber(e.actual);
      const f = parseEventNumber(e.forecastLast);
      if (a == null || f == null) continue;
      inputs.push({ currency: e.currency, event: e.event, actual: a, forecast: f, tsMs: e.releaseTsUtc.getTime() });
    }
    surpriseRows = computeSurpriseIndices(inputs, now.getTime());
  } catch {
    surpriseRows = [];
  }
  const usdSurprise = surpriseRows.find((r) => r.currency === "USD") ?? null;

  // COT crowding: the most crowded currency by absolute index.
  const cot = (snap?.cot ?? {}) as Record<string, any>;
  let crowded: { ccy: string; idx: number; side: string } | null = null;
  for (const [ccy, d] of Object.entries(cot)) {
    const idx = snapshotNum(d?.index ?? d?.percentile);
    if (idx == null) continue;
    if (!crowded || Math.abs(idx - 50) > Math.abs(crowded.idx - 50)) {
      crowded = { ccy, idx, side: idx >= 70 ? "crowded long" : idx <= 30 ? "crowded short" : "balanced" };
    }
  }

  // Measured reactions: strongest direction-setter in the map.
  let topReaction: { event: string; pair: string; tier: string; d1: number | null; d5: number | null; n: number } | null = null;
  for (const [eventCode, rows] of Object.entries(reactions ?? {})) {
    for (const r of rows) {
      if (r.drift1dPct == null) continue;
      const rank = r.tier === "direction_setter" ? 3 : r.tier === "day_shifter" ? 2 : 1;
      const cur = topReaction
        ? (topReaction.tier === "direction_setter" ? 3 : topReaction.tier === "day_shifter" ? 2 : 1) * Math.abs(topReaction.d1 ?? 0)
        : -1;
      if (rank * Math.abs(r.drift1dPct) > cur) {
        topReaction = { event: eventCode, pair: r.pair, tier: r.tier, d1: r.drift1dPct, d5: r.drift5dPct, n: r.n };
      }
    }
  }

  const usdState: DirectionState | undefined = states.USD;
  const models: ExplainerModelRow[] = [];
  const modelNotes: Array<{ model: string; note: string }> = [];

  // 1. Regime.
  models.push({
    model: "Regime",
    stage: v2 ? v2.policyStance : "unavailable",
    regime: v2 ? `inflation ${v2.inflationTrend}, labour ${v2.labourTrend}` : "no snapshot",
    reading: v2 ? `bear-state ${v2.pBear != null ? `${(v2.pBear * 100).toFixed(0)}%` : "—"} (${v2.asof})` : "run the weekly job",
  });
  modelNotes.push({
    model: "Regime",
    note: v2
      ? `Policy stance is ${v2.policyStance} with inflation ${v2.inflationTrend} and labour ${v2.labourTrend}${v2.rateChange != null ? ` (policy rate ${fmtSigned(v2.rateChange, 2)}pp)` : ""}. ` +
        `Tightening with sticky inflation is dollar-supportive through rate expectations; if labour keeps deteriorating, the market starts pricing cuts and the dollar leg flips. ` +
        `${v2.pBear != null && v2.pBear > 0.6 ? "The bear-state probability is high, so risk assets deserve less benefit of the doubt." : "The bear-state probability is moderate, so treat it as a backdrop, not a warning."}`
      : "No fresh regime snapshot; the weekly job populates it. Treat the regime as unknown.",
  });

  // 2. Rate path.
  const d2 = lastRate?.dgs2 ?? null;
  const d10 = lastRate?.dgs10 ?? null;
  const slope = d2 != null && d10 != null ? Math.round((d10 - d2) * 100) : null;
  const slopeChg =
    slope != null && prevRate?.dgs2 != null && prevRate?.dgs10 != null
      ? slope - Math.round((prevRate.dgs10 - prevRate.dgs2) * 100)
      : null;
  const implied = lastRate?.expectedChange3m ?? null;
  models.push({
    model: "Rate path",
    stage: slopeChg == null ? "unclear" : slopeChg < 0 ? "flattening" : "steepening",
    regime: `${slope != null ? `2s10s ${slope}bp` : "curve unavailable"}`,
    reading: `2Y ${fmtSigned(d2)}%, 10Y ${fmtSigned(d10)}%, implied 3m ${fmtSigned(implied, 2)}pp`,
  });
  modelNotes.push({
    model: "Rate path",
    note:
      d2 != null && d10 != null
        ? `The 2-year is ${d2.toFixed(2)}% and the 10-year ${d10.toFixed(2)}%${slope != null ? `, a 2s10s slope of ${slope}bp${slopeChg != null ? ` (${fmtSigned(slopeChg, 0)}bp over 5 sessions)` : ""}` : ""}. ` +
          `${implied != null ? `The SOFR-implied path expects ${fmtSigned(implied, 2)}pp over three months. ` : ""}` +
          `${slopeChg != null && slopeChg < 0 ? "A flattening curve usually means the market is pricing less tightening or more slowdown: dollar softer against low yielders, supportive for bonds." : slopeChg != null ? "A steepening curve usually means repricing of growth or term premium: check whether the 2Y or the long end leads." : "Curve direction is unclear."}`
        : "Rate-path rows are unavailable; the curve read is skipped rather than guessed.",
  });

  // 3. Direction state.
  models.push({
    model: "Direction state",
    stage: usdState?.stance ?? "not set",
    regime: usdState ? usdState.source : "no state",
    reading: usdState ? `${usdState.inflationTrend} inflation / ${usdState.labourTrend} labour, ${usdState.changedAt.slice(0, 10)}` : "no direction-setter applied yet",
  });
  modelNotes.push({
    model: "Direction state",
    note: usdState
      ? `USD leans ${usdState.stance}: ${usdState.evidence}. This is a slow-moving lean set only by direction-setting prints (rate decisions, CPI/PCE, jobs) - it frames the week, it is not an entry.`
      : "No direction state yet for USD; it updates automatically after direction-setting releases.",
  });

  // 4. Surprise index.
  models.push({
    model: "Surprise index",
    stage: usdSurprise?.activity != null ? (usdSurprise.activity > 0 ? "activity beats" : "activity misses") : "unavailable",
    regime: usdSurprise?.inflation != null ? (usdSurprise.inflation > 0 ? "prices hot" : "prices cool") : "inflation unavailable",
    reading: usdSurprise
      ? `US act ${fmtSigned(usdSurprise.activity, 0)} (n=${usdSurprise.activityN}), infl ${fmtSigned(usdSurprise.inflation, 0)} (n=${usdSurprise.inflationN})${usdSurprise.lowCoverage ? ", low coverage" : ""}`
      : "no logged consensus events with actuals",
  });
  modelNotes.push({
    model: "Surprise index",
    note: usdSurprise
      ? `Against forecasts, US activity is ${fmtSigned(usdSurprise.activity, 0)} (${usdSurprise.activity != null && usdSurprise.activity > 0 ? "releases beat" : "releases missed"}) and inflation ${fmtSigned(usdSurprise.inflation, 0)} (${usdSurprise.inflation != null && usdSurprise.inflation > 0 ? "hotter than expected" : "cooler than expected"}) over 8 weeks, from ${surpriseKindUsed} surprises${surpriseKindUsed === "proxy" ? " (proxy expectations - no logged consensus yet, treat as rough)" : ""}. ` +
        `Activity beats with cooling prices support risk-on and a softer dollar; weak activity with hot prices is stagflation and supports havens.${usdSurprise.lowCoverage ? " Coverage is thin, so one release moves the index a lot." : ""}`
      : "No consensus events with actuals in the last 8 weeks, so no surprise read. Actuals fill in as releases are captured.",
  });

  // 5. COT crowding.
  models.push({
    model: "COT crowding",
    stage: crowded?.ccy ?? "unavailable",
    regime: crowded?.side ?? "no COT data",
    reading: crowded ? `index ${crowded.idx.toFixed(0)}` : "no COT in the snapshot",
  });
  modelNotes.push({
    model: "COT crowding",
    note: crowded
      ? `${crowded.ccy} is the most stretched position (index ${crowded.idx.toFixed(0)} = ${crowded.side}). Crowded positioning confirms an existing trend but raises reversal risk when its driver fades - it argues for smaller size and wider stops late, not for chasing.`
      : "No COT data in the snapshot; positioning is skipped rather than assumed.",
  });

  // 6. Measured reactions.
  models.push({
    model: "Measured reactions",
    stage: topReaction?.event ?? "unavailable",
    regime: topReaction ? `${topReaction.pair} ${topReaction.tier}` : "no stored rows",
    reading: topReaction ? `+1d ${fmtSigned(topReaction.d1)}%, +5d ${fmtSigned(topReaction.d5)}% (n=${topReaction.n})` : "daily job fills this",
  });
  modelNotes.push({
    model: "Measured reactions",
    note: topReaction
      ? `For ${topReaction.event}, ${topReaction.pair} moved ${fmtSigned(topReaction.d1)}% on average the day after and ${fmtSigned(topReaction.d5)}% after a week across ${topReaction.n} releases (${surpriseKind} surprises). n is small, so this is context for the aftermath, not an edge by itself.`
      : "No stored reaction rows yet; the daily job measures them once events have actuals and bars.",
  });

  // 7. Dominant drivers + decayed surprise momentum (stored-bars/FRED only).
  let driverLine = "Driver check unavailable (not enough stored daily bars).";
  let momentumLine = "Surprise momentum unavailable (no scored surprises in 30 days).";
  let usdMomentum: number | null = null;
  try {
    const [drivers, momentum] = await Promise.all([
      getDriverAttributionReport(now).catch(() => null),
      getSurpriseMomentumIndex(now).catch(() => []),
    ]);
    if (drivers) {
      const bits = drivers.window20
        .filter((r) => r.dominant?.correlation != null)
        .map((r) => `${r.pair}: ${r.dominant!.label} (r=${r.dominant!.correlation!.toFixed(2)}, n=${r.dominant!.n})`);
      const changedBit = drivers.changed.length
        ? ` Driver changed vs 60d: ${drivers.changed.map((c) => `${c.pair} ${c.from} → ${c.to}`).join("; ")}.`
        : "";
      if (bits.length) driverLine = `${bits.join(" · ")}.${changedBit} Read with R²/n — descriptive, not causal.`;
    }
    const scored = momentum.filter((m) => m.index != null);
    usdMomentum = momentum.find((m) => m.currency.toUpperCase() === "USD")?.index ?? null;
    if (scored.length) {
      momentumLine = scored
        .map((m) => `${m.currency} ${m.index! > 0 ? "+" : ""}${m.index!.toFixed(2)} (${m.source}, n=${m.n})`)
        .join(" · ");
    }
  } catch {
    // Lines stay at their honest-unavailable defaults.
  }
  models.push({
    model: "Driver check",
    stage: driverLine === "Driver check unavailable (not enough stored daily bars)." ? "unavailable" : "20d attribution",
    regime: "20d vs 60d",
    reading: driverLine.slice(0, 110),
  });
  modelNotes.push({ model: "Driver check", note: `${driverLine} Surprise momentum (30d, decayed): ${momentumLine}.` });

  // 8. Cycle & liquidity: smile leg, global-factor dominance, leading edge,
  //    crowding unwind risk. All inputs already gathered above.
  const smile = classifyDollarSmile({ vix, usdActivity: usdSurprise?.activity ?? null, slopeChgBp: slopeChg });
  const smileText: Record<DollarSmileLeg, string> = {
    "haven/funding": "the dollar is in its haven/funding leg — it gets bid when risk rises, whatever any single local print says",
    "us-exceptionalism": "the dollar is in its US-exceptionalism leg — US surprises beating with the curve not flattening pulls capital toward dollars",
    "soft-middle": "the dollar is in the soft middle of the smile — calm risk plus US activity missing is the configuration where the dollar tends to soften",
    mixed: "the smile legs conflict — risk, surprises and the curve are not telling one story, so do not force a dollar narrative",
    unavailable: "the smile leg cannot be read (no VIX and no US surprise index in stored data)",
  };
  const globalFactorBit =
    vix != null && vix >= 22
      ? `Global factor first: at VIX ${vix.toFixed(0)} the shared global risk factor is dominating, so local prints are secondary until risk calms.`
      : vix != null
        ? `Global factor quiet (VIX ${vix.toFixed(0)}): local rate differentials and surprises are free to lead.`
        : "Global factor unreadable (no VIX in the snapshot); treat local-vs-global dominance as unknown.";
  const edge = leadingEdgeAgreement(usdMomentum, usdState?.stance);
  const leadingBit =
    edge === "agree"
      ? `Leading edge agrees: decayed surprise momentum (${usdMomentum! > 0 ? "+" : ""}${usdMomentum!.toFixed(2)}) and the USD ${usdState!.stance} state point the same way.`
      : edge === "disagree"
        ? `Leading edge DISAGREES: surprise momentum (${usdMomentum! > 0 ? "+" : ""}${usdMomentum!.toFixed(2)}) points against the USD ${usdState!.stance} state, which is likely lagging — weight fresh surprises over the state until a direction-setting print resets it.`
        : "Leading-edge check unavailable (no USD momentum figure or no direction state to compare).";
  const crowdedExtreme = crowded && (crowded.idx >= 70 || crowded.idx <= 30) ? crowded : null;
  const liquidityBit = crowdedExtreme
    ? ` Liquidity warning: ${crowdedExtreme.ccy} positioning is ${crowdedExtreme.side} (index ${crowdedExtreme.idx.toFixed(0)}) — crowded books unwind fast when the driver fades, and forced flows (fixes, margin, month-end) are not engine data: check the clock and the calendar before any entry.`
    : "";
  const suite = classifyRegimeSuite({
    policyStance: v2?.policyStance ?? null,
    inflationTrend: v2?.inflationTrend ?? null,
    labourTrend: v2?.labourTrend ?? null,
    smileLeg: smile,
    usdMomentum,
    slopeChgBp: slopeChg,
    vix,
  });
  const suiteBit = `Regime suite: ${suite.label} (score ${suite.score > 0 ? "+" : ""}${suite.score}; firm: ${suite.firm.join(", ") || "none"}; soft: ${suite.soft.join(", ") || "none"}${suite.firm.length && suite.soft.length ? " — components disagree, so treat the label as contested" : ""}).`;
  models.push({
    model: "Cycle & liquidity",
    stage: smile,
    regime: `${vix != null ? `VIX ${vix.toFixed(0)}` : "VIX —"}${pRiskOff != null ? ` · risk-off ${(pRiskOff * 100).toFixed(0)}%` : ""}`,
    reading: `${suite.label}. ${smileText[smile]}. ${leadingBit}`.slice(0, 140),
  });
  modelNotes.push({
    model: "Cycle & liquidity",
    note: `Cycle position decides which force dominates. Right now ${smileText[smile]}. ${globalFactorBit} ${leadingBit} ${suiteBit}${liquidityBit} Correlations and drivers are regime-conditional: when the leg changes, yesterday's driver check expires — re-read it after the next direction-setting print.`,
  });

  // Combine the reads: count dollar-supportive vs dollar-negative leans.
  let dollarFirm = 0;
  let dollarSoft = 0;
  const drivers: string[] = [];
  if (v2) {
    if (v2.policyStance === "tightening") { dollarFirm++; drivers.push("tightening policy"); }
    if (v2.policyStance === "easing") { dollarSoft++; drivers.push("easing policy"); }
    if (v2.labourTrend === "falling") { dollarSoft++; drivers.push("softening labour"); }
    if (v2.inflationTrend === "rising") { dollarFirm++; drivers.push("rising inflation"); }
  }
  if (usdState) { if (usdState.stance === "hawkish") dollarFirm++; else if (usdState.stance === "dovish") dollarSoft++; drivers.push(`USD state ${usdState.stance}`); }
  if (usdSurprise?.inflation != null) { if (usdSurprise.inflation > 0) dollarFirm++; else dollarSoft++; }
  if (usdSurprise?.activity != null) { if (usdSurprise.activity > 0) dollarFirm++; else dollarSoft++; }
  if (slopeChg != null) { if (slopeChg < 0) dollarSoft++; else dollarFirm++; }
  const combining =
    dollarFirm === dollarSoft
      ? `The models split ${dollarFirm}-${dollarSoft} on the dollar (${drivers.join(", ") || "few drivers"}): no clean directional call. Trade the pair in front of you with the gate, keep size normal, and let the next release break the tie.`
      : dollarFirm > dollarSoft
        ? `The models lean ${dollarFirm}-${dollarSoft} toward a firmer dollar (${drivers.join(", ") || "rate and inflation drivers"}). Favour USD-strength setups after confirmation, but check the conflicting sign: a fading driver inside a strong trend is where reversals start.`
        : `The models lean ${dollarSoft}-${dollarFirm} toward a softer dollar (${drivers.join(", ") || "growth and labour drivers"}). Favour USD-weakness setups after confirmation, and treat dollar strength as a crowded trade that could unwind fast.`;

  // Per-currency notes.
  const currencyNotes: Array<{ currency: string; note: string }> = [];
  for (const ccy of ["USD", "EUR", "GBP", "AUD", "NZD", "CAD", "CHF", "JPY"]) {
    const st = states[ccy];
    const sp = surpriseRows.find((r) => r.currency === ccy);
    const cotIdx = snapshotNum(cot[ccy]?.index ?? cot[ccy]?.percentile);
    const bits: string[] = [];
    if (st) bits.push(`${st.stance} (${st.evidence.slice(0, 80)})`);
    else bits.push("no direction state");
    if (sp) {
      bits.push(
        `surprises act ${fmtSigned(sp.activity, 0)} / infl ${fmtSigned(sp.inflation, 0)}${sp.lowCoverage ? " (low coverage)" : ""}`
      );
    }
    if (cotIdx != null) bits.push(`COT ${cotIdx.toFixed(0)}${cotIdx >= 70 ? " crowded long" : cotIdx <= 30 ? " crowded short" : ""}`);
    currencyNotes.push({ currency: ccy, note: bits.join(" · ") });
  }

  const caveats: string[] = [
    "Rules plus context, not a fitted model: FOMC gives eight observations a year, so no per-bank statistical edge is claimed.",
    `Surprise index source: ${surpriseKindUsed === "none" ? "unavailable" : surpriseKindUsed === "proxy" ? "proxy expectations (rolling mean, not real consensus)" : "logged consensus forecasts"}.`,
    "The engine computes every number; this text only places them. It is context, not a trade signal.",
    "Balance-sheet-recession check: unavailable — no stored private credit-demand series. After a debt-bubble collapse, do not assume normal easing transmission (low rates may not revive borrowing) until credit demand is actually observed.",
  ];

  return {
    asof: now.toISOString().slice(0, 10),
    regimeLine,
    riskLine,
    models,
    modelNotes,
    combining,
    currencyNotes,
    weekAhead: weekAheadLines((snap?.calendar ?? []) as Array<Record<string, any>>, now),
    caveats,
  };
}

/** Build and deliver the explainer to the macro channels, chunked. */
export async function sendMacroExplainer(now: Date = new Date()): Promise<{ sent: string[]; chunks: number }> {
  const explainer = await buildMacroExplainer(now);
  const text = renderExplainer(explainer);
  const chunks = chunkText(text);
  const sent: string[] = [];
  for (let i = 0; i < chunks.length; i++) {
    const prefix = chunks.length > 1 ? `Macro explainer (${i + 1}/${chunks.length})\n\n` : "";
    const res = await pushToChannels(
      {
        title: i === 0 ? `Macro explainer — ${explainer.asof}` : `Macro explainer (cont. ${i + 1}/${chunks.length})`,
        message: `${prefix}${chunks[i]}`,
        severity: "low",
      },
      "macro"
    );
    sent.push(...res);
  }
  return { sent, chunks: chunks.length };
}
