// ─── Advisor event note: engine numbers + implication + number guard ─────────
//
// The card is about 8 lines. The engine computes every number; the note only
// places them in a fixed template. Numbers are checked by number-guard before
// the note can be sent. Dates in the card are UTC and Lagos (UTC+1).
//
// No LLM call here. The same structure (event snapshot + implications map
// entry) is what the LLM pass receives later.

import { checkNumbers, type GuardResult } from "./number-guard";
import { findImplication } from "./implications-map";
import type { DirectionState } from "./direction-state";
import { GATE_WINDOW_HOURS, type GateDecision } from "./gate";

export interface EventNoteInput {
  currency: string;
  event: string;
  eventCode?: string;
  releaseTsUtc: string; // ISO
  nowUtc: string; // ISO
  blackoutMinutes: number;
  regime?: { label: string; confidencePct?: number } | null;
  directionState?: DirectionState | null;
  gate?: { decision: GateDecision; digestState?: string; untilUtc?: string } | null;
  history?: {
    n: number;
    bucket: "hot" | "cold" | "inline";
    mean1hPct: number | null;
    kind: "consensus" | "proxy";
  } | null;
  pricedInPct?: number | null;
  preDriftPct?: number | null;
  /** Measured reaction for the pair that trades this currency. */
  measured?: {
    pair: string;
    tier: string;
    drift1dPct: number | null;
    drift5dPct: number | null;
    n: number;
    confidence: string;
  } | null;
  invalidation?: string | null;
}

export interface EventNote {
  text: string;
  guard: GuardResult;
  input: EventNoteInput & { derived: Derived };
}

interface Derived {
  minutesToRelease: number;
  timeUtc: string;
  timeLagos: string;
  untilUtc: string;
  /** Hours before release when the gate window opens (matches gate.ts). */
  gateWindowHours: number;
}

function hhmmUtc(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

/** Build the note text and run the number guard against the input. */
export function buildEventNote(input: EventNoteInput): EventNote {
  const releaseMs = Date.parse(input.releaseTsUtc);
  const nowMs = Date.parse(input.nowUtc);
  const minutesToRelease = Math.round((releaseMs - nowMs) / 60000);
  const releaseMsLagos = releaseMs + 3600000; // Lagos is UTC+1 all year
  const untilMs = releaseMs + input.blackoutMinutes * 60000;

  const derived: Derived = {
    minutesToRelease,
    timeUtc: hhmmUtc(releaseMs),
    timeLagos: hhmmUtc(releaseMsLagos),
    untilUtc: new Date(untilMs).toISOString(),
    gateWindowHours: GATE_WINDOW_HOURS,
  };
  const fullInput = { ...input, derived };

  const ccy = input.currency.toUpperCase();
  const eventCode = input.eventCode ?? `${ccy}_${input.event.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`;
  const implication = findImplication(eventCode);
  const invalidation = input.invalidation ?? implication?.invalidation ?? null;

  const lines: string[] = [];
  const when =
    minutesToRelease >= 0
      ? `in ${minutesToRelease} min`
      : `${Math.abs(minutesToRelease)} min ago`;
  lines.push(
    `${ccy} ${input.event} ${when} (${derived.timeUtc} UTC / ${derived.timeLagos} Lagos).`
  );

  if (input.regime?.label) {
    lines.push(
      `Regime: ${input.regime.label}` +
        (input.regime.confidencePct != null ? `, ${Math.round(input.regime.confidencePct)}%.` : ".")
    );
  }
  if (input.directionState) {
    lines.push(
      `Direction state: ${ccy} ${input.directionState.stance} — ${input.directionState.evidence}.`
    );
  }
  if (input.pricedInPct != null) {
    lines.push(`Priced in: about ${Math.round(input.pricedInPct * 100)}% by the pre-release drift proxy.`);
  }
  if (input.preDriftPct != null) {
    lines.push(`Pre-release drift over 24h: ${input.preDriftPct > 0 ? "+" : ""}${input.preDriftPct.toFixed(2)}%.`);
  }
  if (input.measured) {
    const m = input.measured;
    const parts: string[] = [];
    if (m.drift1dPct != null) {
      parts.push(`+1d ${m.drift1dPct > 0 ? "+" : ""}${m.drift1dPct.toFixed(2)}%`);
    }
    if (m.drift5dPct != null) {
      parts.push(`+5d ${m.drift5dPct > 0 ? "+" : ""}${m.drift5dPct.toFixed(2)}%`);
    }
    lines.push(
      `Measured (${m.pair}, n=${m.n}, ${m.confidence}): ${eventCode} ${m.tier}` +
        (parts.length ? ` — drift ${parts.join(", ")}.` : ".")
    );
  }
  if (input.history) {
    const h = input.history;
    const mean =
      h.mean1hPct != null
        ? `, mean +1h move ${h.mean1hPct > 0 ? "+" : ""}${h.mean1hPct.toFixed(2)}%`
        : "";
    lines.push(`History (${h.kind}, n=${h.n}): ${h.bucket} bucket${mean}.`);
  }
  if (minutesToRelease > GATE_WINDOW_HOURS * 60) {
    // The gate only covers the 24h before release. Do not show TRADE here.
    lines.push(`Gate: not active yet — the event window opens ${GATE_WINDOW_HOURS}h before release.`);
  } else if (input.gate) {
    const g = input.gate;
    lines.push(
      `Gate: ${g.decision}` +
        (g.decision === "STAND_ASIDE"
          ? ` until ${hhmmUtc(untilMs)} UTC, then REDUCE_SIZE until +1h.`
          : g.untilUtc
            ? ` until ${hhmmUtc(Date.parse(g.untilUtc))} UTC.`
            : ".")
    );
  } else {
    lines.push(`Gate: STAND_ASIDE until ${hhmmUtc(untilMs)} UTC, then check the digest state.`);
  }
  if (invalidation) {
    lines.push(`Invalidation: ${invalidation}`);
  }
  if (!implication) {
    lines.push(`No implications-map entry for ${eventCode} yet — low confidence.`);
  }

  const text = lines.join("\n");
  const guard = checkNumbers(text, fullInput);
  return { text, guard, input: fullInput };
}
