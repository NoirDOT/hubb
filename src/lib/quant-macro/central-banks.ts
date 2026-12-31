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

export interface RateMeta {
  date?: string | null;
  source?: string | null;
  note?: string | null;
}

export function buildCentralBanks(
  details: DetailsMap,
  sources?: Record<string, CurrencyFieldSources>,
  rateMeta?: Record<string, RateMeta>,
): CentralBank[] {
  const banks: CentralBank[] = [];

  for (const [ccy, meta] of Object.entries(CURRENCY_META)) {
    const d = details[ccy] || {};
    const src = sources?.[ccy];
    const rmeta = rateMeta?.[ccy];
    const rateIsLive =
      src?.current_rate === "fred" || src?.current_rate === "official";
    const pathIsLive =
      src?.policy_path_3m === "fred" || src?.policy_path_3m === "official";
    const scored = sources ? rateIsLive && pathIsLive : d.current_rate != null && d.policy_path_3m != null;

    const rate = (d.current_rate ?? KNOWN_RATES[ccy] ?? 0) as number;
    const path = (d.policy_path_3m ?? (LAST_MOVE[ccy] ?? 0) * 0.25) as number;

    // Bias comes from the live 3m rate path only. A flat path is NEUTRAL when
    // live sources are present — the old LAST_MOVE tiebreak was stale
    // hardcoded data and is kept only for the no-sources legacy call path.
    let bias: CentralBank["bias"];
    if (!scored) {
      bias = "NEUTRAL";
    } else if (path > 0.1) bias = "HAWKISH";
    else if (path < -0.1) bias = "DOVISH";
    else if (sources) bias = "NEUTRAL";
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
    const stance = scored
      ? `maintaining ${String(bias).toLowerCase()} stance`
      : rateIsLive && !pathIsLive
        ? "stance not scored — 3M rate path not live"
        : "stance not scored — policy data not live";
    const datePart = rmeta?.date ? ` as of ${rmeta.date}` : "";
    const analysis =
      `${meta.cb} ${stance}. ` +
      `Policy rate ${rateLabel}${datePart}${chgPhrase}. ` +
      `CPI: ${fmtPct(d.cpi_yoy)} | GDP: ${fmtPct(d.gdp_yoy)} | ` +
      `Unemployment: ${fmtPct(d.unemp)}.`;

    const liveCount = src
      ? TRACKED_FIELDS.filter((f) => src[f] === "fred" || src[f] === "official").length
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
      rate_date: rmeta?.date ?? null,
      rate_source: rmeta?.source ?? null,
      rate_note: rmeta?.note ?? null,
      data_live_pct: Math.round((liveCount / TRACKED_FIELDS.length) * 100),
    });
  }

  return banks;
}
