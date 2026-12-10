// ─── Pair analysis — port of compute_best_pairs + compute_pair_analysis ────
//
// Faithful port of macro_engine_v12.py lines 766-883.
//
// `computeBestPairs`: iterate MAJOR_PAIRS (20 pairs), compute
//   `score_diff = (base_score - quote_score) * 100`, sort desc, take top 8.
//   `pair` string = "Long BASE/QUOTE" or "Short BASE/QUOTE" based on sign.
//   `confidence`: "High" if abs(diff) >= 20 and COT agrees, "Medium" if
//                 abs(diff) >= 10, else "Low". Crowded base → forced "Low".
//   `note`: "Strong signal — await price confirmation" if abs(diff) >= 25,
//           or crowded-base contrarian-risk note.
//
// `computePairAnalysis`: for 8 display pairs, compute
//   `score = clamp(int(50 + diff*100), 0, 100)` (uncapped in Python,
//            we mirror the same behaviour).
//   label: ≥65 Bullish, 55-64 Slight Bull, 45-54 Neutral, 35-44 Slight Bear,
//          <35 Bearish.
//   bias: diff > 0.15 → Buy, diff < -0.15 → Sell, else Hold.
//   note: rate-gap + CB bias + COT crowding note.

import {
  BIAS_THRESHOLD,
  MAJOR_PAIRS,
  PAIR_CONF_HIGH_DIFF,
  PAIR_CONF_MEDIUM_DIFF,
  PAIR_STRONG_DIFF,
} from "./constants";
import type {
  BestPair,
  CentralBank,
  CotDetail,
  PairAnalysis,
} from "./types";
import { BIAS_LABELS } from "./types";

// 8 display pairs (Python lines 822-825)
const DISPLAY_PAIRS: [string, string][] = [
  ["EUR", "USD"],
  ["GBP", "USD"],
  ["USD", "JPY"],
  ["AUD", "USD"],
  ["USD", "CAD"],
  ["NZD", "USD"],
  ["USD", "CHF"],
  ["GBP", "JPY"],
];

function round1(x: number): number {
  return Math.round(x * 10) / 10;
}

/**
 * Rank all major pairs by score differential.
 * Returns top 8 pairs sorted by absolute score_diff desc.
 */
export function computeBestPairs(
  composite: Record<string, number>,
  cotDetails: Record<string, CotDetail>
): BestPair[] {
  const results: BestPair[] = [];

  for (const [base, quote] of MAJOR_PAIRS) {
    const bs = composite[base] ?? 0;
    const qs = composite[quote] ?? 0;
    const diff = round1((bs - qs) * 100);
    if (diff === 0) continue;

    // COT alignment
    const cotBase = cotDetails[base]?.cot_score ?? 0;
    const cotQuote = cotDetails[quote]?.cot_score ?? 0;
    const cotDiff = cotBase - cotQuote;
    const baseCrow = cotDetails[base]?.crowded ?? false;

    let conf: BestPair["confidence"];
    if (Math.abs(diff) >= PAIR_CONF_HIGH_DIFF && cotDiff * diff > 0) conf = "High";
    else if (Math.abs(diff) >= PAIR_CONF_MEDIUM_DIFF) conf = "Medium";
    else conf = "Low";

    if (baseCrow) conf = "Low"; // crowded positioning reduces confidence

    const direction = diff > 0 ? "Long" : "Short";
    const pair = `${base}/${quote}`;

    let note = "Monitor for confirmation";
    if (Math.abs(diff) >= PAIR_STRONG_DIFF) {
      note = "Strong signal — await price confirmation";
    } else if (baseCrow) {
      note = `Watch ${base} COT crowding — contrarian risk`;
    }

    results.push({
      pair: `${direction} ${pair}`,
      score_diff: Math.abs(round1(diff)),
      base_score: round1(bs * 100),
      quote_score: round1(qs * 100),
      confidence: conf,
      note,
    });
  }

  results.sort((a, b) => (b.score_diff ?? 0) - (a.score_diff ?? 0));
  return results.slice(0, 8);
}

/**
 * Compute per-pair analysis (score, label, bias, narrative note).
 * Returns a dict keyed by "BASE/QUOTE" string.
 */
export function computePairAnalysis(
  composite: Record<string, number>,
  centralBanks: CentralBank[],
  cotDetails: Record<string, CotDetail>
): Record<string, PairAnalysis> {
  const cbMap: Record<string, CentralBank> = {};
  for (const cb of centralBanks) cbMap[cb.currency ?? ""] = cb;

  const pa: Record<string, PairAnalysis> = {};

  for (const [base, quote] of DISPLAY_PAIRS) {
    const bs = composite[base] ?? 0;
    const qs = composite[quote] ?? 0;
    const diff = bs - qs;

    // Score 0-100 (uncapped in Python; we mirror the same clamp(0,100))
    let score = Math.trunc(50 + diff * 100);
    score = Math.max(0, Math.min(100, score));

    let label: string;
    if (score >= 65) label = "Bullish";
    else if (score >= 55) label = "Slight Bull";
    else if (score >= 45) label = "Neutral";
    else if (score >= 35) label = "Slight Bear";
    else label = "Bearish";

    let bias: PairAnalysis["bias"];
    if (diff > BIAS_THRESHOLD) bias = "Buy";
    else if (diff < -BIAS_THRESHOLD) bias = "Sell";
    else bias = "Hold";

    const bc = cbMap[base];
    const qc = cbMap[quote];
    const baseBiasStr = BIAS_LABELS[bc?.bias ?? "NEUTRAL"] ?? "neutral";
    const quoteBiasStr = BIAS_LABELS[qc?.bias ?? "NEUTRAL"] ?? "neutral";
    const baseRate = bc?.policy_rate ?? null;
    const quoteRate = qc?.policy_rate ?? null;
    const rateGap = (baseRate != null && quoteRate != null) ? Math.round((baseRate - quoteRate) * 100) / 100 : null;

    const cotBase = cotDetails[base] ?? ({} as CotDetail);
    const cotQuote = cotDetails[quote] ?? ({} as CotDetail);

    let cotNote = "";
    if (cotBase.crowded) {
      cotNote = ` COT shows crowded ${base} longs — reversal risk.`;
    } else if (cotQuote.crowded) {
      cotNote = ` COT shows crowded ${quote} shorts — potential squeeze.`;
    }

    const sign = rateGap != null && rateGap >= 0 ? "+" : "";
    const baseRateStr = baseRate != null ? `${baseRate.toFixed(2)}%` : "N/A";
    const quoteRateStr = quoteRate != null ? `${quoteRate.toFixed(2)}%` : "N/A";
    const gapStr = rateGap != null ? `${sign}${rateGap.toFixed(2)}%` : "N/A";
    const note =
      `${base} ${baseBiasStr} (${baseRateStr}) vs ` +
      `${quote} ${quoteBiasStr} (${quoteRateStr}). ` +
      `Rate gap ${gapStr}.${cotNote}`;

    pa[`${base}/${quote}`] = {
      score,
      label,
      bias,
      note,
    };
  }

  return pa;
}
