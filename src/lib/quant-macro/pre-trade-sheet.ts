// ─── Pre-trade sheet: map the release before it prints ───────────────────────
//
// From @ridajarid2's field guide and @Capital_Hungry's NFP pack: write the
// branches down BEFORE the number. Forecast, what futures already price, the
// one number that would change the policy path, where the dollar sits, and
// the level where acceptance/rejection will show. Afterwards you only check
// which branch played out — no guessing in the first five minutes.
//
// Institutional forecast *ranges* (the number that actually moves markets)
// are paid data (e.g. MRKT playbooks) and are NOT in the free ForexFactory
// feed this app uses — so the sheet carries a manual pricing/range field for
// the user to fill from their own source rather than inventing a range here.

export type ReleaseClass = "inflation" | "jobs" | "growth" | "central-bank" | "generic";

export interface ReleaseBranch {
  scenario: "Hotter than forecast" | "On forecast" | "Cooler than forecast";
  /** What it implies for the expected policy path of the event currency. */
  pathImplication: string;
  /** What to check next (dollar/yields/auction) — branches need the auction to confirm. */
  marketImplication: string;
}

export interface PreTradeEventLike {
  date?: string;
  time?: string;
  currency?: string;
  event?: string;
  importance?: string;
  forecast?: string | number;
  previous?: string | number;
  actual?: string | number;
}

export interface PreTradeSheetFields {
  /** What rate futures already price / institutional range (user-filled). */
  pricing: string;
  /** Core vs forecast reading for inflation/jobs (CPI manual: core counts, not the headline). */
  coreReading: string;
  /** The one number that would change the central bank's next move. */
  pathChanger: string;
  /** Where the dollar sits into the print: rising | falling | flat. */
  dollarLean: string;
  /** The level where acceptance or rejection will show. */
  level: string;
  /** Weakest link in the chain from data to price (Lodestar rule 15). */
  weakestLink: string;
}

/** Five checks before any macro trade (Lodestar rule 19). */
export const PRETRADE_FIVE_CHECKS = [
  "Event",
  "Surprise",
  "Pricing",
  "Divergence",
  "Risk",
] as const;

export function classifyRelease(eventTitle: string): ReleaseClass {
  const t = (eventTitle || "").toLowerCase();
  if (/(cpi|pce|inflation|ppi|price index)/.test(t)) return "inflation";
  if (/(payroll|nfp|nonfarm|unemployment|jobless|claims|employment|jobs)/.test(t)) return "jobs";
  if (/(gdp|retail|pmi|industrial production|durable)/.test(t)) return "growth";
  if (/(fomc|ecb|boe|boj|central bank|rate decision|monetary|minutes|fed )/i.test(t)) return "central-bank";
  return "generic";
}

/** For claims/unemployment, a "hotter" print is labour-market weakness, not strength. */
export function hotterIsWeaker(cls: ReleaseClass, eventTitle: string): boolean {
  if (cls === "jobs" && /(claim|unemployment)/i.test(eventTitle)) return true;
  return false;
}

export function buildReleaseBranches(ev: PreTradeEventLike): ReleaseBranch[] {
  const ccy = (ev.currency || "USD").toUpperCase();
  const cls = classifyRelease(ev.event || "");
  const inverse = hotterIsWeaker(cls, ev.event || "");
  const fc = ev.forecast ? ` (forecast ${ev.forecast})` : "";

  const hawkish = inverse
    ? "Dovish repricing likely: weaker labour data pulls the expected policy path down"
    : "Hawkish repricing likely: the expected policy path shifts up";
  const dovish = inverse
    ? "Hawkish repricing likely: stronger labour data keeps the expected path up"
    : "Dovish repricing likely: the expected policy path shifts down";
  const strengthWord = inverse ? "weaker" : "stronger";

  const byClass: Record<ReleaseClass, { hotPath: string; coolPath: string }> = {
    inflation: {
      hotPath: `Hotter inflation${fc} leaves less room to ease — ${ccy} yields/dollar usually firm into the print`,
      coolPath: `Cooler inflation${fc} reopens the easing path — ${ccy} yields/dollar usually soften`,
    },
    jobs: {
      hotPath: inverse
        ? `Higher claims/unemployment${fc} — ${ccy} yields usually fall as cuts get priced back in`
        : `Stronger jobs${fc} supports a higher-for-longer path — ${ccy} yields/dollar usually firm`,
      coolPath: inverse
        ? `Lower claims/unemployment${fc} — labour stays tight, ${ccy} yields/dollar usually firm`
        : `Weaker jobs${fc} pulls the expected path down — ${ccy} yields/dollar usually soften`,
    },
    growth: {
      hotPath: `Stronger growth${fc} supports ${ccy} yields and risk appetite at the same time — check which wins`,
      coolPath: `Weaker growth${fc} pulls the expected path down — ${ccy} yields usually fall`,
    },
    "central-bank": {
      hotPath: `More hawkish than priced${fc} — ${ccy} yields/dollar up, rate-sensitive assets down`,
      coolPath: `More dovish than priced${fc} — ${ccy} yields/dollar down, rate-sensitive assets bounce`,
    },
    generic: {
      hotPath: `Above forecast${fc} — expect the ${ccy} policy path to be repriced in the flagged direction`,
      coolPath: `Below forecast${fc} — expect the ${ccy} policy path to be repriced the other way`,
    },
  };

  const texts = byClass[cls];
  return [
    {
      scenario: "Hotter than forecast",
      pathImplication: texts.hotPath,
      marketImplication: `${hawkish}. Confirm with yields + dollar leaning the same way; the auction still has to accept the new level.`,
    },
    {
      scenario: "On forecast",
      pathImplication: inverse
        ? "In line — no path change from the number itself; guidance and the next release carry the trade"
        : "In line — the path is confirmed, existing trend usually continues; trade the confirmation, not the print",
      marketImplication: "Check whether price holds beyond the pre-print level for a full session (acceptance) or snaps straight back (rejection).",
    },
    {
      scenario: "Cooler than forecast",
      pathImplication: texts.coolPath,
      marketImplication: `${dovish}. Confirm with yields + dollar leaning the same way; a one-sided spike with no follow-through is usually fadeable.`,
    },
  ];
}

export function preTradeSheetKey(ev: PreTradeEventLike): string {
  return `pre-trade-sheet:${ev.date ?? ""}|${ev.time ?? ""}|${ev.currency ?? ""}|${ev.event ?? ""}`;
}
