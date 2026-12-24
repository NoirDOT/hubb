// ─── Post-event result card (what happened + what to expect) ────────────────
//
// The pre-event note says what may happen. This card says what DID happen and
// what the measured history says comes next: actual vs forecast, the surprise
// and its z-score, the price move since release, the measured +1d / +5d drift
// and the invalidation level.
//
// Buckets never mix. A surprise from FRED printed values is labelled "proxy".
// A surprise from a consensus feed is labelled "consensus". The card always
// prints the bucket it used.
//
// Pure: no DB read and no network. The caller passes every number. The number
// guard checks the text against the input before the card can be sent.

import { checkNumbers, type GuardResult } from "./number-guard";
import type { EventTier } from "./direction-state";

export type ResultStage = "T+30m" | "T+2h";

export interface EventResultMove {
  pair: string;
  pct: number | null;
}

export interface EventResultMeasured {
  pair: string;
  tier: EventTier;
  drift1dPct: number | null;
  drift5dPct: number | null;
  signConsistency: number | null;
  n: number;
  confidence: string;
  bucket: "consensus" | "proxy" | "mixed" | "none";
}

export interface EventResultInput {
  currency: string;
  event: string;
  eventCode: string;
  releaseTsUtc: string;
  nowUtc: string;
  stage: ResultStage;
  /** Minutes between the stage due time and the send. 0 when on time. */
  lateMinutes: number;
  actual: string | null;
  forecast: string | null;
  previous: string | null;
  /** Bucket of the actual and the surprise: proxy or consensus. */
  bucket: "consensus" | "proxy" | "none";
  /** True when the printed series uses a different unit than the event, so
   * the size of the surprise has no meaning. Only the sign prints. */
  unitMismatch: boolean;
  surprise: number | null;
  surpriseZ: number | null;
  /** Prior surprises that set the z-score denominator. */
  priorN: number;
  moves: EventResultMove[];
  measured: EventResultMeasured | null;
  blackoutMinutes: number;
  gateAtRelease: { decision: string; untilUtc: string } | null;
  gateNow: { state: string; reason: string } | null;
}

export interface EventResultNote {
  text: string;
  guard: GuardResult;
}

function hhmmUtc(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "--:--";
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

function dayLabel(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return iso.slice(0, 10);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${d.getUTCDate()} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

function r2(x: number | null): number | null {
  return x == null ? null : Math.round(x * 100) / 100;
}

function pctText(x: number | null): string {
  const v = r2(x);
  if (v == null) return "n/a";
  return `${v > 0 ? "+" : ""}${v.toFixed(2)}%`;
}

/** Read the first number in a stored string, or null. */
function numberOf(s: string | null | undefined): number | null {
  if (!s) return null;
  const m = s.replace(/["',\s]/g, "").match(/-?\d+(\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

/** Events whose label quotes a percent change. Their printed value must be a
 * small number. An index level is not a percent change. */
function quotesPercentChange(event: string): boolean {
  return /\b(y\/y|m\/m|q\/q|yoy|mom|qoq)\b/i.test(event) || event.includes("%");
}

/** Events whose label says "Change" but whose stored series holds a level.
 * Example: "Non-Farm Employment Change" printed +166.50 from a level.
 * The value is large and sits on the same scale as the forecast and the
 * previous print. Flag it as a mismatch. */
function isLevelDisguisedAsChange(event: string, a: number, f: number | null, p: number | null): boolean {
  if (!/change/i.test(event)) return false;
  if (Math.abs(a) <= PERCENT_BAND) return false;
  const refs = [f, p].filter((v): v is number => v != null && Math.abs(v) >= 1);
  if (refs.length === 0) return false;
  // A real change is small relative to the level. If the actual is on the same
  // scale as the forecast and the previous, the series holds a level.
  const ratio = Math.abs(a) / Math.min(...refs.map(Math.abs));
  return ratio >= 0.2 && ratio <= 5;
}

/** Largest absolute value that a percent print can have in this calendar. */
const PERCENT_BAND = 20;

/**
 * True when the stored series and the event do not share a unit. Two signs:
 * a percent event with a value far outside the percent band (an index level),
 * or an actual on a scale that the forecast and the previous print do not
 * share. Pure, so the card and its test read the same rule.
 */
export function detectUnitMismatch(args: {
  event: string;
  actual: string | null;
  forecast: string | null;
  previous: string | null;
}): boolean {
  const a = numberOf(args.actual);
  if (a == null) return false;
  const f = numberOf(args.forecast);
  const p = numberOf(args.previous);
  if (quotesPercentChange(args.event)) {
    for (const v of [a, f, p]) {
      if (v != null && Math.abs(v) > PERCENT_BAND) return true;
    }
  }
  // Compare scales only when every reference value is large enough to divide.
  const refs = [f, p].filter((v): v is number => v != null && Math.abs(v) >= 1);
  if (refs.length === 0) return false;
  const ratio = Math.abs(a) / Math.min(...refs.map(Math.abs));
  if (ratio > 5 || ratio < 0.2) return true;
  // A "Change" event whose series holds a level on the same scale.
  return isLevelDisguisedAsChange(args.event, a, f, p);
}

/** Direction of the surprise, with no size. */
function signText(x: number | null): string {
  if (x == null) return "unknown";
  if (x > 0) return "above forecast";
  if (x < 0) return "below forecast";
  return "in line with forecast";
}

function numText(x: number | null, dp = 2): string {
  const v = x == null ? null : Math.round(x * 10 ** dp) / 10 ** dp;
  if (v == null) return "n/a";
  return `${v > 0 ? "+" : ""}${v.toFixed(dp)}`;
}

/** Plain bucket name for the card. */
export function bucketLabel(b: string | null | undefined): string {
  if (b === "consensus") return "consensus";
  if (b === "proxy") return "proxy";
  return "none";
}

/**
 * What the measured study says about the next moves.
 * Only measured numbers print. Without measurement the card says so.
 */
function expectLine(m: EventResultMeasured | null, surpriseZ: number | null): string {
  if (!m) {
    return "Expect next: no measured history for this event. Do not trade the first move.";
  }
  const strongZ = surpriseZ != null && Math.abs(surpriseZ) >= 1;
  if (m.tier === "direction_setter") {
    const d1 = m.drift1dPct != null ? r2(m.drift1dPct) : null;
    const base = `Expect next: this event sets direction. Measured +1d drift on ${m.pair} is ${pctText(d1)}.`;
    return strongZ ? `${base} The surprise is larger than usual, so expect an extended move.` : base;
  }
  if (m.tier === "day_shifter") {
    return `Expect next: the move tends to fade. Measured +5d drift on ${m.pair} is ${pctText(m.drift5dPct)}. Day-shifter only — do not hold for the weekly trend.`;
  }
  return "Expect next: no measured edge. The move is noise for direction. Ignore it.";
}

function invalidationLine(m: EventResultMeasured | null, moves: EventResultMove[]): string {
  const paint =
    (m ? moves.find((x) => x.pair === m.pair && x.pct != null) : undefined) ??
    moves.find((x) => x.pct != null && x.pct !== 0);
  if (!paint) {
    return "Invalidation: no post-release price yet. Wait for the next bar before you read the reaction.";
  }
  const dir = (paint.pct as number) > 0 ? "falls back below" : "rises back above";
  return `Invalidation: if ${paint.pair} ${dir} its pre-release level, the measured drift signal is void.`;
}

/** Build the post-event card and run the number guard. */
export function buildEventResultNote(input: EventResultInput): EventResultNote {
  const ccy = input.currency.toUpperCase();
  const bucket = bucketLabel(input.bucket);
  const moves = input.moves.filter((m) => m.pct != null);
  const moveText = moves.length
    ? moves.map((m) => `${m.pair} ${pctText(m.pct)}`).join(", ")
    : "no stored price bars for the linked pairs";

  const lines: string[] = [];
  lines.push(`POST-EVENT RESULT — ${ccy} ${input.event}`);
  lines.push(
    `Release ${hhmmUtc(input.releaseTsUtc)} UTC, ${dayLabel(input.releaseTsUtc)}. Stage ${input.stage}` +
      (input.lateMinutes > 0 ? ` (late card, ${input.lateMinutes} min after due).` : ".")
  );

  if (input.actual == null) {
    lines.push(
      `Actual: not in the free feed yet. Forecast ${input.forecast ?? "none"}, previous ${input.previous ?? "none"}.`
    );
    lines.push("Surprise: none. The calendar feed gives no actual value for this event.");
  } else {
    lines.push(
      `Actual ${input.actual} (bucket ${bucket}). Forecast ${input.forecast ?? "none"}. Previous ${input.previous ?? "none"}.`
    );
    if (input.unitMismatch) {
      lines.push(
        `Surprise: ${signText(input.surprise)}. Sign only. The printed series uses a different unit than the event, so the size means nothing. No z-score.`
      );
    } else if (input.surprise == null) {
      lines.push(`Surprise: none. The forecast is missing, so the card cannot scale the surprise.`);
    } else {
      const z =
        input.surpriseZ != null
          ? `z ${numText(input.surpriseZ)}, from ${input.priorN} prior surprises`
          : `no z-score yet, only ${input.priorN} prior surprises`;
      lines.push(`Surprise ${numText(input.surprise)} (bucket ${bucket}). ${z}.`);
    }
    if (input.unitMismatch) {
      // A FRED series can hold an index level while the event quotes a change.
      lines.push(
        "Unit caution: the actual is a level from a free series. The event quotes a change. Read the direction, not the number."
      );
    } else if (bucket === "proxy") {
      lines.push(
        "Proxy caution: the printed series can use a different unit than the event. Read the sign of the surprise, not the size."
      );
    }
  }

  lines.push(`Price since release: ${moveText}.`);

  if (input.measured) {
    const m = input.measured;
    const same =
      m.signConsistency != null
        ? `, same sign ${Math.round(m.signConsistency * 100)}%`
        : "";
    lines.push(
      `Measured (${m.pair}, bucket ${bucketLabel(m.bucket)}, n=${m.n}, ${m.confidence}): ${m.tier}. ` +
        `+1d drift ${pctText(m.drift1dPct)}, +5d drift ${pctText(m.drift5dPct)}${same}.`
    );
  } else {
    lines.push("Measured: no stored reaction rows for this event. Low confidence.");
  }

  lines.push(expectLine(input.measured, input.unitMismatch ? null : input.surpriseZ));

  if (input.gateAtRelease) {
    lines.push(
      `Gate at release: ${input.gateAtRelease.decision} until ${hhmmUtc(input.gateAtRelease.untilUtc)} UTC.`
    );
  }
  if (input.gateNow) {
    lines.push(`Gate now: ${input.gateNow.state} — ${input.gateNow.reason}.`);
  }

  lines.push(invalidationLine(input.measured, input.moves));

  const text = lines.join("\n");
  // The guard input holds every printed value: the raw numbers and the
  // formatted strings (a sign such as "-0.10" must be readable by the guard).
  const guardInput = {
    currency: ccy,
    event: input.event,
    eventCode: input.eventCode,
    releaseTsUtc: input.releaseTsUtc,
    nowUtc: input.nowUtc,
    stage: input.stage,
    lateMinutes: input.lateMinutes,
    actual: input.actual,
    forecast: input.forecast,
    previous: input.previous,
    bucket,
    unitMismatch: input.unitMismatch,
    surpriseSign: signText(input.surprise),
    surprise: input.surprise,
    surpriseZ: input.surpriseZ,
    priorN: input.priorN,
    blackoutMinutes: input.blackoutMinutes,
    moves,
    measured: input.measured,
    gateAtRelease: input.gateAtRelease,
    gateNow: input.gateNow,
    display: {
      surprise: input.unitMismatch ? null : numText(input.surprise),
      surpriseZ: numText(input.surpriseZ),
      moves: moves.map((m) => pctText(m.pct)),
      drift1d: input.measured ? pctText(input.measured.drift1dPct) : null,
      drift5d: input.measured ? pctText(input.measured.drift5dPct) : null,
      sameSignPct:
        input.measured?.signConsistency != null
          ? Math.round(input.measured.signConsistency * 100)
          : null,
    },
  };
  const guard = checkNumbers(text, guardInput);
  return { text, guard };
}
