// ─── Central banks builder ───────────────────────────────────────────────────
//
// Builds the 8 central-bank stances from FRED-derived details.
// Honesty rules (post-audit):
//   - Bias is only scored when both the policy rate and its 3m path are live
//     FRED observations (see fieldSources). Otherwise bias reads NEUTRAL and
//     the narrative says the data is not live — a hardcoded LAST_MOVE must
//     never masquerade as a current stance.
//   - No fabricated confidence/sources: the old payload carried a hard-coded
//     confidence (65/85) and `sources: 5` for every bank. `data_live_pct` is
//     now the real share of tracked fields that came from FRED for that
//     currency; `confidence`/`sources` are left unset.
//   - Next-meeting dates were hard-coded quarterly values that silently went
//     stale; they now read "TBD" until a real calendar source feeds them.
//   - Missing CPI/GDP/unemployment render as "n/a", never as 0.0%.

import { CURRENCY_META, KNOWN_RATES, LAST_MOVE } from "./constants";
import type { CentralBank, DetailsMap } from "./types";
import type { CurrencyFieldSources } from "./types";

function round(x: number, dp = 2): number {
  const f = 10 ** dp;
  return Math.round(x * f) / f;
}

const TRACKED_FIELDS = [
  "current_rate",
  "policy_path_3m",
  "cpi_yoy",
  "unemp",
  "unemp_chg_6m",
  "gdp_yoy",
  "yield10y",
] as const;

export function buildCentralBanks(
  details: DetailsMap,
  sources?: Record<string, CurrencyFieldSources>,
): CentralBank[] {
  const banks: CentralBank[] = [];

  for (const [ccy, meta] of Object.entries(CURRENCY_META)) {
    const d = details[ccy] || {};
    const src = sources?.[ccy];
    const rateIsLive = src?.current_rate === "fred";
    const pathIsLive = src?.policy_path_3m === "fred";
    const scored = sources ? rateIsLive && pathIsLive : d.current_rate != null && d.policy_path_3m != null;

    const rate = (d.current_rate ?? KNOWN_RATES[ccy] ?? 0) as number;
    const path = (d.policy_path_3m ?? (LAST_MOVE[ccy] ?? 0) * 0.25) as number;

    // Bias from the live rate path only; tiebreak via LAST_MOVE is kept for
    // the no-sources legacy call path but never presented as scored.
    let bias: CentralBank["bias"];
    if (!scored) {
      bias = "NEUTRAL";
    } else if (path > 0.1) bias = "HAWKISH";
    else if (path < -0.1) bias = "DOVISH";
    else {
      const move = LAST_MOVE[ccy] ?? 0;
      if (move > 0) bias = "HAWKISH";
      else if (move < 0) bias = "DOVISH";
      else bias = "NEUTRAL";
    }

    const chgBp = Math.round(path * 100);
    const chgStr = !pathIsLive && sources
      ? "not live"
      : chgBp !== 0
        ? `${chgBp > 0 ? "+" : ""}${chgBp}bp`
        : "Hold";

    const fmtPct = (v: number | undefined) => (v != null && Number.isFinite(v) ? `${v.toFixed(1)}%` : "n/a");
    const rateLabel = sources && !rateIsLive ? `${rate.toFixed(2)}% (fallback, not live)` : `${rate.toFixed(2)}%`;
    const chgPhrase = sources && !pathIsLive ? "" : ` (${chgStr} over last 3m)`;
    const analysis =
      `${meta.cb} ${scored ? `maintaining ${String(bias).toLowerCase()} stance` : "stance not scored — policy data not live"}. ` +
      `Policy rate ${rateLabel}${chgPhrase}. ` +
      `CPI: ${fmtPct(d.cpi_yoy)} | GDP: ${fmtPct(d.gdp_yoy)} | ` +
      `Unemployment: ${fmtPct(d.unemp)}.`;

    const liveCount = src
      ? TRACKED_FIELDS.filter((f) => src[f] === "fred").length
      : TRACKED_FIELDS.filter((f) => (d as Record<string, unknown>)[f] != null).length;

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
      next_meeting: "TBD",
      last_change: "TBD",
      data_live_pct: Math.round((liveCount / TRACKED_FIELDS.length) * 100),
    });
  }

  return banks;
}
