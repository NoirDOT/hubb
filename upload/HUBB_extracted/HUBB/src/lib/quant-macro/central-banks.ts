// ─── Central banks builder — port of `build_central_banks()` ──────────────
//
// Faithful port of macro_engine_v12.py lines 707-761. Builds a list of 8
// central bank stances with:
//   - policy_rate (current_rate, fallback KNOWN_RATES)
//   - bias derived from policy_path_3m:
//        path > +0.10 → HAWKISH
//        path < -0.10 → DOVISH
//        else          → tiebreak via LAST_MOVE
//   - analysis narrative string
//   - confidence = 85 if |path| > 0.20 else 65
//   - sources = 5

import {
  CURRENCY_META,
  KNOWN_MEETINGS,
  KNOWN_RATES,
  LAST_MOVE,
} from "./constants";
import type { CentralBank } from "./types";
import type { DetailsMap } from "./types";

function round(x: number, dp = 2): number {
  const f = 10 ** dp;
  return Math.round(x * f) / f;
}

export function buildCentralBanks(details: DetailsMap): CentralBank[] {
  const banks: CentralBank[] = [];

  for (const [ccy, meta] of Object.entries(CURRENCY_META)) {
    const d = details[ccy] || {};
    const rate = (d.current_rate ?? KNOWN_RATES[ccy] ?? 0) as number;
    const path = (d.policy_path_3m ?? (LAST_MOVE[ccy] ?? 0) * 0.25) as number;

    // Bias from rate path
    let bias: CentralBank["bias"];
    if (path > 0.1) bias = "HAWKISH";
    else if (path < -0.1) bias = "DOVISH";
    else {
      const move = LAST_MOVE[ccy] ?? 0;
      if (move > 0) bias = "HAWKISH";
      else if (move < 0) bias = "DOVISH";
      else bias = "NEUTRAL";
    }

    // Change string: "+25bp" / "-50bp" / "Hold"
    const chgBp = Math.round(path * 100);
    const chgStr = chgBp !== 0 ? `${chgBp > 0 ? "+" : ""}${chgBp}bp` : "Hold";

    // Narrative
    const biasWord = bias.toLowerCase();
    const cpi = d.cpi_yoy ?? 0;
    const gdp = d.gdp_yoy ?? 0;
    const unemp = d.unemp ?? 0;
    const analysis =
      `${meta.cb} maintaining ${biasWord} stance. ` +
      `Policy rate ${rate.toFixed(2)}% (${chgStr} over last 3m). ` +
      `CPI: ${cpi.toFixed(1)}% | GDP: ${gdp.toFixed(1)}% | ` +
      `Unemployment: ${unemp.toFixed(1)}%.`;

    banks.push({
      bank_name: meta.cb,
      name: meta.cb,
      currency: ccy,
      policy_rate: round(rate, 2),
      rate: round(rate, 2),
      rate_change: chgStr as unknown as number,
      change: chgStr as unknown as number,
      bias,
      analysis,
      next_meeting: KNOWN_MEETINGS[ccy] ?? "TBD",
      last_change: "TBD",
      confidence: Math.abs(path) > 0.2 ? 85 : 65,
      sources: 5,
    });
  }

  return banks;
}
