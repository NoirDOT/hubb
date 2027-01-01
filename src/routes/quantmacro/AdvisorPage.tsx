"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { classifyReactionPath, horizonSampleTrust } from "@/lib/quant-macro/reaction-scores";

const HOLDOUT_LABEL = "2022-12";

interface GateWindow {
  currency: string;
  event: string;
  start_utc: string;
  end_utc: string;
  tier: string;
  tier_source?: "measured" | "keyword";
  digest_state: string;
  drift_1d_pct?: number | null;
  drift_5d_pct?: number | null;
  drift_n?: number | null;
}

interface PairDriftScore {
  pair: string;
  tier: string;
  drift_1d_pct: number | null;
  drift_5d_pct: number | null;
  n: number;
  confidence: string;
  events: string[];
}

interface GateRegimeV2 {
  policy_stance: string;
  inflation_trend: string;
  labour_trend: string;
  p_bear: number | null;
  asof: string;
}

interface GateJson {
  date: string;
  generated_at_utc: string;
  regime: string;
  regime_v2?: GateRegimeV2 | null;
  decisions: Record<string, string>;
  event_risk_windows_utc: GateWindow[];
  stand_aside?: string[];
  digest_state: string;
  prop_blackout_active: boolean;
  prop_blackout_minutes: number;
  surprise_kind?: "consensus" | "proxy" | "none";
  market_closed?: boolean;
  direction_states: Record<string, { stance: string; evidence: string }>;
  pair_direction?: Record<string, {
    pair: string; base: string; quote: string;
    baseStance: string; quoteStance: string;
    lean: string; label: string; split: boolean; aligned: boolean;
  }>;
  pair_drift_scores?: Record<string, PairDriftScore>;
}

interface AdvisorAlert {
  id: string;
  kind: string;
  title: string;
  message: string;
  createdAt: string;
}

interface AdvisorPayload {
  gate: GateJson;
  alerts: AdvisorAlert[];
}

interface StoredReactionRow {
  pair: string;
  family: string;
  tier: string;
  n: number;
  drift1dPct: number | null;
  drift5dPct: number | null;
  signConsistency: number | null;
  whipsawRangePct: number | null;
  confidence: string;
  measuredAt: string;
  drift1hPct?: number | null;
  n1h?: number | null;
  drift21dPct?: number | null;
  n21d?: number | null;
  signConsistency21d?: number | null;
}

interface StoredReactionGroup {
  eventCode: string;
  surpriseKind: string;
  rows: StoredReactionRow[];
}

interface AllReactionsPayload {
  groups: StoredReactionGroup[];
  total: number;
  error?: string;
}

interface DriverAttributionRow {
  pair: string;
  windowDays: number;
  n: number;
  drivers: Array<{
    key: string;
    label: string;
    correlation: number | null;
    r2: number | null;
    n: number;
  }>;
  dominant: {
    key: string;
    label: string;
    correlation: number | null;
    r2: number | null;
    n: number;
  } | null;
  read: string;
}

interface RelativeValueRow {
  pair: string;
  base: string;
  quote: string;
  nominal2yDiff: number | null;
  realDiff: number | null;
  surpriseSpread: number | null;
  carryToVol?: number | null;
  realizedVolPct?: number | null;
  lean: string;
  notes: string[];
}

interface GeniusHoldout {
  trainEnd: string;
  testStart: string | null;
  testEnd: string | null;
  trainN: number;
  testN: number;
  oosR2vsZero: number | null;
  maeModelBp: number | null;
  maeZeroBp: number | null;
  signHitPct: number | null;
  signN: number;
  lambda?: number;
  shrink?: number;
  cvR2Train?: number | null;
  maePersistenceBp?: number | null;
  r2VsPersistence?: number | null;
  coefFlips?: string[];
}

interface UsdFactorRow {
  pair: string;
  base: string;
  quote: string;
  beta: number | null;
  r2: number | null;
  usdSharePct: number | null;
  pairVolPct: number | null;
  ownVolPct: number | null;
  crossWithoutUsd: boolean;
  n: number;
}

interface UsdFactorPayload {
  asof: string;
  windowDays: number;
  usdMove1dPct: number | null;
  rows: UsdFactorRow[];
  stacked: {
    pairs: string[];
    beta: number | null;
    r2: number | null;
    usdSharePct: number | null;
    n: number;
  } | null;
}

interface CurrencyStrengthRow {
  currency: string;
  change1dPct: number | null;
  change1wPct: number | null;
  coverage: number;
}

interface SurpriseIndexRow {
  currency: string;
  index: number | null;
  source: string;
  n: number;
  latestAt: string | null;
  signOnlyShare: number;
}

interface ExplainerPayload {
  asof: string;
  regimeLine: string;
  riskLine: string;
  models: Array<{ model: string; stage: string; regime: string; reading: string }>;
  modelNotes: Array<{ model: string; note: string }>;
  combining: string;
  currencyNotes: Array<{ currency: string; note: string }>;
  weekAhead: string[];
  caveats: string[];
}

interface AnaloguesPayload {
  current: {
    atMs: number;
    regimeLabel: string | null;
    features: { vix: number | null; spxChg: number | null; hyOas: number | null; pRiskOff: number | null };
  } | null;
  analogues: Array<{
    atMs: number;
    regimeLabel: string | null;
    distance: number;
    features: { vix: number | null; spxChg: number | null; hyOas: number | null; pRiskOff: number | null };
    forward: Record<string, { d5: number | null; d10: number | null }>;
  }>;
  medians: Record<string, { d5: number | null; d10: number | null }>;
  note: string;
}

const decisionClass: Record<string, string> = {
  TRADE: "border-emerald-500/60 text-emerald-700 dark:text-emerald-400",
  REDUCE_SIZE: "border-amber-500/60 text-amber-600 dark:text-amber-400",
  STAND_ASIDE: "border-red-500/60 text-red-700 dark:text-red-400",
};

const stanceClass: Record<string, string> = {
  hawkish: "border-red-500/50 text-red-700 dark:text-red-400",
  dovish: "border-sky-500/50 text-sky-700 dark:text-sky-400",
  neutral: "border-border text-muted-foreground",
};

function fmtPct(x: number | null | undefined): string {
  if (x == null) return "—";
  return `${x > 0 ? "+" : ""}${x.toFixed(2)}%`;
}

function fmtUtc(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 16)} UTC`;
}

function fmtLagos(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "—";
  const d = new Date(ms + 3600000); // Lagos is UTC+1 all year
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

function fmtCountdown(iso: string, nowMs: number): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const diff = ms - nowMs;
  const abs = Math.abs(diff);
  const h = Math.floor(abs / 3600000);
  const m = Math.floor((abs % 3600000) / 60000);
  const span = h >= 24 ? `${Math.floor(h / 24)}d ${h % 24}h` : h > 0 ? `${h}h ${m}m` : `${m}m`;
  return diff >= 0 ? `in ${span}` : `${span} ago`;
}

const PLACE_LABEL: Record<string, string> = {
  USD: "US", EUR: "Euro area", GBP: "UK", JPY: "Japan",
  AUD: "Australia", CHF: "Switzerland", CAD: "Canada", NZD: "New Zealand",
};

const EVENT_LABEL: Record<string, string> = {
  USD_CPI_Y_Y: "US inflation (year-on-year)",
  USD_CPI_M_M: "US inflation (month-on-month)",
  USD_CONSUMER_PRICE_INDEX: "US inflation",
  USD_CORE_PCE_PRICE_INDEX_M_M: "US core PCE inflation (month-on-month)",
  USD_CORE_PCE_PRICE_INDEX: "US core PCE inflation",
  USD_NON_FARM_EMPLOYMENT_CHANGE: "US jobs change (non-farm)",
  USD_UNEMPLOYMENT_RATE: "US unemployment rate",
  USD_UNEMPLOYMENT_CLAIMS: "US jobless claims",
  USD_INDUSTRIAL_PRODUCTION_M_M: "US industrial production (month-on-month)",
  EUR_CPI_Y_Y: "Euro area inflation (year-on-year)",
  EUR_HICP: "Euro area inflation",
  GBP_CPI_Y_Y: "UK inflation (year-on-year)",
  JPY_CPI_Y_Y: "Japan inflation (year-on-year)",
};

/** "USD_CORE_PCE_PRICE_INDEX_M_M" -> "US core PCE inflation (month-on-month)" */
function prettyEventCode(code: string): string {
  const known = EVENT_LABEL[code];
  if (known) return known;
  const parts = code.split("_").filter(Boolean);
  const place = PLACE_LABEL[parts[0] ?? ""];
  const rest = parts.slice(place ? 1 : 0).join(" ").toLowerCase()
    .replace(/\by y\b/g, "(year-on-year)").replace(/\bm m\b/g, "(month-on-month)")
    .replace(/\bcpi\b/g, "inflation");
  const title = rest.charAt(0).toUpperCase() + rest.slice(1);
  return place ? `${place} ${title}` : title || code;
}

function prettyTier(tier: string): string {
  if (tier === "direction_setter") return "Direction setter";
  if (tier === "day_shifter") return "Day mover";
  if (tier === "noise") return "Background noise";
  return tier.replace(/_/g, " ");
}

function prettyKind(kind: string): string {
  if (kind === "proxy") return "Proxy estimate";
  if (kind === "consensus") return "Real forecast";
  return kind;
}

function prettyEvidence(evidence: string): string {
  return evidence
    .replace(/\[proxy surprise\]/g, "(proxy estimate)")
    .replace(/\[consensus surprise\]/g, "(real forecast)")
    .replace(/σ/g, " std devs");
}

function prettyAlertKind(kind: string): string {
  if (kind.startsWith("gap")) return "Data gap";
  if (kind.startsWith("revision:")) {
    const series = kind.slice("revision:".length);
    return series === "PAYEMS" ? "Revision alert — payrolls" : `Revision alert — ${series}`;
  }
  if (kind.endsWith(":rejected")) return "Note blocked by number check";
  if (kind.startsWith("note:")) return "Event note";
  if (kind.startsWith("rhythm:monday")) return "Monday brief";
  if (kind.startsWith("rhythm:friday")) return "Friday scorecard";
  if (kind.startsWith("rhythm:")) return "Daily digest";
  if (kind.includes("trigger")) return "Market trigger";
  if (kind.includes("situation")) return "World situation";
  const words = kind.replace(/[:_]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : kind;
}

function bucketLabel(kind: GateJson["surprise_kind"]): { label: string; detail: string } {
  if (kind === "consensus")
    return { label: "Real forecasts", detail: "measured against forecasts logged before each release" };
  if (kind === "proxy")
    return { label: "Proxy estimates", detail: "measured against the average of recent prints — no real-forecast rows yet" };
  return { label: "None yet", detail: "event-name rules only, no measured rows yet" };
}

export function AdvisorPage() {
  const [data, setData] = useState<AdvisorPayload | null>(null);
  const [allReactions, setAllReactions] = useState<AllReactionsPayload | null>(null);
  const [analogues, setAnalogues] = useState<AnaloguesPayload | null>(null);
  const [explainer, setExplainer] = useState<ExplainerPayload | null>(null);
  const [surpriseIndex, setSurpriseIndex] = useState<SurpriseIndexRow[] | null>(null);
  const [nowcast, setNowcast] = useState<{ value: number; quarterStart: string } | null>(null);
  const [ukNowcast, setUkNowcast] = useState<{
    quarter: string;
    estimatePct: number;
    band90: [number, number] | null;
    vintageDate: string | null;
  } | null>(null);
  const [boeOis, setBoeOis] = useState<{
    asof: string;
    changeBp: { m3: number | null; m6: number | null; m12: number | null };
    source: string;
  } | null>(null);
  const [termPremium, setTermPremium] = useState<Array<{
    tenorYears: number;
    yieldPct: number | null;
    termPremiumPct: number | null;
    expectedPct: number | null;
    asof: string | null;
    yieldChg20dBp?: number | null;
    termPremiumChg20dBp?: number | null;
    expectedChg20dBp?: number | null;
    driver20d?: string | null;
  }> | null>(null);
  const [ratesRegime, setRatesRegime] = useState<{
    gap3m2yBp: number | null;
    yoyPct: number | null;
    pace3mAnnPct: number | null;
    regime: string;
    asof: string | null;
  } | null>(null);
  const [reflexivity, setReflexivity] = useState<Array<{
    relationship: string;
    r20: number | null;
    r60: number | null;
    read: string;
  }> | null>(null);
  const [curveRegimes, setCurveRegimes] = useState<{
    curves: Array<{ pair: string; slopeBp: number | null; slopeChg20dBp: number | null; longChg20dBp: number | null; regime: string }>;
    attribution10y: { nominalPct: number | null; realPct: number | null; breakevenPct: number | null; residualPct: number | null; asof: string | null };
    breakevens: { y5: number | null; y10: number | null; fwd5y5y: number | null };
    restraint: { fedFundsPct: number | null; cpiYoyPct: number | null; realRestraintPp: number | null; gdpNowPct: number | null };
  } | null>(null);
  const [genius, setGenius] = useState<{
    label: string;
    asofMonth: string | null;
    predictedNextMonthChgBp: number | null;
    contributions: Array<{ feature: string; value: number; contributionBp: number }>;
    oosR2vsZero: number | null;
    oosN: number;
    trainN: number;
    holdout?: GeniusHoldout | null;
  } | null>(null);
  const [alignment, setAlignment] = useState<Array<{
    pair: string;
    base: string;
    quote: string;
    direction: string;
    ticks: Array<{ name: string; ok: boolean | null; detail: string }>;
    score: number;
    verdict: string;
    weakestLink: string;
  }> | null>(null);
  const [implications, setImplications] = useState<Array<{
    currency: string;
    eventCode: string;
    n: number;
    hits: number;
    hitRatePct: number | null;
    ciLoPct: number | null;
    ciHiPct: number | null;
  }> | null>(null);
  const [reactionModel, setReactionModel] = useState<{
    buckets: Array<{ key: string; stance: string; sign: number; n: number; hits: number; hitRateShrunk: number; ciLo?: number | null; ciHi?: number | null }>;
    score: { n: number; modelHitPct: number | null; followHitPct: number | null; unconditionalHitPct: number | null };
    obsN: number;
    asof: string;
    longHistory?: {
      score: { n: number; modelHitPct: number | null; followHitPct: number | null; unconditionalHitPct: number | null };
      obsN: number;
    };
  } | null>(null);
  const [ecbCurve, setEcbCurve] = useState<{
    asof: string | null;
    spotPct: { m3: number | null; m6: number | null; y1: number | null; y2: number | null; y5: number | null; y10: number | null };
    impliedChgBp: { m6: number | null; y1: number | null; y2: number | null };
    source: string;
  } | null>(null);
  const [ukReal, setUkReal] = useState<{
    asof: string;
    realPct: { y2_5: number | null; y5: number | null; y10: number | null };
    gbUsReal10yDiffBp: number | null;
    source: string;
  } | null>(null);
  const [inflationSplit, setInflationSplit] = useState<{
    label: string;
    oil3mPct: number | null;
    unempChg6mPp: number | null;
    asof: string | null;
  } | null>(null);
  const [wbRows, setWbRows] = useState<Array<{
    currency: string;
    currentAccountPctGdp: { value: number; year: number } | null;
    reservesUsd: { value: number; year: number } | null;
    reservesMonthsOfImports: { value: number; year: number } | null;
    gdpGrowthPct: { value: number; year: number } | null;
  }> | null>(null);
  const [driver20, setDriver20] = useState<DriverAttributionRow[] | null>(null);
  const [relativeValue, setRelativeValue] = useState<RelativeValueRow[] | null>(null);
  const [relConditions, setRelConditions] = useState<{ vix: number | null; hyOas: number | null } | null>(null);
  const [usdFactor, setUsdFactor] = useState<UsdFactorPayload | null>(null);
  // ── Tweet-derived macro models (07) ─────────────────────────────────────
  const [spreadPcts, setSpreadPcts] = useState<{
    us: { y2: { pct: number; z: number; n: number } | null; y10: { pct: number; z: number; n: number } | null };
    pairs: Array<{ pair: string; diff: number | null; pct: number | null; z: number | null; n: number | null }>;
  } | null>(null);
  const [meetAsym, setMeetAsym] = useState<Array<{
    ccy: string;
    bank: string;
    nextMeetingUtc: string | null;
    meetingNote: string;
    pricedBp: number | null;
    pricedThrough: string | null;
    stepBp: number;
    scenarios: Array<{ label: string; moveBp: number; surpriseBp: number }> | null;
    verdict: string | null;
    sentence: string | null;
    source: string;
  }> | null>(null);
  const [realYields, setRealYields] = useState<{
    us: {
      real10: { level: number | null; chg20dBp: number | null; chg60dBp: number | null; asof: string | null };
      breakeven10: { level: number | null; chg20dBp: number | null };
      real10Percentile: { pct: number; z: number; n: number } | null;
    };
    uk: { real10: number | null; gbUsReal10yDiffBp: number | null; asof: string | null };
  } | null>(null);
  const [relationships, setRelationships] = useState<Array<{
    id: string;
    name: string;
    dir: 1 | -1;
    asset: { level: number | null; z: number | null; pct: number | null; n: number | null; asof: string | null };
    driver: { level: number | null; z: number | null; pct: number | null; n: number | null; asof: string | null };
    divergence: number | null;
    state: string;
    note: string;
  }> | null>(null);
  const [fci, setFci] = useState<Array<{
    ccy: string;
    policyImpulse: { chg3m: number | null; z: number | null; frequency: string };
    yieldImpulse: { chg3m: number | null; z: number | null; frequency: string };
    index: number | null;
    legsUsed: number;
    note: string;
  }> | null>(null);
  const [cbSummary, setCbSummary] = useState<{
    windowDays?: number;
    bankNet: number | null;
    scoredCount: number;
    pendingCount: number;
    bySpeaker: Array<{ speaker: string; n: number; netScore: number | null; avgConfidence: number | null }>;
    items: Array<{ publishedAt: string; kind: string; speaker: string | null; title: string; score: number | null }>;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [stateCcy, setStateCcy] = useState("USD");
  const [stateStance, setStateStance] = useState("neutral");
  const [stateEvidence, setStateEvidence] = useState("");
  const [savingState, setSavingState] = useState(false);
  const [stateMsg, setStateMsg] = useState<string | null>(null);
  const [adminBusy, setAdminBusy] = useState<string | null>(null);
  const [adminMsg, setAdminMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/quant-macro/advisor", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as AdvisorPayload;
      setData(json);
      // All stored reactions: nice-to-have, never blocks the gate view.
      try {
        const ares = await fetch("/api/quant-macro/all-reactions", { cache: "no-store" });
        if (ares.ok) setAllReactions((await ares.json()) as AllReactionsPayload);
      } catch {
        setAllReactions(null);
      }
      try {
        const gres = await fetch("/api/quant-macro/analogues", { cache: "no-store" });
        if (gres.ok) setAnalogues((await gres.json()) as AnaloguesPayload);
      } catch {
        setAnalogues(null);
      }
      try {
        const xres = await fetch("/api/quant-macro/explainer", { cache: "no-store" });
        if (xres.ok) {
          const xjson = (await xres.json()) as { explainer: ExplainerPayload };
          setExplainer(xjson.explainer);
        }
      } catch {
        setExplainer(null);
      }
      try {
        const sres = await fetch("/api/quant-macro/surprise-index", { cache: "no-store" });
        if (sres.ok) {
          const sjson = (await sres.json()) as { indices: SurpriseIndexRow[] };
          setSurpriseIndex(sjson.indices);
        }
      } catch {
        setSurpriseIndex(null);
      }
      try {
        const nres = await fetch("/api/quant-macro/nowcast", { cache: "no-store" });
        if (nres.ok) {
          const njson = (await nres.json()) as {
            nowcast: { value: number; quarterStart: string } | null;
          };
          setNowcast(njson.nowcast);
        }
      } catch {
        setNowcast(null);
      }
      try {
        const bres = await fetch("/api/quant-macro/boe-ois", { cache: "no-store" });
        if (bres.ok) {
          const bjson = (await bres.json()) as {
            boeOis: {
              asof: string;
              changeBp: { m3: number | null; m6: number | null; m12: number | null };
              source: string;
            } | null;
          };
          setBoeOis(bjson.boeOis);
        }
      } catch {
        setBoeOis(null);
      }
      try {
        const ures = await fetch("/api/quant-macro/uk-nowcast", { cache: "no-store" });
        if (ures.ok) {
          const ujson = (await ures.json()) as {
            ukNowcast: {
              quarter: string;
              estimatePct: number;
              band90: [number, number] | null;
              vintageDate: string | null;
            } | null;
          };
          setUkNowcast(ujson.ukNowcast);
        }
      } catch {
        setUkNowcast(null);
      }
      try {
        const wres = await fetch("/api/quant-macro/world-bank", { cache: "no-store" });
        if (wres.ok) {
          const wjson = (await wres.json()) as {
            rows: Array<{
              currency: string;
              currentAccountPctGdp: { value: number; year: number } | null;
              reservesUsd: { value: number; year: number } | null;
              reservesMonthsOfImports: { value: number; year: number } | null;
              gdpGrowthPct: { value: number; year: number } | null;
            }>;
          };
          setWbRows(wjson.rows);
        }
      } catch {
        setWbRows(null);
      }
      try {
        const tres = await fetch("/api/quant-macro/term-premium", { cache: "no-store" });
        if (tres.ok) {
          const tjson = (await tres.json()) as {
            rows: Array<{
              tenorYears: number;
              yieldPct: number | null;
              termPremiumPct: number | null;
              expectedPct: number | null;
              asof: string | null;
              yieldChg20dBp?: number | null;
              termPremiumChg20dBp?: number | null;
              expectedChg20dBp?: number | null;
              driver20d?: string | null;
            }>;
          };
          setTermPremium(tjson.rows);
        }
      } catch {
        setTermPremium(null);
      }
      try {
        const rres2 = await fetch("/api/quant-macro/rates-regime", { cache: "no-store" });
        if (rres2.ok) {
          const rjson2 = (await rres2.json()) as {
            ratesRegime: {
              gap3m2yBp: number | null;
              yoyPct: number | null;
              pace3mAnnPct: number | null;
              regime: string;
              asof: string | null;
            } | null;
          };
          setRatesRegime(rjson2.ratesRegime);
        }
      } catch {
        setRatesRegime(null);
      }
      try {
        const fres = await fetch("/api/quant-macro/reflexivity", { cache: "no-store" });
        if (fres.ok) {
          const fjson = (await fres.json()) as {
            rows: Array<{ relationship: string; r20: number | null; r60: number | null; read: string }>;
          };
          setReflexivity(fjson.rows);
        }
      } catch {
        setReflexivity(null);
      }
      try {
        const cres = await fetch("/api/quant-macro/curve-regimes", { cache: "no-store" });
        if (cres.ok) {
          const cjson = (await cres.json()) as {
            curveRegimes: {
              curves: Array<{ pair: string; slopeBp: number | null; slopeChg20dBp: number | null; longChg20dBp: number | null; regime: string }>;
              attribution10y: { nominalPct: number | null; realPct: number | null; breakevenPct: number | null; residualPct: number | null; asof: string | null };
              breakevens: { y5: number | null; y10: number | null; fwd5y5y: number | null };
              restraint: { fedFundsPct: number | null; cpiYoyPct: number | null; realRestraintPp: number | null; gdpNowPct: number | null };
            } | null;
          };
          setCurveRegimes(cjson.curveRegimes);
        }
      } catch {
        setCurveRegimes(null);
      }
      try {
        const kres = await fetch("/api/quant-macro/uk-real", { cache: "no-store" });
        if (kres.ok) {
          const kjson = (await kres.json()) as {
            ukReal: {
              asof: string;
              realPct: { y2_5: number | null; y5: number | null; y10: number | null };
              gbUsReal10yDiffBp: number | null;
              source: string;
            } | null;
          };
          setUkReal(kjson.ukReal);
        }
      } catch {
        setUkReal(null);
      }
      try {
        const eres = await fetch("/api/quant-macro/ecb-curve", { cache: "no-store" });
        if (eres.ok) {
          const ejson = (await eres.json()) as {
            ecbCurve: {
              asof: string | null;
              spotPct: { m3: number | null; m6: number | null; y1: number | null; y2: number | null; y5: number | null; y10: number | null };
              impliedChgBp: { m6: number | null; y1: number | null; y2: number | null };
              source: string;
            } | null;
          };
          setEcbCurve(ejson.ecbCurve);
        }
      } catch {
        setEcbCurve(null);
      }
      try {
        const ires = await fetch("/api/quant-macro/inflation-split", { cache: "no-store" });
        if (ires.ok) {
          const ijson = (await ires.json()) as {
            inflationSplit: { label: string; oil3mPct: number | null; unempChg6mPp: number | null; asof: string | null } | null;
          };
          setInflationSplit(ijson.inflationSplit);
        }
      } catch {
        setInflationSplit(null);
      }
      try {
        const gres = await fetch("/api/quant-macro/genius-model", { cache: "no-store" });
        if (gres.ok) {
          const gjson = (await gres.json()) as {
            genius: {
              label: string;
              asofMonth: string | null;
              predictedNextMonthChgBp: number | null;
              contributions: Array<{ feature: string; value: number; contributionBp: number }>;
              oosR2vsZero: number | null;
              oosN: number;
              trainN: number;
            } | null;
            holdout?: GeniusHoldout | null;
          };
          setGenius(
            gjson.genius ? { ...gjson.genius, holdout: gjson.holdout ?? null } : null,
          );
        }
      } catch {
        setGenius(null);
      }
      try {
        const mres = await fetch("/api/quant-macro/reaction-model", { cache: "no-store" });
        if (mres.ok) {
          const mjson = (await mres.json()) as {
            reactionModel: {
              buckets: Array<{ key: string; stance: string; sign: number; n: number; hits: number; hitRateShrunk: number; ciLo?: number | null; ciHi?: number | null }>;
              score: { n: number; modelHitPct: number | null; followHitPct: number | null; unconditionalHitPct: number | null };
              obsN: number;
              asof: string;
              longHistory?: {
                score: { n: number; modelHitPct: number | null; followHitPct: number | null; unconditionalHitPct: number | null };
                obsN: number;
              };
            } | null;
          };
          setReactionModel(mjson.reactionModel);
        }
      } catch {
        setReactionModel(null);
      }
      try {
        const ires2 = await fetch("/api/quant-macro/implications-report", { cache: "no-store" });
        if (ires2.ok) {
          const ijson2 = (await ires2.json()) as {
            groups: Array<{
              currency: string;
              eventCode: string;
              n: number;
              hits: number;
              hitRatePct: number | null;
              ciLoPct: number | null;
              ciHiPct: number | null;
            }>;
          };
          setImplications(ijson2.groups);
        }
      } catch {
        setImplications(null);
      }
      try {
        const alres = await fetch("/api/quant-macro/alignment", { cache: "no-store" });
        if (alres.ok) {
          const aljson = (await alres.json()) as {
            rows: Array<{
              pair: string;
              base: string;
              quote: string;
              direction: string;
              ticks: Array<{ name: string; ok: boolean | null; detail: string }>;
              score: number;
              verdict: string;
              weakestLink: string;
            }>;
          };
          setAlignment(aljson.rows);
        }
      } catch {
        setAlignment(null);
      }
      try {
        const dres = await fetch("/api/quant-macro/driver-attribution", { cache: "no-store" });
        if (dres.ok) {
          const djson = (await dres.json()) as { window20: DriverAttributionRow[] };
          setDriver20(djson.window20);
        }
      } catch {
        setDriver20(null);
      }
      try {
        const rres = await fetch("/api/quant-macro/relative-value", { cache: "no-store" });
        if (rres.ok) {
          const rjson = (await rres.json()) as {
            rows: RelativeValueRow[];
            conditions: { vix: number | null; hyOas: number | null };
          };
          setRelativeValue(rjson.rows);
          setRelConditions(rjson.conditions);
        }
      } catch {
        setRelativeValue(null);
      }
      try {
        const ures = await fetch("/api/quant-macro/usd-factor", { cache: "no-store" });
        if (ures.ok) {
          setUsdFactor((await ures.json()) as UsdFactorPayload);
        }
      } catch {
        setUsdFactor(null);
      }
      // ── Tweet-derived macro models (07) ─────────────────────────────────
      try {
        const pres = await fetch("/api/quant-macro/spread-percentiles", { cache: "no-store" });
        if (pres.ok) setSpreadPcts(await pres.json());
      } catch {
        setSpreadPcts(null);
      }
      try {
        const ares2 = await fetch("/api/quant-macro/meeting-asymmetry", { cache: "no-store" });
        if (ares2.ok) {
          const ajson = (await ares2.json()) as { rows: typeof meetAsym };
          setMeetAsym(ajson.rows);
        }
      } catch {
        setMeetAsym(null);
      }
      try {
        const ryres = await fetch("/api/quant-macro/real-yields", { cache: "no-store" });
        if (ryres.ok) setRealYields(await ryres.json());
      } catch {
        setRealYields(null);
      }
      try {
        const rmres = await fetch("/api/quant-macro/relationship-monitor", { cache: "no-store" });
        if (rmres.ok) {
          const rmjson = (await rmres.json()) as { rows: typeof relationships };
          setRelationships(rmjson.rows);
        }
      } catch {
        setRelationships(null);
      }
      try {
        const fcres = await fetch("/api/quant-macro/financial-conditions", { cache: "no-store" });
        if (fcres.ok) {
          const fcjson = (await fcres.json()) as { rows: typeof fci };
          setFci(fcjson.rows);
        }
      } catch {
        setFci(null);
      }
      try {
        const cbres = await fetch("/api/quant-macro/cb-commentary", { cache: "no-store" });
        if (cbres.ok) setCbSummary(await cbres.json());
      } catch {
        setCbSummary(null);
      }
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not load advisor data");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveState(e: React.FormEvent) {
    e.preventDefault();
    setSavingState(true);
    setStateMsg(null);
    try {
      const res = await fetch("/api/quant-macro/direction-state", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currency: stateCcy,
          stance: stateStance,
          evidence: stateEvidence,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`);
      setStateEvidence("");
      await load();
    } catch (err: unknown) {
      setStateMsg(err instanceof Error ? err.message : "Could not save state");
    } finally {
      setSavingState(false);
    }
  }

  async function runAdminAction(action: "retag" | "fred-proxy" | "direction-backfill") {
    setAdminBusy(action);
    setAdminMsg(null);
    try {
      const res = await fetch("/api/quant-macro/admin-maintenance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`);
      if (action === "retag") {
        const states = (json.affectedStates ?? []) as Array<{ currency: string; stance: string; evidence: string }>;
        setAdminMsg(
          `Quarantined ${json.retagged ?? 0} unverified EUR/GBP/JPY proxy rows.` +
            (states.length
              ? ` Existing states to review: ${states.map((s) => `${s.currency} ${s.stance}`).join(", ")}.`
              : "")
        );
      } else if (action === "fred-proxy") {
        setAdminMsg(
          `FRED proxy sync done: ${json.created ?? 0} created, ${json.updated ?? 0} updated, ` +
            `${json.skippedUnverifiedDate ?? 0} non-US series skipped (unverified dates), ${json.errors ?? 0} errors.`
        );
      } else {
        setAdminMsg(
          `Direction-state backfill done: scanned ${json.scanned ?? 0}, applied ${json.applied ?? 0}, ` +
            `changed ${json.changed ?? 0} states, skipped ${json.skipped ?? 0}.`
        );
      }
      await load();
    } catch (err: unknown) {
      setAdminMsg(err instanceof Error ? err.message : "Admin action failed");
    } finally {
      setAdminBusy(null);
    }
  }

  if (loading && !data) {
    return (
      <div className="flex h-[40vh] items-center justify-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading advisor gate...
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="rounded-lg border border-red-500/40 p-4 text-sm">
        <div className="font-medium text-red-700 dark:text-red-400">Advisor data failed</div>
        <div className="mt-1 text-muted-foreground">{error}</div>
        <button
          onClick={() => void load()}
          className="mt-3 inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs"
        >
          <RefreshCw className="h-3 w-3" /> Try again
        </button>
      </div>
    );
  }

  if (!data) return null;
  const { gate, alerts } = data;
  const nowMs = Date.now();
  const decisions = Object.entries(gate.decisions);
  const states = Object.entries(gate.direction_states);
  const bucket = bucketLabel(gate.surprise_kind);

  // Soonest upcoming window (start_utc may be an in-progress event).
  const windowsSorted = [...gate.event_risk_windows_utc].sort(
    (a, b) => Date.parse(a.start_utc) - Date.parse(b.start_utc)
  );
  const nextWindow = windowsSorted.find((w) => Date.parse(w.end_utc) >= nowMs) ?? windowsSorted[0];

  // Plain-English overall status.
  const hasStandAside =
    gate.prop_blackout_active ||
    decisions.some(([, d]) => d === "STAND_ASIDE") ||
    (gate.stand_aside?.length ?? 0) > 0;
  const hasReduce = decisions.some(([, d]) => d === "REDUCE_SIZE");
  const status = gate.market_closed
    ? {
        title: "Market closed — weekend",
        detail:
          "FX reopens Sunday 22:00 UTC (23:00 Lagos). No entries until then — use the direction states and alerts below to prep Monday.",
        cls: "border-sky-500/50 bg-sky-500/5",
        dot: "bg-sky-500",
      }
    : hasStandAside
    ? {
        title: "Stand aside — news window active",
        detail: gate.prop_blackout_active
          ? `Prop-firm blackout is ON (${gate.prop_blackout_minutes} min around the release).`
          : `A high-impact release is inside its window for: ${
              (gate.stand_aside?.length ? gate.stand_aside : decisions.filter(([, d]) => d === "STAND_ASIDE").map(([c]) => c)).join(", ") || "—"
            }.`,
        cls: "border-red-500/50 bg-red-500/5",
        dot: "bg-red-500",
      }
    : hasReduce
      ? {
          title: "Reduced size — caution around news",
          detail: "The gate is lowering size for at least one currency. Check the windows below.",
          cls: "border-amber-500/50 bg-amber-500/5",
          dot: "bg-amber-500",
        }
      : {
          title: "Clear to trade — no news window active",
          detail:
            decisions.length === 0
              ? "No high-impact currency is inside its 24h gate window. Normal risk rules apply."
              : "All currencies in the window are at full size. Normal risk rules apply.",
          cls: "border-emerald-500/50 bg-emerald-500/5",
          dot: "bg-emerald-500",
        };

  // One row per currency we know anything about.
  const currencies = Array.from(
    new Set<string>([
      ...decisions.map(([c]) => c),
      ...states.map(([c]) => c),
      ...windowsSorted.map((w) => w.currency),
    ])
  ).sort();

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Macro Advisor Gate</h2>
          <p className="text-sm text-muted-foreground">
            Can I trade this currency right now — and what usually happens after the news?
            Engine numbers only; this page never places trades.
          </p>
          <p className="text-xs text-muted-foreground mt-1 max-w-3xl">
            The gate is a risk filter. For each currency it reads the next high-impact
            events, the prop-firm news blackout, the measured reaction after similar
            releases, open USD exposure and weekend/liquidity flags. It returns TRADE,
            REDUCE_SIZE or STAND_ASIDE. It does not pick a direction or an entry.
          </p>
        </div>
        <button
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs disabled:opacity-50"
        >
          <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} /> Refresh
        </button>
      </div>

      {error && (
        <div className="rounded-md border border-amber-500/40 p-2 text-xs text-amber-700 dark:text-amber-400">
          Last refresh failed: {error}
        </div>
      )}

      {/* Overall status */}
      <div className={`rounded-lg border p-4 ${status.cls}`}>
        <div className="flex flex-wrap items-center gap-2">
          <span className={`inline-block h-2.5 w-2.5 rounded-full ${status.dot}`} />
          <span className="text-base font-semibold">{status.title}</span>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">{status.detail}</p>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span>Digest state: <span className="font-medium text-foreground">{gate.digest_state}</span></span>
          <span>Updated: {fmtUtc(gate.generated_at_utc)}</span>
          <span>
            Reaction data: <span className="font-medium text-foreground">{bucket.label}</span> ({bucket.detail})
          </span>
        </div>
      </div>

      {/* Summary cards */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border p-3">
          <div className="text-xs uppercase text-muted-foreground">Regime</div>
          <div className="mt-1 font-medium capitalize">{gate.regime}</div>
          {gate.regime_v2 ? (
            <div className="mt-1 text-[11px] text-muted-foreground">
              Policy: {gate.regime_v2.policy_stance} · Inflation: {gate.regime_v2.inflation_trend} ·
              Labour: {gate.regime_v2.labour_trend}
              <br />
              Bear probability: {gate.regime_v2.p_bear ?? "—"} · as of {gate.regime_v2.asof}
            </div>
          ) : (
            <div className="mt-1 text-[11px] text-muted-foreground">No regime-v2 snapshot yet</div>
          )}
        </div>
        <div className="rounded-lg border p-3">
          <div className="text-xs uppercase text-muted-foreground">Next event</div>
          {nextWindow ? (
            <>
              <div className="mt-1 font-medium">
                {nextWindow.currency} {nextWindow.event}
              </div>
              <div className="mt-1 text-[11px] text-muted-foreground">
                {fmtUtc(nextWindow.start_utc)} ({fmtLagos(nextWindow.start_utc)} Lagos) ·{" "}
                {fmtCountdown(nextWindow.start_utc, nowMs)}
              </div>
            </>
          ) : (
            <div className="mt-1 text-sm text-muted-foreground">None in the next 24 hours</div>
          )}
        </div>
        <div className="rounded-lg border p-3">
          <div className="text-xs uppercase text-muted-foreground">Prop blackout</div>
          <div className="mt-1 font-medium">
            {gate.prop_blackout_active ? "ACTIVE" : "Off"} ({gate.prop_blackout_minutes} min)
          </div>
          <div className="mt-1 text-[11px] text-muted-foreground">
            No new entries inside this window around a release.
          </div>
        </div>
        <div className="rounded-lg border p-3">
          <div className="text-xs uppercase text-muted-foreground">Reaction bucket</div>
          <div className="mt-1 font-medium">{bucket.label}</div>
          <div className="mt-1 text-[11px] text-muted-foreground">{bucket.detail}</div>
        </div>
      </div>

      {/* Per-currency overview */}
      <section className="rounded-lg border p-4">
        <h3 className="text-sm font-semibold">Gate by currency</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Decision now, current lean, and the next event in each currency's window.
        </p>
        {currencies.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">
            No currency is inside its gate window and no direction state is set yet.
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="py-1 pr-3">Currency</th>
                  <th className="py-1 pr-3">Gate now</th>
                  <th className="py-1 pr-3">Direction lean</th>
                  <th className="py-1 pr-3">Next event</th>
                  <th className="py-1">Blackout until</th>
                </tr>
              </thead>
              <tbody>
                {currencies.map((ccy) => {
                  const decision = gate.decisions[ccy];
                  const st = gate.direction_states[ccy];
                  const win = windowsSorted.find(
                    (w) => w.currency === ccy && Date.parse(w.end_utc) >= nowMs
                  );
                  return (
                    <tr key={ccy} className="border-t align-top">
                      <td className="py-1.5 pr-3 font-medium">{ccy}</td>
                      <td className="py-1.5 pr-3">
                        {decision ? (
                          <span className={`rounded-md border px-1.5 py-px font-medium ${decisionClass[decision] ?? "border-border text-muted-foreground"}`}>
                            {decision}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="py-1.5 pr-3">
                        {st ? (
                          <span className={`rounded-md border px-1.5 py-px font-medium capitalize ${stanceClass[st.stance] ?? stanceClass.neutral}`}>
                            {st.stance}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">not set</span>
                        )}
                      </td>
                      <td className="py-1.5 pr-3">
                        {win ? (
                          <>
                            {win.event} <span className="text-muted-foreground">({fmtCountdown(win.start_utc, nowMs)})</span>
                          </>
                        ) : (
                          <span className="text-muted-foreground">none in 24h</span>
                        )}
                      </td>
                      <td className="py-1.5">
                        {win ? (
                          <span className="text-muted-foreground">
                            {fmtUtc(win.end_utc)} ({fmtLagos(win.end_utc)} Lagos)
                          </span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Pair leans from direction states */}
      <section className="rounded-lg border p-4">
        <h3 className="text-sm font-semibold">Pair leans</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Each pair's lean from its two currencies' direction states. Shown only when both legs have a state.
          “Split” means the legs lean opposite ways — expect the stronger leg to dominate, with more whipsaw risk.
        </p>
        {Object.keys(gate.pair_direction ?? {}).length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">
            No pair has both legs set yet (needs direction states on both currencies).
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="py-1 pr-3">Pair</th>
                  <th className="py-1 pr-3">Base leg</th>
                  <th className="py-1 pr-3">Quote leg</th>
                  <th className="py-1 pr-3">Pair lean</th>
                  <th className="py-1">Flags</th>
                </tr>
              </thead>
              <tbody>
                {Object.values(gate.pair_direction ?? {}).map((p) => (
                  <tr key={p.pair} className="border-t align-top">
                    <td className="py-1.5 pr-3 font-medium">{p.pair}</td>
                    <td className="py-1.5 pr-3 capitalize">{p.baseStance}</td>
                    <td className="py-1.5 pr-3 capitalize">{p.quoteStance}</td>
                    <td className="py-1.5 pr-3">{p.label}</td>
                    <td className="py-1.5 text-muted-foreground">
                      {p.split ? "Split legs — " : ""}
                      {p.aligned ? "legs aligned" : ""}
                      {!p.split && !p.aligned ? "—" : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Macro explainer: model-by-model reasoning */}
      <section className="rounded-lg border p-4">
        <h3 className="text-sm font-semibold">Macro explainer</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Every model explained in plain English with its FX implication, then combined. Engine
          numbers only; also sent to the macro channels after the daily brief.
        </p>
        {!explainer ? (
          <p className="mt-2 text-sm text-muted-foreground">Explainer unavailable right now.</p>
        ) : (
          <div className="mt-3 space-y-4 text-sm">
            <div>
              <p><span className="font-medium">Regime:</span> {explainer.regimeLine}</p>
              <p><span className="font-medium">Risk:</span> {explainer.riskLine}</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-muted-foreground">
                  <tr>
                    <th className="py-1 pr-3">Model</th>
                    <th className="py-1 pr-3">Stage</th>
                    <th className="py-1 pr-3">Regime</th>
                    <th className="py-1">Reading</th>
                  </tr>
                </thead>
                <tbody>
                  {explainer.models.map((m) => (
                    <tr key={m.model} className="border-t align-top">
                      <td className="py-1.5 pr-3 font-medium">{m.model}</td>
                      <td className="py-1.5 pr-3 capitalize">{m.stage}</td>
                      <td className="py-1.5 pr-3">{m.regime}</td>
                      <td className="py-1.5 text-muted-foreground">{m.reading}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="space-y-2">
              {explainer.modelNotes.map((n) => (
                <p key={n.model} className="text-xs leading-relaxed text-muted-foreground">
                  <span className="font-medium text-foreground">{n.model}.</span> {n.note}
                </p>
              ))}
            </div>
            <div className="rounded-md border-l-2 border-l-foreground/30 pl-3 text-xs">
              <span className="font-medium">Combining the reads.</span> {explainer.combining}
            </div>
            <div>
              <h4 className="text-xs font-semibold uppercase text-muted-foreground">By currency</h4>
              <ul className="mt-1 space-y-1 text-xs">
                {explainer.currencyNotes.map((c) => (
                  <li key={c.currency}>
                    <span className="font-medium">{c.currency}</span>{" "}
                    <span className="text-muted-foreground">{c.note}</span>
                  </li>
                ))}
              </ul>
            </div>
            {explainer.weekAhead.length > 0 && (
              <div>
                <h4 className="text-xs font-semibold uppercase text-muted-foreground">Week ahead (high impact, UTC)</h4>
                <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                  {explainer.weekAhead.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              </div>
            )}
            <ul className="space-y-0.5 text-[11px] text-muted-foreground">
              {explainer.caveats.map((c) => (
                <li key={c}>• {c}</li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* Surprise momentum index (30d, decayed) */}
      <section className="rounded-lg border p-4">
        <h3 className="text-sm font-semibold">Surprise momentum (30 days)</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          One decaying average per currency from stored surprises: −1 = data persistently below
          forecasts, +1 = persistently above. “Real forecast” uses logged consensus; “Proxy
          estimate” uses the rolling-mean expectation — never mixed. Certain series are sign-only
          where units are unsure.
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          {nowcast
            ? `US GDPNow nowcast: ${nowcast.value > 0 ? "+" : ""}${nowcast.value.toFixed(1)}% annualised, quarter starting ${nowcast.quarterStart}.`
            : "US GDPNow nowcast: not available."}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          {ukNowcast
            ? `UK GDP nowcast (UCL MacroMonitor): ${ukNowcast.estimatePct > 0 ? "+" : ""}${ukNowcast.estimatePct.toFixed(1)}% q/q for ${ukNowcast.quarter}${
                ukNowcast.band90
                  ? ` (90% band ${ukNowcast.band90[0].toFixed(1)} to ${ukNowcast.band90[1].toFixed(1)})`
                  : ""
              }${ukNowcast.vintageDate ? `, vintage ${ukNowcast.vintageDate}` : ""}.`
            : "UK GDP nowcast (UCL MacroMonitor): not available right now."}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          {boeOis
            ? `BoE SONIA OIS-implied Bank Rate change (curve ${boeOis.asof}): ${boeOis.changeBp.m3 != null ? `${boeOis.changeBp.m3 > 0 ? "+" : ""}${boeOis.changeBp.m3}bp by +3m` : "+3m —"} · ${boeOis.changeBp.m6 != null ? `${boeOis.changeBp.m6 > 0 ? "+" : ""}${boeOis.changeBp.m6}bp by +6m` : "+6m —"} · ${boeOis.changeBp.m12 != null ? `${boeOis.changeBp.m12 > 0 ? "+" : ""}${boeOis.changeBp.m12}bp by +12m` : "+12m —"} (official BoE curve, vs 1-month spot).`
            : "BoE SONIA OIS-implied path: not available right now."}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          {ecbCurve
            ? `ECB AAA curve-implied path (govt-spot proxy, not €STR OIS; curve ${ecbCurve.asof ?? "latest"}): ${ecbCurve.impliedChgBp.m6 != null ? `${ecbCurve.impliedChgBp.m6 > 0 ? "+" : ""}${ecbCurve.impliedChgBp.m6}bp by 6m` : "6m —"} · ${ecbCurve.impliedChgBp.y1 != null ? `${ecbCurve.impliedChgBp.y1 > 0 ? "+" : ""}${ecbCurve.impliedChgBp.y1}bp by 1Y` : "1Y —"} · ${ecbCurve.impliedChgBp.y2 != null ? `${ecbCurve.impliedChgBp.y2 > 0 ? "+" : ""}${ecbCurve.impliedChgBp.y2}bp by 2Y` : "2Y —"} (vs 3M spot ${ecbCurve.spotPct.m3 ?? "—"}%).`
            : "ECB AAA curve-implied path: not available right now."}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          {ukReal
            ? `UK real gilt yields (BoE curve ${ukReal.asof}): 2.5Y ${ukReal.realPct.y2_5 ?? "—"}% · 5Y ${ukReal.realPct.y5 ?? "—"}% · 10Y ${ukReal.realPct.y10 ?? "—"}%${
                ukReal.gbUsReal10yDiffBp != null
                  ? ` — GBP−US 10Y real differential ${ukReal.gbUsReal10yDiffBp > 0 ? "+" : ""}${ukReal.gbUsReal10yDiffBp}bp`
                  : ""
              }.`
            : "UK real gilt curve: not available right now."}
        </p>
        {!surpriseIndex || surpriseIndex.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">
            No scored surprises in the last 30 days yet. Fills in as releases are captured.
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="py-1 pr-3">Currency</th>
                  <th className="py-1 pr-3">Index (−1…+1)</th>
                  <th className="py-1 pr-3">Source</th>
                  <th className="py-1 pr-3">Releases scored</th>
                  <th className="py-1">Latest</th>
                </tr>
              </thead>
              <tbody>
                {surpriseIndex.map((r) => {
                  const v = r.index ?? 0;
                  const pct = Math.round(Math.abs(v) * 50);
                  return (
                    <tr key={r.currency} className="border-t align-top">
                      <td className="py-1.5 pr-3 font-medium">{r.currency}</td>
                      <td className="py-1.5 pr-3">
                        <span className="inline-flex items-center gap-2">
                          <span className="relative inline-block h-2 w-24 overflow-hidden rounded bg-muted align-middle">
                            <span
                              className={`absolute top-0 h-full ${v >= 0 ? "bg-emerald-500/70" : "bg-red-500/70"}`}
                              style={
                                v >= 0
                                  ? { left: "50%", width: `${pct}%` }
                                  : { right: "50%", width: `${pct}%` }
                              }
                            />
                            <span className="absolute left-1/2 top-0 h-full w-px bg-foreground/40" />
                          </span>
                          <span className="tabular-nums font-medium">
                            {r.index == null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(2)}`}
                          </span>
                        </span>
                      </td>
                      <td className="py-1.5 pr-3">
                        <span
                          className={`rounded border px-1.5 py-px text-[10px] font-medium ${
                            r.source === "proxy"
                              ? "border-amber-500/60 text-amber-600 dark:text-amber-400"
                              : "border-emerald-500/60 text-emerald-700 dark:text-emerald-400"
                          }`}
                        >
                          {r.source === "proxy" ? "Proxy estimate" : r.source === "consensus" ? "Real forecast" : "None"}
                        </span>
                        {r.signOnlyShare > 0 && (
                          <span className="ml-1 text-[10px] text-muted-foreground">
                            ({Math.round(r.signOnlyShare * 100)}% sign-only)
                          </span>
                        )}
                      </td>
                      <td className="py-1.5 pr-3 tabular-nums">{r.n}</td>
                      <td className="py-1.5 text-muted-foreground">
                        {r.latestAt ? r.latestAt.slice(0, 10) : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Dominant driver (20d attribution from stored bars) */}
      <section className="rounded-lg border p-4">
        <h3 className="text-sm font-semibold">Dominant driver (20-day)</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Which force best explains daily moves over the last 20 sessions — read with its
          correlation and sample size, not as a forecast.
        </p>
        {!driver20 || driver20.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">
            Not enough stored daily bars yet to attribute drivers.
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="py-1 pr-3">Pair</th>
                  <th className="py-1 pr-3">Dominant driver</th>
                  <th className="py-1 pr-3">r / R²</th>
                  <th className="py-1 pr-3">n</th>
                  <th className="py-1">Read</th>
                </tr>
              </thead>
              <tbody>
                {driver20.map((r) => (
                  <tr key={r.pair} className="border-t align-top">
                    <td className="py-1.5 pr-3 font-medium">{r.pair}</td>
                    <td className="py-1.5 pr-3">{r.dominant?.label ?? "—"}</td>
                    <td className="py-1.5 pr-3 tabular-nums">
                      {r.dominant?.correlation != null
                        ? `${r.dominant.correlation.toFixed(2)} / ${(r.dominant.r2 ?? 0).toFixed(2)}`
                        : "—"}
                    </td>
                    <td className="py-1.5 pr-3 tabular-nums">{r.dominant?.n ?? r.n}</td>
                    <td className="py-1.5 text-muted-foreground">{r.read}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Tweet-derived macro models (07): asymmetry, percentiles, real yields,
          relationship monitor, financial conditions, commentary */}
      <section className="rounded-lg border p-4">
        <h3 className="text-sm font-semibold">Macro models (tweet-derived)</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Six models from the harvested macro-tweet ideas, each measured on free data with its
          honesty label. The relationship monitor measures deviation from the handwritten map.
        </p>

        {/* Meeting asymmetry */}
        <h4 className="mt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Meeting surprise asymmetry
        </h4>
        {!meetAsym || meetAsym.length === 0 ? (
          <p className="mt-1 text-xs text-muted-foreground">Not available right now.</p>
        ) : (
          <div className="mt-1 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="py-1 pr-3">Bank</th>
                  <th className="py-1 pr-3">Priced</th>
                  <th className="py-1 pr-3">Through</th>
                  <th className="py-1 pr-3">Hike / Hold / Cut surprise</th>
                  <th className="py-1">Read</th>
                </tr>
              </thead>
              <tbody>
                {meetAsym.map((r) => (
                  <tr key={r.ccy} className="border-t align-top">
                    <td className="py-1.5 pr-3 font-medium">{r.bank}</td>
                    <td className="py-1.5 pr-3 tabular-nums">
                      {r.pricedBp == null ? "—" : `${r.pricedBp > 0 ? "+" : ""}${r.pricedBp}bp`}
                    </td>
                    <td className="py-1.5 pr-3 text-muted-foreground">{r.pricedThrough ?? "not priced on free data"}</td>
                    <td className="py-1.5 pr-3 tabular-nums">
                      {r.scenarios == null
                        ? "—"
                        : r.scenarios.map((s) => `${s.label} ${s.surpriseBp > 0 ? "+" : ""}${s.surpriseBp}bp`).join(" · ")}
                    </td>
                    <td className="py-1.5 text-muted-foreground">{r.sentence ?? r.source}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Spread percentiles */}
        <h4 className="mt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Yield &amp; differential percentiles
        </h4>
        <p className="mt-1 text-xs text-muted-foreground">
          {spreadPcts?.us?.y2
            ? `US 2Y ${spreadPcts.us.y2.pct.toFixed(0)}th pct of 1Y (z ${spreadPcts.us.y2.z > 0 ? "+" : ""}${spreadPcts.us.y2.z}, n ${spreadPcts.us.y2.n})`
            : "US 2Y percentile —"}
          {" · "}
          {spreadPcts?.us?.y10
            ? `US 10Y ${spreadPcts.us.y10.pct.toFixed(0)}th pct of 1Y (z ${spreadPcts.us.y10.z > 0 ? "+" : ""}${spreadPcts.us.y10.z})`
            : "US 10Y percentile —"}
          . Pair differentials below are 10Y on OECD monthly legs (no free non-US 2Y).
        </p>
        {spreadPcts && spreadPcts.pairs.length > 0 ? (
          <div className="mt-1 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="py-1 pr-3">Pair</th>
                  <th className="py-1 pr-3">10Y diff (pp)</th>
                  <th className="py-1 pr-3">3Y percentile</th>
                  <th className="py-1 pr-3">z</th>
                  <th className="py-1">n (months)</th>
                </tr>
              </thead>
              <tbody>
                {spreadPcts.pairs
                  .filter((p) => p.diff != null)
                  .sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0))
                  .slice(0, 8)
                  .map((p) => (
                    <tr key={p.pair} className="border-t align-top">
                      <td className="py-1.5 pr-3 font-medium">{p.pair}</td>
                      <td className="py-1.5 pr-3 tabular-nums">
                        {p.diff == null ? "—" : `${p.diff > 0 ? "+" : ""}${p.diff.toFixed(2)}`}
                      </td>
                      <td className="py-1.5 pr-3 tabular-nums">{p.pct == null ? "—" : `${p.pct.toFixed(0)}th`}</td>
                      <td className="py-1.5 pr-3 tabular-nums">{p.z == null ? "—" : p.z.toFixed(2)}</td>
                      <td className="py-1.5 tabular-nums text-muted-foreground">{p.n ?? "—"}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
            <p className="mt-1 text-[10px] text-muted-foreground">
              Top 8 by percentile shown; full table via /api/quant-macro/spread-percentiles.
            </p>
          </div>
        ) : (
          <p className="mt-1 text-xs text-muted-foreground">Differential percentiles unavailable.</p>
        )}

        {/* Market real yields */}
        <p className="mt-3 text-xs text-muted-foreground">
          {realYields?.us?.real10?.level != null
            ? `US 10Y real ${realYields.us.real10.level.toFixed(2)}% (${realYields.us.real10.chg20dBp == null ? "—" : `${realYields.us.real10.chg20dBp > 0 ? "+" : ""}${realYields.us.real10.chg20dBp}bp 20d`}) · 10Y breakeven ${realYields.us.breakeven10?.level?.toFixed(2) ?? "—"}%`
            : "US real yields —"}
          {realYields?.us?.real10Percentile
            ? ` · real 10Y at ${realYields.us.real10Percentile.pct.toFixed(0)}th pct of 3Y`
            : ""}
          {realYields?.uk?.gbUsReal10yDiffBp != null
            ? ` · GBP−US 10Y real ${realYields.uk.gbUsReal10yDiffBp > 0 ? "+" : ""}${realYields.uk.gbUsReal10yDiffBp}bp`
            : ""}
          . Market-implied for USD/GBP only; others use the ex-post proxy in relative value.
        </p>

        {/* Relationship monitor */}
        <h4 className="mt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Relationship monitor (implications map, measured)
        </h4>
        {!relationships || relationships.length === 0 ? (
          <p className="mt-1 text-xs text-muted-foreground">Not available right now.</p>
        ) : (
          <div className="mt-1 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="py-1 pr-3">Relationship</th>
                  <th className="py-1 pr-3">Asset z</th>
                  <th className="py-1 pr-3">Driver z (dir-adj)</th>
                  <th className="py-1 pr-3">Divergence</th>
                  <th className="py-1">State</th>
                </tr>
              </thead>
              <tbody>
                {relationships.map((r) => (
                  <tr key={r.id} className="border-t align-top">
                    <td className="py-1.5 pr-3">{r.name}</td>
                    <td className="py-1.5 pr-3 tabular-nums">
                      {r.asset.z == null ? "—" : `${r.asset.z > 0 ? "+" : ""}${r.asset.z.toFixed(2)}`}
                    </td>
                    <td className="py-1.5 pr-3 tabular-nums">
                      {r.driver.z == null ? "—" : `${(r.dir * r.driver.z) > 0 ? "+" : ""}${(r.dir * r.driver.z).toFixed(2)}`}
                    </td>
                    <td className="py-1.5 pr-3 tabular-nums">
                      {r.divergence == null ? "—" : `${r.divergence > 0 ? "+" : ""}${r.divergence.toFixed(2)}`}
                    </td>
                    <td className="py-1.5">
                      <span
                        className={`rounded border px-1.5 py-px text-[10px] font-medium ${
                          r.state === "stretched"
                            ? "border-amber-500/60 text-amber-600 dark:text-amber-400"
                            : r.state === "aligned"
                              ? "border-emerald-500/60 text-emerald-700 dark:text-emerald-400"
                              : "border-border text-muted-foreground"
                        }`}
                      >
                        {r.state}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Financial conditions */}
        <h4 className="mt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Financial-conditions impulse (per currency)
        </h4>
        {!fci || fci.length === 0 ? (
          <p className="mt-1 text-xs text-muted-foreground">Not available right now.</p>
        ) : (
          <div className="mt-1 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="py-1 pr-3">Ccy</th>
                  <th className="py-1 pr-3">Policy 3m chg / z</th>
                  <th className="py-1 pr-3">10Y 3m chg / z</th>
                  <th className="py-1">Impulse index</th>
                </tr>
              </thead>
              <tbody>
                {fci.map((r) => (
                  <tr key={r.ccy} className="border-t align-top">
                    <td className="py-1.5 pr-3 font-medium">{r.ccy}</td>
                    <td className="py-1.5 pr-3 tabular-nums">
                      {r.policyImpulse.chg3m == null ? "—" : `${r.policyImpulse.chg3m > 0 ? "+" : ""}${r.policyImpulse.chg3m.toFixed(2)}pp`}
                      {" / "}
                      {r.policyImpulse.z == null ? "—" : r.policyImpulse.z.toFixed(2)}
                    </td>
                    <td className="py-1.5 pr-3 tabular-nums">
                      {r.yieldImpulse.chg3m == null ? "—" : `${r.yieldImpulse.chg3m > 0 ? "+" : ""}${r.yieldImpulse.chg3m.toFixed(2)}pp`}
                      {" / "}
                      {r.yieldImpulse.z == null ? "—" : r.yieldImpulse.z.toFixed(2)}
                    </td>
                    <td className="py-1.5 tabular-nums font-medium">
                      {r.index == null ? "—" : `${r.index > 0 ? "+" : ""}${r.index.toFixed(2)} (${r.legsUsed} leg${r.legsUsed === 1 ? "" : "s"})`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-1 text-[10px] text-muted-foreground">
              Positive = tightening. US and EUR legs daily (EUR 10Y = ECB AAA spot curve proxy, not benchmark); others monthly-stepped (OECD 10Y).
            </p>
          </div>
        )}

        {/* CB commentary */}
        <h4 className="mt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Fed commentary tracker (LLM-scored, point-in-time)
        </h4>
        {!cbSummary || (cbSummary.scoredCount === 0 && cbSummary.pendingCount === 0) ? (
          <p className="mt-1 text-xs text-muted-foreground">
            No stored commentary yet — fills in from the weekly job once ingested.
          </p>
        ) : (
          <>
            <p className="mt-1 text-xs text-muted-foreground">
              {cbSummary.bankNet != null
                ? `Bank net ${cbSummary.bankNet > 0 ? "+" : ""}${cbSummary.bankNet} (hawk/dove, −2..+2) over ${cbSummary.windowDays ?? 45}d.`
                : "Bank net — no scored documents yet."}{" "}
              {cbSummary.bySpeaker
                .slice(0, 5)
                .map((s) => `${s.speaker} ${s.netScore == null ? "—" : `${s.netScore > 0 ? "+" : ""}${s.netScore}`} (n=${s.n})`)
                .join(" · ")}
            </p>
            <p className="mt-1 text-[10px] text-muted-foreground">
              {cbSummary.scoredCount} scored · {cbSummary.pendingCount} pending. Measurement only —
              the LLM labels text; it never advises.
            </p>
          </>
        )}
      </section>

      {/* Relative value dashboard */}
      <section className="rounded-lg border p-4">
        <h3 className="text-sm font-semibold">Relative value</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Slow FX forces per pair: 2Y differential (where stored), ex-post real policy
          differential, and relative surprise momentum. Missing legs stay blank.
          {relConditions
            ? ` Conditions: VIX ${relConditions.vix ?? "—"} · HY OAS ${relConditions.hyOas ?? "—"}.`
            : ""}
        </p>
        {!relativeValue || relativeValue.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">Relative-value legs unavailable right now.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="py-1 pr-3">Pair</th>
                  <th className="py-1 pr-3">2Y diff (pp)</th>
                  <th className="py-1 pr-3">Real diff (pp)</th>
                  <th className="py-1 pr-3">Surprise spread</th>
                  <th className="py-1 pr-3">Carry/vol</th>
                  <th className="py-1">Lean</th>
                </tr>
              </thead>
              <tbody>
                {relativeValue.map((r) => (
                  <tr key={r.pair} className="border-t align-top">
                    <td className="py-1.5 pr-3 font-medium">{r.pair}</td>
                    <td className="py-1.5 pr-3 tabular-nums">{r.nominal2yDiff ?? "—"}</td>
                    <td className="py-1.5 pr-3 tabular-nums">{r.realDiff ?? "—"}</td>
                    <td className="py-1.5 pr-3 tabular-nums">
                      {r.surpriseSpread != null ? `${r.surpriseSpread > 0 ? "+" : ""}${r.surpriseSpread.toFixed(2)}` : "—"}
                    </td>
                    <td className="py-1.5 pr-3 tabular-nums">
                      {r.carryToVol != null
                        ? `${r.carryToVol > 0 ? "+" : ""}${r.carryToVol.toFixed(2)}${r.realizedVolPct != null ? ` (vol ${r.realizedVolPct}%)` : ""}`
                        : "—"}
                    </td>
                    <td className="py-1.5 capitalize">
                      {r.lean === "base" ? `${r.base} favoured` : r.lean === "quote" ? `${r.quote} favoured` : "mixed"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* One dollar bet: how much of each pair is the USD factor */}
      <section className="rounded-lg border p-4">
        <h3 className="text-sm font-semibold">One dollar bet</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          One dollar factor is measured from the seven majors on stored daily closes. Beta is the
          pair move for a +1% dollar move. Share is the part of the pair&apos;s daily moves that
          this one dollar factor explains; the rest is the other currency&apos;s own news. A cross
          with no USD leg in it can still show a dollar share — that is the dollar pulling the
          whole block.
          {usdFactor?.stacked?.usdSharePct != null
            ? ` A basket of ${usdFactor.stacked.pairs.join(", ")} stacks into one dollar bet for ${usdFactor.stacked.usdSharePct}% of its joint daily moves (beta ${usdFactor.stacked.beta ?? "—"}, ${usdFactor.stacked.n} days).`
            : ""}
        </p>
        {!usdFactor || usdFactor.rows.filter((r) => r.r2 != null).length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">
            Not enough stored daily closes yet to measure the dollar factor.
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="py-1 pr-3">Pair</th>
                  <th className="py-1 pr-3">Dollar beta</th>
                  <th className="py-1 pr-3">Dollar share</th>
                  <th className="py-1 pr-3">Own vol (ann.)</th>
                  <th className="py-1">Days</th>
                </tr>
              </thead>
              <tbody>
                {usdFactor.rows
                  .filter((r) => r.r2 != null)
                  .map((r) => (
                    <tr key={r.pair} className="border-t align-top">
                      <td className="py-1.5 pr-3 font-medium">
                        {r.pair}
                        {r.crossWithoutUsd ? (
                          <span className="ml-1 text-[10px] text-muted-foreground">no USD leg</span>
                        ) : null}
                      </td>
                      <td className="py-1.5 pr-3 tabular-nums">
                        {r.beta != null ? `${r.beta > 0 ? "+" : ""}${r.beta.toFixed(2)}` : "—"}
                      </td>
                      <td className="py-1.5 pr-3 tabular-nums">
                        {r.usdSharePct != null ? `${r.usdSharePct.toFixed(0)}%` : "—"}
                      </td>
                      <td className="py-1.5 pr-3 tabular-nums">
                        {r.ownVolPct != null ? `${r.ownVolPct.toFixed(1)}%` : "—"}
                      </td>
                      <td className="py-1.5 tabular-nums">{r.n}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-2 text-xs text-muted-foreground">
          Window: last {usdFactor?.windowDays ?? 60} daily closes per pair, measured to {usdFactor?.asof ?? "—"}. Last dollar factor
          move: {usdFactor?.usdMove1dPct != null ? `${usdFactor.usdMove1dPct > 0 ? "+" : ""}${usdFactor.usdMove1dPct}%` : "—"}.
        </p>
      </section>

      {/* World Bank external balance (annual, free API) */}
      <section className="rounded-lg border p-4">
        <h3 className="text-sm font-semibold">External balance (World Bank)</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Slow forces per currency, latest available year each: current account (% of GDP),
          reserves, reserves in months of imports and real GDP growth. Annual data with publication
          lag — backdrop for the dollar-system view, not a trade trigger.
        </p>
        {!wbRows || wbRows.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">World Bank series unavailable right now.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="py-1 pr-3">Currency</th>
                  <th className="py-1 pr-3">Current acct (% GDP)</th>
                  <th className="py-1 pr-3">Reserves (US$bn)</th>
                  <th className="py-1 pr-3">Reserves (months of imports)</th>
                  <th className="py-1">GDP growth (%)</th>
                </tr>
              </thead>
              <tbody>
                {wbRows.map((r) => (
                  <tr key={r.currency} className="border-t align-top">
                    <td className="py-1.5 pr-3 font-medium">{r.currency}</td>
                    <td className="py-1.5 pr-3 tabular-nums">
                      {r.currentAccountPctGdp
                        ? `${r.currentAccountPctGdp.value > 0 ? "+" : ""}${r.currentAccountPctGdp.value.toFixed(1)} (${r.currentAccountPctGdp.year})`
                        : "—"}
                    </td>
                    <td className="py-1.5 pr-3 tabular-nums">
                      {r.reservesUsd ? `${Math.round(r.reservesUsd.value / 1e9).toLocaleString()} (${r.reservesUsd.year})` : "—"}
                    </td>
                    <td className="py-1.5 pr-3 tabular-nums">
                      {r.reservesMonthsOfImports ? `${r.reservesMonthsOfImports.value.toFixed(1)} (${r.reservesMonthsOfImports.year})` : "—"}
                    </td>
                    <td className="py-1.5 tabular-nums">
                      {r.gdpGrowthPct
                        ? `${r.gdpGrowthPct.value > 0 ? "+" : ""}${r.gdpGrowthPct.value.toFixed(1)} (${r.gdpGrowthPct.year})`
                        : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Rates decomposition + front-end regime + reflexivity */}
      <section className="rounded-lg border p-4">
        <h3 className="text-sm font-semibold">Rates decomposition &amp; reflexivity</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          A long yield = expected short-rate component + term premium (NY Fed ACM estimates via
          FRED). The front-end regime compares 3m2y pricing with the inflation pace (YoY vs
          3-month annualised). Reflexivity flags linked markets whose correlations flipped or
          shifted between the 60-day and 20-day windows (stored daily bars).
        </p>
        <p className="mt-2 text-sm">
          {ratesRegime
            ? `Front-end regime: ${ratesRegime.regime} (3m2y ${ratesRegime.gap3m2yBp != null ? `${ratesRegime.gap3m2yBp > 0 ? "+" : ""}${ratesRegime.gap3m2yBp}bp` : "—"}; CPI YoY ${ratesRegime.yoyPct ?? "—"}%, 3m pace ${ratesRegime.pace3mAnnPct ?? "—"}% annualised${ratesRegime.asof ? `; yields ${ratesRegime.asof}` : ""}).`
            : "Front-end regime: not available right now."}
        </p>
        <p className="mt-1 text-sm">
          {inflationSplit
            ? `Inflation split (heuristic): ${inflationSplit.label} (WTI 3m ${inflationSplit.oil3mPct ?? "—"}%, unemployment 6m change ${inflationSplit.unempChg6mPp ?? "—"}pp${inflationSplit.asof ? `, ${inflationSplit.asof}` : ""}).`
            : "Inflation split: not available right now."}
        </p>
        {!termPremium || termPremium.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">Yield decomposition unavailable right now.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="py-1 pr-3">Tenor</th>
                  <th className="py-1 pr-3">Yield (%)</th>
                  <th className="py-1 pr-3">Term premium (%)</th>
                  <th className="py-1 pr-3">Expected component (%)</th>
                  <th className="py-1">Δ20d: yield / term premium / expected (bp)</th>
                </tr>
              </thead>
              <tbody>
                {termPremium.map((r) => (
                  <tr key={r.tenorYears} className="border-t align-top">
                    <td className="py-1.5 pr-3 font-medium">{r.tenorYears}Y</td>
                    <td className="py-1.5 pr-3 tabular-nums">{r.yieldPct ?? "—"}</td>
                    <td className="py-1.5 pr-3 tabular-nums">{r.termPremiumPct ?? "—"}</td>
                    <td className="py-1.5 pr-3 tabular-nums">{r.expectedPct ?? "—"}</td>
                    <td className="py-1.5 tabular-nums">
                      {r.yieldChg20dBp != null
                        ? `${r.yieldChg20dBp > 0 ? "+" : ""}${r.yieldChg20dBp} / ${r.termPremiumChg20dBp ?? "—"} / ${r.expectedChg20dBp ?? "—"}${r.driver20d ? ` (${r.driver20d})` : ""}`
                        : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!reflexivity || reflexivity.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">Reflexivity check unavailable (not enough stored bars yet).</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="py-1 pr-3">Relationship</th>
                  <th className="py-1 pr-3">r (20d)</th>
                  <th className="py-1 pr-3">r (60d)</th>
                  <th className="py-1">Read</th>
                </tr>
              </thead>
              <tbody>
                {reflexivity.map((r) => (
                  <tr key={r.relationship} className="border-t align-top">
                    <td className="py-1.5 pr-3 font-medium">{r.relationship}</td>
                    <td className="py-1.5 pr-3 tabular-nums">{r.r20 != null ? r.r20.toFixed(2) : "—"}</td>
                    <td className="py-1.5 pr-3 tabular-nums">{r.r60 != null ? r.r60.toFixed(2) : "—"}</td>
                    <td className="py-1.5">{r.read}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <h4 className="mt-5 text-sm font-semibold">Curve regimes &amp; 10Y attribution</h4>
        <p className="mt-1 text-xs text-muted-foreground">
          Each curve pair classified by its 20-trading-day moves: bull = long yield falling,
          steepening = slope rising. 10Y nominal ≈ real + breakeven. Restraint = Fed funds
          minus CPI YoY, shown against the GDPNow growth nowcast.
        </p>
        {!curveRegimes ? (
          <p className="mt-2 text-sm text-muted-foreground">Curve regimes unavailable right now.</p>
        ) : (
          <>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-muted-foreground">
                  <tr>
                    <th className="py-1 pr-3">Curve</th>
                    <th className="py-1 pr-3">Slope (bp)</th>
                    <th className="py-1 pr-3">Slope Δ 20d (bp)</th>
                    <th className="py-1 pr-3">Long-yield Δ 20d (bp)</th>
                    <th className="py-1">Regime</th>
                  </tr>
                </thead>
                <tbody>
                  {curveRegimes.curves.map((r) => (
                    <tr key={r.pair} className="border-t align-top">
                      <td className="py-1.5 pr-3 font-medium">{r.pair}</td>
                      <td className="py-1.5 pr-3 tabular-nums">{r.slopeBp ?? "—"}</td>
                      <td className="py-1.5 pr-3 tabular-nums">{r.slopeChg20dBp ?? "—"}</td>
                      <td className="py-1.5 pr-3 tabular-nums">{r.longChg20dBp ?? "—"}</td>
                      <td className="py-1.5 capitalize">{r.regime}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-sm">
              {curveRegimes.attribution10y.nominalPct != null
                ? `10Y attribution (${curveRegimes.attribution10y.asof ?? "latest"}): nominal ${curveRegimes.attribution10y.nominalPct.toFixed(2)}% = real ${curveRegimes.attribution10y.realPct ?? "—"}% + breakeven ${curveRegimes.attribution10y.breakevenPct ?? "—"}% (residual ${curveRegimes.attribution10y.residualPct ?? "—"}). Breakevens: 5Y ${curveRegimes.breakevens.y5 ?? "—"}% · 10Y ${curveRegimes.breakevens.y10 ?? "—"}% · 5y5y fwd ${curveRegimes.breakevens.fwd5y5y ?? "—"}%. `
                : "10Y attribution unavailable right now. "}
              {curveRegimes.restraint.realRestraintPp != null
                ? `Real restraint: Fed funds ${curveRegimes.restraint.fedFundsPct ?? "—"}% − CPI ${curveRegimes.restraint.cpiYoyPct ?? "—"}% = ${curveRegimes.restraint.realRestraintPp > 0 ? "+" : ""}${curveRegimes.restraint.realRestraintPp}pp, with GDPNow ${curveRegimes.restraint.gdpNowPct != null ? `${curveRegimes.restraint.gdpNowPct.toFixed(1)}% annualised` : "unavailable"}.`
                : ""}
            </p>
          </>
        )}
      </section>

      {/* Genius-analyst prototype (experimental) */}
      <section className="rounded-lg border p-4">
        <h3 className="text-sm font-semibold">Genius analyst prototype (experimental)</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          A walk-forward ridge model (in the spirit of Bianchi et al.’s machine-learning bond
          premia work) predicting next month’s 10Y yield change from term premium, curve gap,
          CPI pace and oil. Educational prototype only — judge it by its out-of-sample score,
          not its in-sample fit.
        </p>
        {!genius || genius.predictedNextMonthChgBp == null ? (
          <p className="mt-2 text-sm text-muted-foreground">Prototype unavailable (not enough aligned monthly history yet).</p>
        ) : (
          <>
            <p className="mt-2 text-sm">
              Next-month 10Y change forecast:{" "}
              <span className="font-medium">
                {genius.predictedNextMonthChgBp > 0 ? "+" : ""}
                {genius.predictedNextMonthChgBp}bp
              </span>{" "}
              (features as of {genius.asofMonth}).{" "}
              Walk-forward out-of-sample R² vs predicting no change:{" "}
              {genius.oosR2vsZero ?? "—"} over {genius.oosN} walk-forward months (trained on{" "}
              {genius.trainN} months). R² ≤ 0 means it does not beat “nothing changes”.
            </p>
            {genius.holdout && genius.holdout.testN > 0 ? (
              <p className="mt-2 text-sm">
                Fixed split: weights fitted on months to {genius.holdout.trainEnd} only
                ({genius.holdout.trainN} months), then every month from{" "}
                {genius.holdout.testStart} to {genius.holdout.testEnd} is a test month
                ({genius.holdout.testN} in all). On those test months the R² vs “nothing
                changes” is {genius.holdout.oosR2vsZero ?? "—"}, the mean miss is{" "}
                {genius.holdout.maeModelBp ?? "—"}bp against {genius.holdout.maeZeroBp ?? "—"}bp for
                the no-change guess, and the move direction was right in{" "}
                {genius.holdout.signHitPct ?? "—"}% of {genius.holdout.signN} months.
              </p>
            ) : null}
            {genius.holdout && genius.holdout.testN > 0 ? (
              <p className="mt-1 text-xs text-muted-foreground">
                Persistence baseline (“last month’s change repeats”): mean miss{" "}
                {genius.holdout.maePersistenceBp ?? "—"}bp, R² vs zero {genius.holdout.r2VsPersistence ?? "—"}.
                Coefficient stability:{" "}
                {genius.holdout.coefFlips && genius.holdout.coefFlips.length > 0
                  ? `sign flips between train halves on ${genius.holdout.coefFlips.join(", ")} — treat those weights as unreliable.`
                  : "no feature sign flips between train halves."}
              </p>
            ) : null}
            {genius.holdout && genius.holdout.testN > 0 && genius.holdout.lambda != null ? (
              <p className="mt-2 text-xs text-muted-foreground">
                A cross-check on the train months only picked the penalty
                (lambda {genius.holdout.lambda}) and a forecast scale of{" "}
                {genius.holdout.shrink ?? 1}. Its R² on those train months was{" "}
                {genius.holdout.cvR2Train ?? "—"}.
              </p>
            ) : (
              <p className="mt-2 text-sm text-muted-foreground">
                Fixed split not scored yet: not enough months on both sides of {HOLDOUT_LABEL}.
              </p>
            )}
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-muted-foreground">
                  <tr>
                    <th className="py-1 pr-3">Feature</th>
                    <th className="py-1 pr-3">Value</th>
                    <th className="py-1">Contribution (bp)</th>
                  </tr>
                </thead>
                <tbody>
                  {genius.contributions.map((c) => (
                    <tr key={c.feature} className="border-t align-top">
                      <td className="py-1.5 pr-3 font-medium">{c.feature}</td>
                      <td className="py-1.5 pr-3 tabular-nums">{c.value}</td>
                      <td className="py-1.5 tabular-nums">
                        {c.contributionBp > 0 ? "+" : ""}
                        {c.contributionBp}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {/* Reaction model v0 (experimental) */}
      <section className="rounded-lg border p-4">
        <h3 className="text-sm font-semibold">Reaction model v0 (experimental)</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Direction-only model: P(next-day move follows the surprise) by surprise sign × regime
          stance at release, shrunk toward the overall base rate. Walk-forward scored against
          always-follow-the-surprise and unconditional baselines below — if it doesn’t beat
          them, the baselines are the honest read. Not wired into the gate.
        </p>
        {!reactionModel || reactionModel.obsN === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">
            Not enough measured history yet (needs stored consensus surprises with priors + bars).
          </p>
        ) : (
          <>
            <p className="mt-2 text-sm">
              Walk-forward over {reactionModel.score.n} releases: model{" "}
              <span className="font-medium">{reactionModel.score.modelHitPct ?? "—"}%</span> vs
              always-follow {reactionModel.score.followHitPct ?? "—"}% vs unconditional{" "}
              {reactionModel.score.unconditionalHitPct ?? "—"}% (observed {reactionModel.obsN}).
            </p>
            {reactionModel.longHistory && reactionModel.longHistory.obsN > 0 ? (
              <p className="mt-1 text-xs text-muted-foreground">
                Long-history proxy check (2010+, FRED prints vs trailing-mean expectation, Yahoo
                daily closes; approximate scheduled release times): model{" "}
                {reactionModel.longHistory.score.modelHitPct ?? "—"}% vs always-follow{" "}
                {reactionModel.longHistory.score.followHitPct ?? "—"}% vs unconditional{" "}
                {reactionModel.longHistory.score.unconditionalHitPct ?? "—"}% over{" "}
                {reactionModel.longHistory.obsN} observations.
              </p>
            ) : null}
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-muted-foreground">
                  <tr>
                    <th className="py-1 pr-3">Regime stance</th>
                    <th className="py-1 pr-3">Surprise</th>
                    <th className="py-1 pr-3">Releases</th>
                    <th className="py-1 pr-3">Followed (raw)</th>
                    <th className="py-1">Followed (shrunk)</th>
                  </tr>
                </thead>
                <tbody>
                  {reactionModel.buckets.slice(0, 14).map((b) => (
                    <tr key={b.key} className="border-t align-top">
                      <td className="py-1.5 pr-3 font-medium">{b.stance}</td>
                      <td className="py-1.5 pr-3">{b.sign > 0 ? "hot" : "cold"}</td>
                      <td className="py-1.5 pr-3 tabular-nums">{b.n}</td>
                      <td className="py-1.5 pr-3 tabular-nums">{b.hits}</td>
                      <td className="py-1.5 tabular-nums">
                        {Math.round(b.hitRateShrunk * 100)}%
                        {b.ciLo != null && b.ciHi != null ? (
                          <span className="text-muted-foreground"> (95% CI {Math.round(b.ciLo * 100)}–{Math.round(b.ciHi * 100)}%)</span>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {/* Implications report: scored calls by currency × event */}
      <section className="rounded-lg border p-4">
        <h3 className="text-sm font-semibold">Implications report (scored calls)</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Every scored event call grouped by currency × event: did the gate’s direction call
          right, and how wide is the uncertainty? Wide intervals on small groups mean “not
          decided yet”, whatever the point estimate says.
        </p>
        {!implications || implications.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">No scored calls stored yet.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="py-1 pr-3">Currency</th>
                  <th className="py-1 pr-3">Event</th>
                  <th className="py-1 pr-3">Scored calls</th>
                  <th className="py-1 pr-3">Right</th>
                  <th className="py-1">Hit rate (95% CI)</th>
                </tr>
              </thead>
              <tbody>
                {implications.slice(0, 20).map((g) => (
                  <tr key={`${g.currency}|${g.eventCode}`} className="border-t align-top">
                    <td className="py-1.5 pr-3 font-medium">{g.currency}</td>
                    <td className="py-1.5 pr-3">{prettyEventCode(g.eventCode)}</td>
                    <td className="py-1.5 pr-3 tabular-nums">{g.n}</td>
                    <td className="py-1.5 pr-3 tabular-nums">{g.hits}</td>
                    <td className="py-1.5 tabular-nums">
                      {g.hitRatePct ?? "—"}%
                      {g.ciLoPct != null && g.ciHiPct != null ? (
                        <span className="text-muted-foreground"> ({g.ciLoPct}–{g.ciHiPct}%)</span>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Alignment check: do data / yields / price agree? */}
      <section className="rounded-lg border p-4">
        <h3 className="text-sm font-semibold">Alignment check</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          The relative-value lean proposed per pair, scored against three independent ticks:
          surprise spread (data), 20-day change in the 2Y gap (yields), and direction-state lean
          (price). 3/3 = clear, 2/3 = reduced, otherwise stand aside. Missing evidence never
          counts as agreement, and the weakest link is named on every row.
        </p>
        {!alignment || alignment.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">Alignment check unavailable right now.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="py-1 pr-3">Pair</th>
                  <th className="py-1 pr-3">Proposed</th>
                  <th className="py-1 pr-3">Data</th>
                  <th className="py-1 pr-3">Yields</th>
                  <th className="py-1 pr-3">Price</th>
                  <th className="py-1 pr-3">Verdict</th>
                  <th className="py-1">Weakest link</th>
                </tr>
              </thead>
              <tbody>
                {alignment
                  .filter((r) => r.direction !== "none")
                  .slice(0, 28)
                  .map((r) => (
                    <tr key={r.pair} className="border-t align-top">
                      <td className="py-1.5 pr-3 font-medium">{r.pair}</td>
                      <td className="py-1.5 pr-3">{r.direction}</td>
                      {r.ticks.map((t) => (
                        <td key={t.name} className="py-1.5 pr-3 tabular-nums">
                          <span className={t.ok === true ? "text-[var(--green)]" : t.ok === false ? "text-[var(--red)]" : "text-muted-foreground"}>
                            {t.ok === true ? "✓" : t.ok === false ? "✗" : "—"}
                          </span>{" "}
                          <span className="text-muted-foreground">{t.detail}</span>
                        </td>
                      ))}
                      <td className="py-1.5 pr-3 font-medium capitalize">{r.verdict}</td>
                      <td className="py-1.5 text-muted-foreground">{r.weakestLink}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Analogues: similar past setups */}
      <section className="rounded-lg border p-4">
        <h3 className="text-sm font-semibold">Similar past setups</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          The stored snapshots most similar to today (VIX, S&amp;P momentum, credit spreads, risk-off odds) —
          and what each pair actually did in the 5 and 10 trading days after them.
        </p>
        {!analogues || analogues.analogues.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">
            {analogues?.note ?? "Analogues unavailable."}
          </p>
        ) : (
          <>
            <p className="mt-2 text-xs text-muted-foreground">
              Typical outcome across these {analogues.analogues.length} setups —{" "}
              {Object.entries(analogues.medians)
                .map(([pair, m]) => `${pair}: ${fmtPct(m.d5)} in 5 days, ${fmtPct(m.d10)} in 10`)
                .join(" · ")}
            </p>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-muted-foreground">
                  <tr>
                    <th className="py-1 pr-3">Date</th>
                    <th className="py-1 pr-3">Regime then</th>
                    <th className="py-1 pr-3">Similarity</th>
                    <th className="py-1 pr-3">EURUSD · 5d / 10d</th>
                    <th className="py-1 pr-3">GBPUSD · 5d / 10d</th>
                    <th className="py-1 pr-3">AUDCHF · 5d / 10d</th>
                    <th className="py-1">JP225 · 5d / 10d</th>
                  </tr>
                </thead>
                <tbody>
                  {analogues.analogues.map((a) => (
                    <tr key={a.atMs} className="border-t">
                      <td className="py-1.5 pr-3 whitespace-nowrap">{new Date(a.atMs).toISOString().slice(0, 10)}</td>
                      <td className="py-1.5 pr-3 capitalize">{a.regimeLabel ?? "—"}</td>
                      <td className="py-1.5 pr-3 tabular-nums">{a.distance.toFixed(2)}</td>
                      {(["EURUSD", "GBPUSD", "AUDCHF", "JP225"] as const).map((pair) => (
                        <td key={pair} className="py-1.5 pr-3 tabular-nums">
                          {fmtPct(a.forward[pair]?.d5)} / {fmtPct(a.forward[pair]?.d10)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-[11px] text-muted-foreground">{analogues.note}</p>
          </>
        )}
      </section>

      {/* Event risk windows */}
      <section className="rounded-lg border p-4">
        <h3 className="text-sm font-semibold">Event risk windows (UTC)</h3>
        {gate.event_risk_windows_utc.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">No high-impact event windows in the next 24 hours.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="py-1 pr-3">Currency</th>
                  <th className="py-1 pr-3">Event</th>
                  <th className="py-1 pr-3">Releases</th>
                  <th className="py-1 pr-3">Importance class</th>
                  <th className="py-1 pr-3">Typical move after (1 day / 1 week)</th>
                  <th className="py-1">Digest</th>
                </tr>
              </thead>
              <tbody>
                {windowsSorted.map((w, i) => (
                  <tr key={`${w.currency}-${w.event}-${i}`} className="border-t align-top">
                    <td className="py-1.5 pr-3 font-medium">{w.currency}</td>
                    <td className="py-1.5 pr-3">{w.event}</td>
                    <td className="py-1.5 pr-3">
                      {fmtUtc(w.start_utc)}
                      <span className="ml-1 text-muted-foreground">({fmtLagos(w.start_utc)} Lagos · {fmtCountdown(w.start_utc, nowMs)})</span>
                    </td>
                    <td className="py-1.5 pr-3">
                      {prettyTier(w.tier)}
                      <span className="ml-1 text-[10px] text-muted-foreground">
                        {w.tier_source === "measured" ? "from past reactions" : "from event name"}
                      </span>
                    </td>
                    <td className="py-1.5 pr-3 tabular-nums">
                      {fmtPct(w.drift_1d_pct)} / {fmtPct(w.drift_5d_pct)}
                      {w.drift_n ? (
                        <span className="ml-1 text-[10px] text-muted-foreground">({w.drift_n} past releases)</span>
                      ) : null}
                    </td>
                    <td className="py-1.5">{w.digest_state}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Measured drift per pair (current window) */}
      <section className="rounded-lg border p-4">
        <h3 className="text-sm font-semibold">Measured drift — current window</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          How each pair usually moved after release day, from logged reactions — not event names.
        </p>
        {Object.keys(gate.pair_drift_scores ?? {}).length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">
            No measured reaction for the events in the current window. The full store is below.
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="py-1 pr-3">Pair</th>
                  <th className="py-1 pr-3">Strongest class</th>
                  <th className="py-1 pr-3">Next day</th>
                  <th className="py-1 pr-3">After a week</th>
                  <th className="py-1 pr-3">Past releases</th>
                  <th className="py-1">Events</th>
                </tr>
              </thead>
              <tbody>
                {Object.values(gate.pair_drift_scores ?? {}).map((s) => (
                  <tr key={s.pair} className="border-t">
                    <td className="py-1.5 pr-3 font-medium">{s.pair}</td>
                    <td className="py-1.5 pr-3">{prettyTier(s.tier)}</td>
                    <td className="py-1.5 pr-3 tabular-nums">{fmtPct(s.drift_1d_pct)}</td>
                    <td className="py-1.5 pr-3 tabular-nums">{fmtPct(s.drift_5d_pct)}</td>
                    <td className="py-1.5 pr-3">{s.n}</td>
                    <td className="py-1.5 text-muted-foreground">{s.events.map(prettyEventCode).join(", ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Direction states */}
      <section className="rounded-lg border p-4">
        <h3 className="text-sm font-semibold">Direction states — why each currency leans the way it does</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Updated only by direction-setting prints (rate decisions, CPI, jobs). A lean is context, not a trade signal.
        </p>
        {states.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">No direction state set yet.</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {states.map(([ccy, st]) => (
              <li key={ccy} className="flex flex-wrap items-baseline gap-2 text-sm">
                <span className="font-medium">{ccy}</span>
                <span className={`rounded-md border px-1.5 py-px text-xs font-medium capitalize ${stanceClass[st.stance] ?? stanceClass.neutral}`}>
                  {st.stance}
                </span>
                <span className="text-muted-foreground">{prettyEvidence(st.evidence)}</span>
              </li>
            ))}
          </ul>
        )}
        <form onSubmit={(e) => void saveState(e)} className="mt-4 flex flex-wrap items-end gap-2 border-t pt-3">
          <label className="text-xs text-muted-foreground">
            Currency
            <select
              value={stateCcy}
              onChange={(e) => setStateCcy(e.target.value)}
              className="ml-1 rounded-md border bg-transparent px-1.5 py-1 text-xs text-foreground"
            >
              {["USD", "EUR", "GBP", "JPY", "AUD", "CHF", "CAD", "NZD"].map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </label>
          <label className="text-xs text-muted-foreground">
            Stance
            <select
              value={stateStance}
              onChange={(e) => setStateStance(e.target.value)}
              className="ml-1 rounded-md border bg-transparent px-1.5 py-1 text-xs text-foreground"
            >
              {["hawkish", "neutral", "dovish"].map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </label>
          <label className="min-w-[180px] flex-1 text-xs text-muted-foreground">
            Evidence
            <input
              value={stateEvidence}
              onChange={(e) => setStateEvidence(e.target.value)}
              placeholder="For example: FOMC statement, 18 Dec"
              className="ml-1 w-full rounded-md border bg-transparent px-1.5 py-1 text-xs text-foreground"
            />
          </label>
          <button
            type="submit"
            disabled={savingState}
            className="rounded-md border px-2 py-1 text-xs disabled:opacity-50"
          >
            {savingState ? "Saving..." : "Set state"}
          </button>
        </form>
        {stateMsg && (
          <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">{stateMsg}</p>
        )}
      </section>

      {/* All stored measured reactions */}
      <section className="rounded-lg border p-4">
        <h3 className="text-sm font-semibold">All stored measured reactions</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          How each pair usually moved after past releases of each event, at four horizons:
          first hour (from blackout end; only where intraday bars exist), next day, after a
          week, and after about a month (21 trading days). These are measured averages over
          past releases — not forecasts. Blank cells mean not measured (e.g. events younger
          than 21 trading days have no month cell; pairs without intraday bars have no
          first-hour cell). “Real forecast” rows are measured against forecasts logged before
          the release; “Proxy estimate” rows against the average of recent prints. The two
          are never mixed. A cell marked “thin” rests on fewer than 5 past releases — read
          the move, but do not trust it.
        </p>
        {!allReactions || allReactions.total === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">
            No stored reactions yet. The daily job fills this table once logged
            events have actuals and bars behind them.
            {allReactions?.error ? (
              <span className="text-red-600 dark:text-red-400"> ({allReactions.error})</span>
            ) : null}
          </p>
        ) : (
          <div className="mt-3 space-y-4">
            {allReactions.groups.map((g) => (
              <div key={`${g.eventCode}|${g.surpriseKind}`}>
                <div className="text-sm font-medium">
                  {prettyEventCode(g.eventCode)}{" "}
                  <span
                    className={`ml-1 rounded border px-1.5 py-px text-[10px] font-medium ${
                      g.surpriseKind === "proxy"
                        ? "border-amber-500/60 text-amber-600 dark:text-amber-400"
                        : "border-emerald-500/60 text-emerald-700 dark:text-emerald-400"
                    }`}
                  >
                    {prettyKind(g.surpriseKind)}
                  </span>
                </div>
                <div className="mt-1 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="text-muted-foreground">
                      <tr>
                        <th className="py-1 pr-3">Pair</th>
                        <th className="py-1 pr-3">Importance class</th>
                        <th className="py-1 pr-3">First hour</th>
                        <th className="py-1 pr-3">Next day</th>
                        <th className="py-1 pr-3">After a week</th>
                        <th className="py-1 pr-3">After ~a month</th>
                        <th className="py-1 pr-3">Typical path</th>
                        <th className="py-1 pr-3">Moved same way</th>
                        <th className="py-1">Past releases · confidence</th>
                      </tr>
                    </thead>
                    <tbody>
                      {g.rows.map((r) => (
                        <tr key={`${g.eventCode}|${g.surpriseKind}|${r.pair}`} className="border-t">
                          <td className="py-1.5 pr-3 font-medium">{r.pair}</td>
                          <td className="py-1.5 pr-3">{prettyTier(r.tier)}</td>
                          <td className="py-1.5 pr-3 tabular-nums">
                            {fmtPct(r.drift1hPct)}
                            {r.drift1hPct != null && r.n1h != null ? (
                              <span className="text-muted-foreground">
                                {" "}(n={r.n1h}
                                {horizonSampleTrust(r.n1h) === "thin" ? ", thin" : ""})
                              </span>
                            ) : null}
                          </td>
                          <td className="py-1.5 pr-3 tabular-nums">{fmtPct(r.drift1dPct)}</td>
                          <td className="py-1.5 pr-3 tabular-nums">{fmtPct(r.drift5dPct)}</td>
                          <td className="py-1.5 pr-3 tabular-nums">
                            {fmtPct(r.drift21dPct)}
                            {r.drift21dPct != null && r.n21d != null ? (
                              <span className="text-muted-foreground">
                                {" "}(n={r.n21d}
                                {horizonSampleTrust(r.n21d) === "thin" ? ", thin" : ""})
                              </span>
                            ) : null}
                          </td>
                          <td className="py-1.5 pr-3 text-muted-foreground">
                            {classifyReactionPath(r.drift1hPct, r.drift1dPct, r.drift5dPct, r.drift21dPct)}
                          </td>
                          <td className="py-1.5 pr-3 tabular-nums">
                            {r.signConsistency != null ? (
                              <span
                                className={
                                  horizonSampleTrust(r.n) === "thin" ? "text-muted-foreground" : undefined
                                }
                              >
                                {Math.round(r.signConsistency * 100)}% of the time (1d)
                              </span>
                            ) : (
                              "—"
                            )}
                            {r.signConsistency21d != null && r.n21d != null ? (
                              <div
                                className={
                                  horizonSampleTrust(r.n21d) === "thin" ? "text-muted-foreground" : undefined
                                }
                              >
                                {Math.round(r.signConsistency21d * 100)}% of the time (21d)
                                {horizonSampleTrust(r.n21d) === "thin" ? " · thin" : ""}
                              </div>
                            ) : null}
                          </td>
                          <td className="py-1.5 tabular-nums">
                            {r.n} ({r.confidence})
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Recent notes and alerts */}
      <section className="rounded-lg border p-4">
        <h3 className="text-sm font-semibold">Advisor notes and alerts</h3>
        <p className="mt-1 text-xs text-muted-foreground">Everything the system sent, newest first — including data gaps.</p>
        {alerts.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">
            No notes or alerts yet. The daily and weekly jobs write them here.
          </p>
        ) : (
          <ul className="mt-3 space-y-3">
            {alerts.map((a) => (
              <li key={a.id} className="rounded-md border p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="text-sm font-medium">{a.title}</span>
                  <span className="text-[11px] text-muted-foreground">{fmtUtc(a.createdAt)}</span>
                </div>
                <div className="mt-1 text-[11px] text-muted-foreground">{prettyAlertKind(a.kind)}</div>
                <pre className="mt-2 whitespace-pre-wrap text-xs [font-family:inherit]">{a.message}</pre>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Admin maintenance (one-off jobs, admin-only) */}
      <section className="rounded-lg border p-4">
        <h3 className="text-sm font-semibold">Admin maintenance</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          One-off jobs that normally run themselves on schedule — run them by hand here when you want
          immediate results. Admin sign-in required; all three are safe to re-run.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            onClick={() => void runAdminAction("retag")}
            disabled={adminBusy !== null}
            className="rounded-md border px-2 py-1 text-xs disabled:opacity-50"
            title="Tag stored EUR/GBP/JPY proxy rows as unverified-date (FRED load date, not release date)"
          >
            {adminBusy === "retag" ? "Quarantining…" : "Quarantine unverified proxy rows"}
          </button>
          <button
            onClick={() => void runAdminAction("fred-proxy")}
            disabled={adminBusy !== null}
            className="rounded-md border px-2 py-1 text-xs disabled:opacity-50"
            title="Sync US FRED proxy events (rolling-mean expectations from first-release prints)"
          >
            {adminBusy === "fred-proxy" ? "Syncing FRED (can take a minute)…" : "Sync FRED proxy events now"}
          </button>
          <button
            onClick={() => void runAdminAction("direction-backfill")}
            disabled={adminBusy !== null}
            className="rounded-md border px-2 py-1 text-xs disabled:opacity-50"
            title="Replay stored release prints into per-currency direction states"
          >
            {adminBusy === "direction-backfill" ? "Replaying…" : "Rebuild direction states now"}
          </button>
        </div>
        {adminMsg && (
          <p className="mt-2 text-xs text-muted-foreground">{adminMsg}</p>
        )}
      </section>
    </div>
  );
}
