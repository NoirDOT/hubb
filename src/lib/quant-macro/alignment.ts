// ─── Alignment check: does the evidence actually agree? ──────────────────────
//
// Lodestar-style confirmation ritual, made mechanical. For each pair the
// relative-value lean proposes a direction (base favoured / quote favoured).
// Three independent ticks must agree with it:
//   data   — relative surprise momentum spread sign
//   yields — 20-trading-day change in the 2Y differential sign
//   price  — pair direction-state lean (both legs' stances)
// Verdict: 3/3 clear, 2/3 reduced, ≤1 stand aside. Missing evidence counts
// as not-ok (never as agreement). The weakest link is named: the first
// disagreeing tick, or the thinnest margin when all agree. Descriptive —
// the gate still decides entries; this panel scores the view's coherence.

import { fetchFredSeries } from "./fred";
import { CURRENCIES, FRED_SERIES } from "./constants";
import { getAllDirectionStates, type DirectionState } from "./direction-state";
import { getRelativeValueReport } from "./relative-value";
import { FX_PAIRS } from "./fx-universe";

export type AlignmentTickName = "data" | "yields" | "price";

export interface AlignmentInput {
  pair: string;
  base: string;
  quote: string;
  /** Proposed direction from relative value: "base" | "quote" | "mixed". */
  lean: "base" | "quote" | "mixed";
  surpriseSpread: number | null;
  gapChg20dBp: number | null;
  /** Pair lean from direction states: "base" | "quote" | "none" | null (no state). */
  pairLean: "base" | "quote" | "none" | null;
}

export interface AlignmentRow {
  pair: string;
  base: string;
  quote: string;
  direction: "long base" | "long quote" | "none";
  ticks: Array<{ name: AlignmentTickName; ok: boolean | null; detail: string }>;
  score: number;
  verdict: "clear" | "reduced" | "stand aside";
  weakestLink: string;
}

/** Pure builder for one pair. */
export function buildAlignment(inp: AlignmentInput): AlignmentRow {
  const dir = inp.lean === "base" ? "long base" : inp.lean === "quote" ? "long quote" : "none";
  const want: 1 | -1 | 0 = inp.lean === "base" ? 1 : inp.lean === "quote" ? -1 : 0;

  const dataOk =
    inp.surpriseSpread == null || want === 0 ? null : Math.sign(inp.surpriseSpread) === want;
  const yieldOk =
    inp.gapChg20dBp == null || want === 0 ? null : Math.sign(inp.gapChg20dBp) === want;
  const priceOk =
    inp.pairLean == null || want === 0
      ? null
      : inp.pairLean === "none"
        ? false
        : (inp.pairLean === "base" ? 1 : -1) === want;

  const ticks: AlignmentRow["ticks"] = [
    {
      name: "data",
      ok: dataOk,
      detail:
        inp.surpriseSpread == null
          ? "no surprise spread"
          : `spread ${inp.surpriseSpread > 0 ? "+" : ""}${inp.surpriseSpread.toFixed(2)}`,
    },
    {
      name: "yields",
      ok: yieldOk,
      detail:
        inp.gapChg20dBp == null
          ? "no 2Y history"
          : `Δgap 20d ${inp.gapChg20dBp > 0 ? "+" : ""}${inp.gapChg20dBp}bp`,
    },
    {
      name: "price",
      ok: priceOk,
      detail:
        inp.pairLean == null
          ? "no direction states"
          : inp.pairLean === "none"
            ? "legs offset — no pair lean"
            : `${inp.pairLean} leg stronger`,
    },
  ];

  const score = ticks.filter((t) => t.ok === true).length;
  const verdict: AlignmentRow["verdict"] =
    want === 0 || score <= 1 ? "stand aside" : score === 3 ? "clear" : "reduced";
  const firstBad = ticks.find((t) => t.ok !== true);
  const weakestLink =
    want === 0
      ? "no proposed direction (relative value mixed)"
      : firstBad
        ? `${firstBad.name}: ${firstBad.detail}`
        : "none disagreeing — thinnest margin is the yield-gap move";

  return { pair: inp.pair, base: inp.base, quote: inp.quote, direction: dir, ticks, score, verdict, weakestLink };
}

const STANCE_RANK: Record<string, number> = { hawkish: 1, neutral: 0, dovish: -1 };

function pairLeanFromStates(
  states: Record<string, DirectionState>,
  base: string,
  quote: string,
): "base" | "quote" | "none" | null {
  const b = states[base];
  const q = states[quote];
  if (!b || !q) return null;
  const diff = (STANCE_RANK[b.stance] ?? 0) - (STANCE_RANK[q.stance] ?? 0);
  return diff > 0 ? "base" : diff < 0 ? "quote" : "none";
}

export async function getAlignmentReport(): Promise<{ rows: AlignmentRow[]; asof: string }> {
  const rel = await getRelativeValueReport().catch(() => null);
  if (!rel) return { rows: [], asof: new Date().toISOString().slice(0, 10) };

  const states = await getAllDirectionStates().catch(() => ({} as Record<string, DirectionState>));

  // 2Y yield change per currency (~20 trading days back) from FRED series.
  const gapChgByCcy = new Map<string, number | null>();
  await Promise.all(
    CURRENCIES.map(async (ccy) => {
      const id = FRED_SERIES[ccy]?.yield2y;
      if (!id) {
        gapChgByCcy.set(ccy, null);
        return;
      }
      const series = (await fetchFredSeries(id).catch(() => [])) as Array<{ date: string; value: number }>;
      const usable = series.filter((p) => Number.isFinite(p.value));
      if (usable.length < 21) {
        gapChgByCcy.set(ccy, null);
        return;
      }
      const now = usable[usable.length - 1].value;
      const past = usable[usable.length - 1 - 20].value;
      gapChgByCcy.set(ccy, Math.round((now - past) * 100));
    }),
  );

  const relByPair = new Map(rel.rows.map((r) => [r.pair, r]));
  const rows = FX_PAIRS.map((p) => {
    const r = relByPair.get(p.pair);
    const bChg = gapChgByCcy.get(p.base) ?? null;
    const qChg = gapChgByCcy.get(p.quote) ?? null;
    return buildAlignment({
      pair: p.pair,
      base: p.base,
      quote: p.quote,
      lean: (r?.lean ?? "mixed") as AlignmentInput["lean"],
      surpriseSpread: r?.surpriseSpread ?? null,
      gapChg20dBp: bChg != null && qChg != null ? bChg - qChg : null,
      pairLean: pairLeanFromStates(states, p.base, p.quote),
    });
  });
  return { rows, asof: rel.asof };
}
