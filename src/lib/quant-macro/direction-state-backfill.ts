// ─── Direction-state backfill (reusable, incremental) ───────────────────────
//
// Replays stored QmEvent prints (consensus and proxy, each under its own
// surpriseKind) through the direction-state rule in release order, so the
// per-currency state history exists from the first logged print instead of
// starting today.
//
//   - Surprise z per event uses only priors of the SAME eventCode AND SAME
//     surpriseKind (at least 5 priors, same rule as the live path). Kinds
//     are never pooled into one std.
//   - Incremental: only events after each currency's latest stored state are
//     APPLIED; earlier events just seed the prior-surprise lists. Re-runs
//     therefore stay cheap and never duplicate state rows (applyEventTo-
//     DirectionState also refuses to overwrite a newer state).
//   - Day-shifters and noise never write rows (decideStateChange), so most
//     replayed events are cheap no-ops.

import { db } from "@/lib/db";
import {
  applyEventToDirectionState,
  classifyEvent,
  getAllDirectionStates,
  parseEventNumber,
} from "./direction-state";

function stdev(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = xs.reduce((s, x) => s + x, 0) / xs.length;
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
}

export interface KindSeparatedInput {
  /** Stable event code, e.g. USD_CPI. */
  code: string;
  kind: "consensus" | "proxy";
  /** actual − forecast, or null when either side is missing (skipped entirely). */
  surprise: number | null;
}

/**
 * Pure surprise-z computation with STRICT kind separation: priors are pooled
 * per (eventCode, surpriseKind) — never across kinds. This is the rule the
 * production backfill loop uses; covered by a dedicated check where pooling
 * the kinds would produce a materially different z.
 * Returns z aligned with the input (null when <5 priors, sd=0, or no surprise).
 */
export function computeKindSeparatedSurprises(
  inputs: KindSeparatedInput[]
): Array<number | null> {
  const priors = new Map<string, number[]>();
  const out: Array<number | null> = [];
  for (const input of inputs) {
    if (input.surprise == null) {
      out.push(null);
      continue;
    }
    const key = `${input.code}|${input.kind}`;
    const past = priors.get(key) ?? [];
    let z: number | null = null;
    if (past.length >= 5) {
      const sd = stdev(past);
      if (sd > 0) {
        const v = input.surprise / sd;
        z = Number.isFinite(v) ? v : null;
      }
    }
    out.push(z);
    past.push(input.surprise);
    priors.set(key, past);
  }
  return out;
}

export interface DirectionStateBackfillResult {
  /** Events with a numeric surprise that were sent to the state rule. */
  applied: number;
  /** State rows written. */
  changed: number;
  /** Events skipped (no priors, no numbers, or already covered by a state). */
  skipped: number;
  /** Events scanned in total. */
  scanned: number;
  byCurrency: Record<string, { applied: number; changed: number; skipped: number }>;
}

/**
 * Replay stored prints into QmDirectionState. Safe to run daily: currencies
 * with a current state only apply events released after that state changed.
 */
export async function backfillDirectionStates(
  opts: { currencies?: string[]; now?: Date } = {}
): Promise<DirectionStateBackfillResult> {
  const now = opts.now ?? new Date();
  const result: DirectionStateBackfillResult = {
    applied: 0, changed: 0, skipped: 0, scanned: 0, byCurrency: {},
  };

  let events: Array<{
    currency: string;
    event: string;
    eventCode: string;
    releaseTsUtc: Date;
    forecastLast: string | null;
    actual: string | null;
    surpriseKind: string;
  }> = [];
  try {
    events = await db.qmEvent.findMany({
      where: {
        actual: { not: null },
        forecastLast: { not: null },
        surpriseKind: { in: ["consensus", "proxy"] },
        // Unverified-date proxy rows (OECD load dates) never move a state.
        NOT: { source: "fred-proxy-unverified" },
        releaseTsUtc: { lte: now },
        ...(opts.currencies && opts.currencies.length > 0
          ? { currency: { in: opts.currencies.map((c) => c.toUpperCase()) } }
          : {}),
      },
      orderBy: { releaseTsUtc: "asc" },
      take: 20000,
      select: {
        currency: true, event: true, eventCode: true, releaseTsUtc: true,
        forecastLast: true, actual: true, surpriseKind: true,
      },
    });
  } catch (e: unknown) {
    console.warn(
      `  [STATE-BACKFILL] cannot read events: ${e instanceof Error ? e.message : String(e)}`
    );
    return result;
  }
  result.scanned = events.length;
  if (events.length === 0) return result;

  // Per-currency cutoff: apply only releases after the latest stored state
  // (minus a day of slack; the newer-state guard makes overlaps harmless).
  const states = await getAllDirectionStates();
  const cutoffByCcy = new Map<string, number>();
  for (const [ccy, st] of Object.entries(states)) {
    const t = Date.parse(st.changedAt);
    if (Number.isFinite(t)) cutoffByCcy.set(ccy, t - 86400000);
  }

  const bump = (ccy: string, field: "applied" | "changed" | "skipped") => {
    const row = (result.byCurrency[ccy] ??= { applied: 0, changed: 0, skipped: 0 });
    row[field]++;
    result[field]++;
  };

  // Kind-separated surprise z for every event, computed up front by the pure
  // helper (priors pooled per eventCode+kind only — never across kinds).
  // Quarantined series (unverified non-US proxy dates) contribute nothing.
  const surpriseInputs: KindSeparatedInput[] = events.map((ev) => {
    const ccy0 = ev.currency.toUpperCase();
    const kind0 = ev.surpriseKind === "proxy" ? "proxy" : "consensus";
    const actual0 = parseEventNumber(ev.actual);
    const forecast0 = parseEventNumber(ev.forecastLast);
    const quarantined = kind0 === "proxy" && ["EUR", "GBP", "JPY"].includes(ccy0);
    return {
      code: ev.eventCode || `${ccy0}_${ev.event.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`,
      kind: kind0,
      surprise:
        quarantined || actual0 == null || forecast0 == null ? null : actual0 - forecast0,
    };
  });
  const surpriseZs = computeKindSeparatedSurprises(surpriseInputs);

  for (let i = 0; i < events.length; i++) {
    const ev = events[i]!;
    const ccy = ev.currency.toUpperCase();
    const kind = ev.surpriseKind === "proxy" ? "proxy" : "consensus";
    // Quarantined series (unverified non-US proxy dates) never move a state,
    // even for rows written before the source retag.
    if (kind === "proxy" && ["EUR", "GBP", "JPY"].includes(ccy)) continue;
    const actual = parseEventNumber(ev.actual);
    const forecast = parseEventNumber(ev.forecastLast);
    if (actual == null || forecast == null) continue;

    const cutoff = cutoffByCcy.get(ccy);
    const shouldApply = cutoff == null || ev.releaseTsUtc.getTime() > cutoff;
    const cls = classifyEvent(ev.event);
    if (!shouldApply || cls.tier === "noise") {
      if (shouldApply) bump(ccy, "skipped");
      continue;
    }
    const surpriseZ = surpriseZs[i] ?? null;
    if (surpriseZ == null) {
      bump(ccy, "skipped");
      continue;
    }
    bump(ccy, "applied");
    const decision = await applyEventToDirectionState({
      currency: ccy,
      eventName: ev.event,
      surpriseZ,
      releaseTsUtc: ev.releaseTsUtc,
      surpriseKind: kind,
    });
    if (decision.changed) bump(ccy, "changed");
  }

  return result;
}
