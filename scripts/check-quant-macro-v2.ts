// Checks for the Quant Macro v2 changes: real intermarket correlations,
// regime UNKNOWN on missing data, composite-v2 pillar scores, auction
// acceptance, pair-state gating, de-overlapped/cost-adjusted backtest stats,
// publication-lag helpers, pre-trade branches, central-bank honesty, and
// data-source labelling.
// Run: bun run scripts/check-quant-macro-v2.ts

import { alignedCorrelation, returnsByDate } from "../src/lib/quant-macro/intermarket";
import { computeRegime } from "../src/lib/quant-macro/regime";
import {
  buildComposite,
  scoreGrowthPillar,
  scoreInflationPillar,
  scoreMonetaryPillar,
} from "../src/lib/quant-macro/composite";
import { evaluateAuctionAcceptance } from "../src/lib/quant-macro/auction-acceptance";
import { readPairState } from "../src/lib/quant-macro/pair-state";
import {
  BACKTEST_ROUND_TRIP_COST_RETURN,
  computeStats,
  deoverlapStrategyReturns,
  FRED_PUBLICATION_LAG_DAYS,
  shiftIsoDate,
  swapDiffDailyFromRates,
} from "../src/lib/quant-macro/backtest-helpers";
import {
  firstReleaseSeries,
  vintageValueAsOf,
  type VintageObservation,
} from "../src/lib/quant-macro/fred-vintage";
import {
  expectedChange3m,
  frontSofrContracts,
  impliedRatesFromFutures,
} from "../src/lib/quant-macro/implied-path";
import {
  buildVolumeProfile,
  futuresProfileRead,
  futuresTickerForPair,
} from "../src/lib/quant-macro/volume-profile";
import {
  buildReleaseBranches,
  classifyRelease,
  hotterIsWeaker,
} from "../src/lib/quant-macro/pre-trade-sheet";
import { buildCentralBanks } from "../src/lib/quant-macro/central-banks";
import { normalizeMacroDataSource } from "../src/lib/quant-macro/data-source";
import { buildGuidedThesis } from "../src/lib/quant-macro/guided-thesis";
import { aggregateTrackRecord, capConfidenceByTrackRecord, scoreGuidedCall, shadowEquityCurve } from "../src/lib/quant-macro/guided-outcome";
import { computeMacroFundamentals } from "../src/lib/quant-macro/composite";
import { classifyRegime, fitMarkov2State } from "../src/lib/fractal/markov";
import { getV8Catalog } from "../src/lib/fractal/v8-gallery";
import { getV2YearRoundCatalog } from "../src/lib/fractal/v2-year-round-gallery";
import {
  DIAGNOSTIC_QUESTIONS,
  MODULE_CHECKS,
  buildFinalAssessment,
  diagnosticLevelFor,
  overallPercent,
} from "../src/data/socratic-study";
import { STUDY_MODULES } from "../src/data/macro-study-guide";

import { decideStateChange, classifyEvent, pairDirectionStates, type DirectionState } from "../src/lib/quant-macro/direction-state";
import { buildGateJson } from "../src/lib/quant-macro/gate";
import { buildEventNote } from "../src/lib/quant-macro/advisor-note";
import {
  PROXY_SERIES,
  printsFromFirstRelease,
  rollingMeanForecasts,
} from "../src/lib/quant-macro/fred-proxy-backfill";
import { scoreTradesAgainstGate, currenciesForSymbol } from "../src/lib/quant-macro/gate-trade-score";
import { isWeekendMarketClosed, liquidityFlags } from "../src/lib/quant-macro/liquidity-calendar";
import { computeKindSeparatedSurprises } from "../src/lib/quant-macro/direction-state-backfill";
import { computeSurpriseIndices, chunkText, renderExplainer, classifyDollarSmile, leadingEdgeAgreement } from "../src/lib/quant-macro/macro-explainer";
import { computeSurpriseMomentumIndex, scoreSurpriseEvent, type SurpriseIndexEvent } from "../src/lib/quant-macro/surprise-index";
import { detectUnitMismatch } from "../src/lib/quant-macro/unit-mismatch";
import { pearson, alignDailySeries, TRACKED_PAIRS } from "../src/lib/quant-macro/driver-attribution";
import { FX_PAIRS, G8_CURRENCIES, isFxPair, splitPair as splitFxPair } from "../src/lib/quant-macro/fx-universe";
import { MAJOR_PAIRS } from "../src/lib/quant-macro/constants";
import { REACTION_PAIRS } from "../src/lib/quant-macro/event-reactions";
import { getPairDrivers } from "../src/lib/quant-macro/pair-drivers";
import { measureReaction, type Bar as ReactionBar } from "../src/lib/quant-macro/reaction-study-v2";
import { latestNowcast } from "../src/lib/quant-macro/nowcast-growth";
import { parseWorldBankResponses, WB_INDICATORS } from "../src/lib/quant-macro/world-bank";
import { getOfficialMacroReport } from "../src/lib/quant-macro/official-projections";
import { classifyRegimeSuite } from "../src/lib/quant-macro/regime-suite";
import { parseBoeSpotShortEnd, spotAtTenor, impliedChangesBp } from "../src/lib/quant-macro/boe-ois";
import { shouldArchiveForecast } from "../src/lib/quant-macro/event-store";
import { parseUkNowcast } from "../src/lib/quant-macro/uk-nowcast";
import { decomposeYield } from "../src/lib/quant-macro/term-premium";
import { inflationPace, frontEndRegime } from "../src/lib/quant-macro/rates-regime";
import { correlationShiftRead } from "../src/lib/quant-macro/reflexivity";
import { classifyReactionPath, horizonSampleTrust, MIN_TRUSTED_N } from "../src/lib/quant-macro/reaction-scores";
import { classifyCurveRegime, curveRegimeRow } from "../src/lib/quant-macro/curve-regimes";
import { splitYieldChange } from "../src/lib/quant-macro/term-premium";
import { classifyInflationDriver } from "../src/lib/quant-macro/inflation-split";
import { parseBoeRealSpot } from "../src/lib/quant-macro/uk-real";
import { carryToVol, realizedVolPct } from "../src/lib/quant-macro/relative-value";
import { ridgeFit, ridgePredict, walkForward, buildMonthlyRows, trainTestSplit, tuneOnTrain, fitScaler, fitRidgeScaled, RIDGE_LAMBDA_GRID, PREDICTION_SHRINK_GRID, GENIUS_OBSERVATION_START, HOLDOUT_TRAIN_END, type MonthlyRow } from "../src/lib/quant-macro/genius-model";
import { surpriseSignOf, fitBuckets, walkForwardReaction, bucketKey, surprisesFromPrints, forwardReturnPct, buildLongHistoryObs, type ReactionObs } from "../src/lib/quant-macro/reaction-model";
import { wilsonInterval } from "../src/lib/quant-macro/reaction-scores";
import { zonedTimeToUtc, nextScheduledReleases } from "../src/lib/quant-macro/release-times";
import { buildImplicationsReport } from "../src/lib/quant-macro/implications-report";
import { parseEcbLatest } from "../src/lib/quant-macro/ecb-curve";
import { buildAlignment } from "../src/lib/quant-macro/alignment";
import { buildRelativeValue } from "../src/lib/quant-macro/relative-value";
import {
  MIN_REGRESSION_N,
  buildUsdFactor,
  buildUsdFactorSeries,
  dailyReturnsPct,
  regressOnUsd,
  usdLegReturn,
  type PairSeries,
} from "../src/lib/quant-macro/usd-factor";
import { computeCurrencyStrengthFromMoves } from "../src/lib/quant-macro/currency-strength";
import { buildEventResultNote } from "../src/lib/quant-macro/event-result-note";
import { eventResultsDue } from "../src/lib/quant-macro/weekly-rhythm";
import { featureDistance, rankAnalogues, forwardReturns, median, type AnalogueFeatures } from "../src/lib/quant-macro/analogues";
import { compareCalendars } from "../src/lib/quant-macro/calendar-secondary";
import {
  percentileOfLatest,
  buildDifferentialPercentiles,
  type Pt,
} from "../src/lib/quant-macro/spread-percentiles";
import {
  scenarioRows,
  asymmetryVerdict,
  asymmetrySentence,
  parseMeetingHint,
  monthsUntil,
} from "../src/lib/quant-macro/meeting-asymmetry";
import { buildRealYieldMonitor } from "../src/lib/quant-macro/real-yields-market";
import {
  classifyRelationship,
  buildRelationshipRow,
  RELATIONSHIPS,
} from "../src/lib/quant-macro/relationship-monitor";
import {
  rollingChangeSeries,
  buildImpulseLeg,
  impulseIndex,
} from "../src/lib/quant-macro/financial-conditions";
import {
  parseSpeakerFromTitle,
  classifyKindFromUrl,
  extractTextFromHtml,
  clampScore,
  clampConfidence,
} from "../src/lib/quant-macro/cb-commentary";

let failures = 0;
function check(name: string, cond: boolean, detail = "") {
  if (cond) {
    console.log(`ok   ${name}`);
  } else {
    failures++;
    console.error(`FAIL ${name} ${detail}`);
  }
}
function approx(a: number, b: number, eps = 1e-9) {
  return Math.abs(a - b) <= eps;
}

function candleSeries(closes: number[]) {
  const t0 = Date.UTC(2026, 0, 1) / 1000;
  return closes.map((close, i) => ({
    timestamp: t0 + i * 86400,
    open: close,
    high: close,
    low: close,
    close,
    volume: 0,
  }));
}

async function main() {
  // 1. Real Pearson correlation via aligned returns.
  const assetCloses: number[] = [];
  const ccyCloses: number[] = [];
  let a = 100;
  let c = 100;
  for (let i = 0; i < 40; i++) {
    assetCloses.push(a);
    ccyCloses.push(c);
    const step = i % 2 === 0 ? 1.01 : 0.99;
    a *= step;
    c *= step; // identical returns => corr should be 1
  }
  const corr1 = alignedCorrelation(returnsByDate(candleSeries(assetCloses)), returnsByDate(candleSeries(ccyCloses)));
  check("intermarket corr = 1 for identical returns", approx(corr1.corr, 1, 1e-9) && corr1.n >= 15, JSON.stringify(corr1));

  const invCloses = (() => {
    let v = 100;
    const out: number[] = [];
    for (let i = 0; i < 40; i++) {
      out.push(v);
      v *= i % 2 === 0 ? 0.99 : 1.01;
    }
    return out;
  })();
  const corrNeg = alignedCorrelation(returnsByDate(candleSeries(assetCloses)), returnsByDate(candleSeries(invCloses)));
  check("intermarket corr = -1 for inverse returns", approx(corrNeg.corr, -1, 1e-6), JSON.stringify(corrNeg));

  const corrFew = alignedCorrelation(returnsByDate(candleSeries([100, 101, 102])), returnsByDate(candleSeries([100, 101, 102])));
  check("intermarket corr unscored on <15 pairs", corrFew.corr === 0 && corrFew.n < 15, JSON.stringify(corrFew));

  // 2. Regime: missing HY data (no FRED key) must read UNKNOWN, never RISK_ON.
  const regime = await computeRegime({} as never);
  check("regime UNKNOWN when HY missing", regime.regime_label === "UNKNOWN" && regime.data_complete === false, JSON.stringify(regime));

  // 3. Composite v2 pillars.
  check("monetary blend path+real", approx(scoreMonetaryPillar(0.25, 1.5), 0.5));
  check("monetary path only when no CPI", approx(scoreMonetaryPillar(-0.5, null), -1));
  check("inflation neutral at 2% flat", approx(scoreInflationPillar(2, 0), 0));
  check("inflation level+momentum", approx(scoreInflationPillar(4, 1.5), 0.75));
  check("inflation missing -> 0", approx(scoreInflationPillar(undefined, undefined), 0));
  check("growth blend renorm", approx(scoreGrowthPillar(3, 0, 0), 0.4));
  check("growth unemp inverted", approx(scoreGrowthPillar(undefined, undefined, 1), -1));
  const { composite, attribution } = buildComposite(
    { USD: 0.5 }, { USD: 0.5 }, { USD: 0.5 }, { USD: 0.5 }, { USD: 0.5 },
  );
  const attrSum = Object.values(attribution.USD ?? {}).reduce((s, v) => s + (v as number), 0);
  check("composite = sum of attribution", approx(composite.USD!, Math.round(attrSum * 1000) / 1000, 0.002), `${composite.USD} vs ${attrSum}`);

  // 4. Auction acceptance (daily-close proxy).
  const flat = candleSeries(Array(25).fill(100));
  const accepted = evaluateAuctionAcceptance([...flat, ...candleSeries([101, 102]).map((c, i) => ({ ...c, timestamp: flat.at(-1)!.timestamp + (i + 1) * 86400 }))], "Long");
  check("auction accepted after 2 closes beyond", accepted.state === "imbalance" && accepted.direction_bias === "with", JSON.stringify(accepted));
  const failedCandles = [...flat.slice(0, 24), ...candleSeries([101, 99.5]).map((c, i) => ({ ...c, timestamp: flat.at(-1)!.timestamp + (i - 1) * 86400 }))];
  const failed = evaluateAuctionAcceptance(failedCandles, "Long");
  check("auction failed push rejected", failed.state === "failed" && failed.direction_bias === "against", JSON.stringify(failed));
  const balanced = evaluateAuctionAcceptance(flat, "Long");
  check("auction balance inside range", balanced.state === "balance" && balanced.direction_bias === "neutral", JSON.stringify(balanced));

  // 5. Pair-state gating by auction verdict.
  const cont = (bias: "with" | "against" | "neutral") =>
    readPairState({ direction: "Long", gapPoints: 30, trend20dPct: 2, flowScore: 0, auction: { state: "x", direction_bias: bias, reason: "test" } }).action;
  check("pair-state: acceptance promotes to Trade", cont("with") === "Trade");
  check("pair-state: rejection forces Wait", cont("against") === "Wait");
  check("pair-state: no auction verdict unchanged", cont("neutral") === "Half size");

  // 6. Backtest de-overlap + costs + annualisation.
  const signal = Array(500).fill(1);
  const pxRets = Array.from({ length: 500 }, (_, i) => (i % 7 === 0 ? 0.002 : -0.0005));
  const deover = deoverlapStrategyReturns(signal, pxRets, 5, 50);
  check("deoverlap samples every holdDays-th", deover.indices.every((v, i) => i === 0 || v - deover.indices[i - 1]! >= 5) && deover.returns.length >= 50, `n=${deover.returns.length}`);
  check("deoverlap deducts round-trip cost", deover.returns.every((r) => r <= 0.01) && BACKTEST_ROUND_TRIP_COST_RETURN > 0);
  const altRets = Array.from({ length: 400 }, (_, i) => (i % 2 === 0 ? 0.01 : -0.005));
  const sDaily = computeStats(altRets);
  const sHold = computeStats(altRets, { periodsPerYear: 252 / 5 });
  check(
    "computeStats annualisation scales by periodsPerYear",
    !!sDaily && !!sHold && approx(sDaily.sharpe / sHold.sharpe, Math.sqrt(5), 0.01),
    `${sDaily?.sharpe} vs ${sHold?.sharpe}`,
  );
  check("FRED lag map covers CPI/GDP", FRED_PUBLICATION_LAG_DAYS.cpi! >= 14 && FRED_PUBLICATION_LAG_DAYS.gdp! >= 28);
  check("shiftIsoDate adds days", shiftIsoDate("2026-01-01", 20) === "2026-01-21");

  // 7. Pre-trade branches.
  const cpiBranches = buildReleaseBranches({ currency: "USD", event: "CPI m/m", forecast: "0.3%" });
  check("branches: 3 scenarios", cpiBranches.length === 3 && cpiBranches[0]!.scenario.includes("Hotter"));
  check("classify CPI as inflation", classifyRelease("CPI m/m") === "inflation");
  check("claims are inverse-hotter", classifyRelease("Initial Jobless Claims") === "jobs" && hotterIsWeaker("jobs", "Initial Jobless Claims") === true && hotterIsWeaker("jobs", "Nonfarm Payrolls") === false);

  // 8. Central-bank honesty.
  const liveSrc = { current_rate: "fred", policy_path_3m: "fred", cpi_yoy: "fred", unemp: "fred", unemp_chg_6m: "fred", gdp_yoy: "fred", yield10y: "fred" } as never;
  const banks = buildCentralBanks(
    { USD: { current_rate: 3.9, policy_path_3m: 0.25, cpi_yoy: 2.6, gdp_yoy: 2.0, unemp: 4.2, unemp_chg_6m: 0.1, yield10y: 4.3 } as never },
    { USD: liveSrc },
  );
  const usdBank = banks.find((b) => b.currency === "USD")!;
  check("central bank: live hawkish path scores HAWKISH", usdBank.bias === "HAWKISH", JSON.stringify(usdBank));
  check("central bank: data_live_pct=100, no fabricated confidence", usdBank.data_live_pct === 100 && usdBank.confidence === undefined && usdBank.sources === undefined);
  check("central bank: next meeting TBD (no hard-coded dates)", usdBank.next_meeting === "TBD");
  const deadBanks = buildCentralBanks({ USD: { current_rate: 3.9 } as never }, { USD: { current_rate: "fallback", policy_path_3m: "fallback" } as never });
  const deadUsd = deadBanks.find((b) => b.currency === "USD")!;
  check("central bank: non-live data scores NEUTRAL + n/a fields", deadUsd.bias === "NEUTRAL" && deadUsd.analysis!.includes("n/a"), JSON.stringify(deadUsd));

  // 9. Data-source labelling.
  check("source: snapshot stays snapshot", normalizeMacroDataSource("snapshot") === "snapshot");
  check("source: live stays live", normalizeMacroDataSource("live") === "live");
  check("source: unknown collapses to sample", normalizeMacroDataSource(undefined) === "sample");

  // 10. Swap accrual (free: policy-rate differential already loaded).
  const diffDaily = swapDiffDailyFromRates(Array(500).fill(5), Array(500).fill(1));
  check("swap diff = (5-1)/100/360 per day", approx(diffDaily[0]!, 4 / 100 / 360, 1e-12));
  const noSwap = deoverlapStrategyReturns(signal, pxRets, 5, 50);
  const withSwap = deoverlapStrategyReturns(signal, pxRets, 5, 50, BACKTEST_ROUND_TRIP_COST_RETURN, diffDaily);
  check(
    "swap accrual adds ~5 days of differential per sampled trade",
    approx(withSwap.returns[0]! - noSwap.returns[0]!, 5 * (4 / 100 / 360), 1e-9),
    `${withSwap.returns[0]} vs ${noSwap.returns[0]}`,
  );
  const negDiff = swapDiffDailyFromRates(Array(500).fill(1), Array(500).fill(5));
  const withNegSwap = deoverlapStrategyReturns(signal, pxRets, 5, 50, BACKTEST_ROUND_TRIP_COST_RETURN, negDiff);
  check("negative differential (paying swap) subtracts", withNegSwap.returns[0]! < noSwap.returns[0]! - 0.0004);

  // 11. Vintage FRED first-release construction (free ALFRED data).
  const vrows: VintageObservation[] = [
    { date: "2026-01-01", realtimeStart: "2026-02-15", realtimeEnd: "2026-03-14", value: 100 },
    { date: "2026-01-01", realtimeStart: "2026-03-15", realtimeEnd: "9999-12-31", value: 101 },
    { date: "2026-02-01", realtimeStart: "2026-03-12", realtimeEnd: "9999-12-31", value: 102 },
  ];
  const firstRel = firstReleaseSeries(vrows);
  check(
    "vintage: first-release dates + unrevised values",
    firstRel.length === 2 && firstRel[0]!.date === "2026-02-15" && firstRel[0]!.value === 100 && firstRel[1]!.value === 102,
    JSON.stringify(firstRel),
  );
  const asOfFeb = vintageValueAsOf(vrows, "2026-02-20");
  const asOfApr = vintageValueAsOf(vrows, "2026-04-01");
  check("vintage: as-of Feb knows only Jan first release", asOfFeb?.date === "2026-01-01" && asOfFeb?.value === 100, JSON.stringify(asOfFeb));
  check("vintage: as-of Apr knows revised Jan + Feb", asOfApr?.date === "2026-02-01" && asOfApr?.value === 102, JSON.stringify(asOfApr));

  // 12. Implied path proxy (free SOFR futures).
  check("SOFR front contracts mid-Dec", frontSofrContracts(new Date(2026, 11, 14), 3).join(",") === "SR3Z26.CME,SR3H27.CME,SR3M27.CME", frontSofrContracts(new Date(2026, 11, 14), 3).join(","));
  check("SOFR front rolls after mid-month", frontSofrContracts(new Date(2026, 11, 20), 2)[0] === "SR3H27.CME");
  check("implied rates = 100 - settlement", approx(impliedRatesFromFutures([96, 95.5])[1]!, 4.5));
  check("expected 3m change deferred-front", approx(expectedChange3m([4, 4.5])!, 0.5));
  check("monetary pillar with implied component", approx(scoreMonetaryPillar(0, 0, 0.5), 0.3));

  // 13. Futures volume profile (free Yahoo intraday bars).
  const profCandles = [
    ...Array.from({ length: 70 }, () => ({ close: 100, high: 100, low: 100, volume: 10 })),
    ...Array.from({ length: 15 }, () => ({ close: 90, high: 90, low: 90, volume: 1 })),
    ...Array.from({ length: 15 }, () => ({ close: 110, high: 110, low: 110, volume: 1 })),
  ];
  const profile = buildVolumeProfile(profCandles);
  check("profile POC near the volume centre", !!profile && profile.poc > 99 && profile.poc < 101 && profile.val <= 100 && profile.vah >= 100, JSON.stringify(profile));
  check("profile null without volume", buildVolumeProfile(profCandles.map((c) => ({ ...c, volume: 0 }))) === null);
  const bullCandles = [...profCandles, { close: 130, high: 130, low: 130, volume: 5 }];
  const readLong = futuresProfileRead(bullCandles, "Long", false, "6E=F");
  const readLongInv = futuresProfileRead(bullCandles, "Long", true, "6J=F");
  check("profile above value backs spot long (non-inverted)", readLong?.direction_bias === "with" && readLong.acceptance === "above value", JSON.stringify(readLong?.direction_bias));
  check("profile above value fights inverted pair long", readLongInv?.direction_bias === "against", JSON.stringify(readLongInv?.direction_bias));
  check("futures ticker map", futuresTickerForPair("EUR", "USD")?.ticker === "6E=F" && futuresTickerForPair("USD", "JPY")?.invert === true && futuresTickerForPair("EUR", "GBP") === null);

  // 14. Guided thesis builder (pseudo-Level-4): aligned evidence -> guided trade.
  const ind = (current: number) => ({ current, unit: "%" });
  const guidedSnapshot: Record<string, unknown> = {
    timestamp: "2026-12-14 10:00:00 UTC",
    _source: "live",
    regime: { regime_label: "RISK_ON", vix: 15, hy_oas: 3.5, spx_chg: 1, gold_chg: 0, data_complete: true },
    economic_data: {
      USD: { indicators: { "GDP Growth": ind(3), "CPI YoY": ind(3.5), "Policy Rate": ind(5), "10Y Yield": ind(4.5), Unemployment: ind(4) } },
      JPY: { indicators: { "GDP Growth": ind(0.5), "CPI YoY": ind(2), "Policy Rate": ind(0), "10Y Yield": ind(1), Unemployment: ind(2.5) } },
    },
    central_banks: [
      { currency: "USD", bias: "HAWKISH" },
      { currency: "JPY", bias: "DOVISH" },
    ],
    implied_path_usd: { expected_change_3m_pp: 0.25 },
    cot: {
      USD: { cot_score: 0.4, net_pct: 5, crowded: false },
      JPY: { cot_score: -0.3, net_pct: -5, crowded: false },
    },
    calendar: [{ date: "2026-12-15", time: "08:30", currency: "USD", event: "CPI m/m", importance: "high", forecast: "0.3%", previous: "0.2%", actual: "" }],
    data_quality: { fred_key_present: true, fred_currencies_live: 8 },
    best_pairs: [{
      pair: "Long USD/JPY",
      score_diff: 30,
      confidence: "Medium",
      ticket: {
        pair: "USD/JPY", direction: "Long", entry: 160, stop: 159, target: 162,
        risk_reward: 2, lots: 0.1, units: 10000, risk_usd: 100,
        invalidation: "Exit if price closes through 159.", expires: "2026-12-21",
        action: "Trade", state: "Continuation", auction_state: "imbalance", auction_reason: "accepted",
        futures_profile: { ticker: "6J=F", poc: 0.0062, vah: 0.0063, val: 0.0061, acceptance: "below value" },
      },
    }],
  };
  const guidedNow = new Date("2026-12-14T10:00:00");
  const guided = buildGuidedThesis(guidedSnapshot, { equity: 20000, riskPct: 0.5, riskUsd: 100 }, guidedNow);
  check("guided: aligned evidence -> guided_trade", guided.decision === "guided_trade" && guided.card?.pair === "USD/JPY", guided.headline);
  check("guided: confidence High on 7/7 links", guided.confidence === "High" && guided.links.length === 7 && guided.links.every((l) => l.verdict === "supports"), JSON.stringify(guided.links.map((l) => l.verdict)));
  check("guided: all gates pass", guided.gates.every((g) => g.passed), JSON.stringify(guided.gates.filter((g) => !g.passed)));
  check("guided: card sizing from journal settings", guided.card?.size.riskUsd === 100 && guided.card?.size.lots === 0.1, JSON.stringify(guided.card?.size));
  check("guided: sunday checklist has 5 MacroTrench items", guided.sundayChecklist.length === 5 && guided.sundayChecklist[0]!.key === "cb_expectations" && guided.sundayChecklist[4]!.key === "invalidation");

  const guidedSmall = buildGuidedThesis(guidedSnapshot, { equity: 10000, riskPct: 0.5, riskUsd: 50 }, guidedNow);
  check("guided: sizing scales lots with riskUsd", guidedSmall.card?.size.lots === 0.05 && guidedSmall.card?.size.riskUsd === 50, JSON.stringify(guidedSmall.card?.size));

  const unknownSnapshot = { ...guidedSnapshot, regime: { regime_label: "UNKNOWN", vix: 23, hy_oas: 0, data_complete: false } };
  const guidedUnknown = buildGuidedThesis(unknownSnapshot, { equity: 20000, riskPct: 0.5, riskUsd: 100 }, guidedNow);
  check("guided: UNKNOWN regime -> stand aside", guidedUnknown.decision === "stand_aside" && guidedUnknown.card === null && guidedUnknown.blockers.includes("data_complete"), guidedUnknown.headline);

  const waitSnapshot = structuredClone(guidedSnapshot) as Record<string, any>;
  waitSnapshot.best_pairs[0].ticket.action = "Wait";
  const guidedWait = buildGuidedThesis(waitSnapshot, { equity: 20000, riskPct: 0.5, riskUsd: 100 }, guidedNow);
  check("guided: Wait ticket -> stand aside", guidedWait.decision === "stand_aside" && guidedWait.card === null);

  const nullSnapshot = structuredClone(guidedSnapshot) as Record<string, any>;
  nullSnapshot.economic_data.USD.indicators["GDP Growth"].current = null;
  nullSnapshot.economic_data.JPY.indicators["GDP Growth"].current = null;
  const guidedNull = buildGuidedThesis(nullSnapshot, { equity: 20000, riskPct: 0.5, riskUsd: 100 }, guidedNow);
  check("guided: null fundamentals read unclear, not 0.00%", guidedNull.links.find((l) => l.key === "growth")?.verdict === "unclear" && guidedNull.links.find((l) => l.key === "growth")!.evidence.includes("missing"));

  const fallbackSnapshot = structuredClone(guidedSnapshot) as Record<string, any>;
  fallbackSnapshot.data_quality = {
    fred_key_present: false,
    field_sources: {
      USD: { current_rate: "fallback", policy_path_3m: "fallback", gdp_yoy: "missing", cpi_yoy: "missing", yield10y: "missing" },
      JPY: { current_rate: "fallback", policy_path_3m: "fallback", gdp_yoy: "missing", cpi_yoy: "missing", yield10y: "missing" },
    },
  };
  const guidedFallback = buildGuidedThesis(fallbackSnapshot, { equity: 20000, riskPct: 0.5, riskUsd: 100 }, guidedNow);
  check("guided: fallback policy rates never read as evidence", guidedFallback.links.find((l) => l.key === "rates")?.verdict === "unclear" && guidedFallback.links.find((l) => l.key === "growth")?.verdict === "unclear");

  const soonSnapshot = structuredClone(guidedSnapshot) as Record<string, any>;
  soonSnapshot.calendar = [{ date: "2026-12-14", time: "10:15", currency: "USD", event: "CPI m/m", importance: "high", forecast: "0.3%", previous: "0.2%", actual: "" }];
  const guidedSoon = buildGuidedThesis(soonSnapshot, { equity: 20000, riskPct: 0.5, riskUsd: 100 }, guidedNow);
  check("guided: release within 30min blocks trade", guidedSoon.decision === "stand_aside" && guidedSoon.blockers.includes("news_window"), JSON.stringify(guidedSoon.blockers));

  // 15. Outcome scoring + track record aggregation.
  const dayCandles = (closes: number[], startIso = "2026-12-14") =>
    closes.map((close, i) => ({ timestamp: Date.parse(startIso + "T00:00:00Z") / 1000 + i * 86400, close }));
  const tradeCall = { dateKey: "2026-12-14", decision: "guided_trade", pair: "USD/JPY", direction: "Long", entry: 160, stop: 159, target: 162, riskReward: 2 };
  const oTarget = scoreGuidedCall(tradeCall, dayCandles([160.5, 161, 162.5]));
  check("outcome: target hit = +2R", oTarget.status === "target_hit" && oTarget.rMultiple === 2, JSON.stringify(oTarget));
  const oStop = scoreGuidedCall(tradeCall, dayCandles([160.2, 158.9]));
  check("outcome: stopped = -1R", oStop.status === "stopped_out" && oStop.rMultiple === -1, JSON.stringify(oStop));
  const oOpen = scoreGuidedCall(tradeCall, dayCandles(Array(25).fill(160.5).concat([161])));
  check("outcome: 20d completion at last close", oOpen.status === "completed_20d" && oOpen.rMultiple === 1, JSON.stringify(oOpen));
  const oNoTrade = scoreGuidedCall({ ...tradeCall, decision: "stand_aside", pair: null, direction: null, entry: null, stop: null, target: null }, dayCandles([161]));
  check("outcome: stand-aside = no_trade", oNoTrade.status === "no_trade" && oNoTrade.rMultiple === null);
  const stats = aggregateTrackRecord([{ outcome: oTarget }, { outcome: oStop }, { outcome: oOpen }, { outcome: oNoTrade }]);
  check("track record aggregates", stats.calls === 4 && stats.tradeCalls === 3 && stats.resolved === 3 && stats.wins === 2 && approx(stats.hitRatePct!, 66.7, 0.1) && approx(stats.avgR!, 0.67, 0.01), JSON.stringify(stats));

  // 16. Socratic study data integrity (mapped onto the StudyGuide modules).
  const moduleIds = Object.keys(MODULE_CHECKS).map(Number).sort((x, y) => x - y);
  const nModules = STUDY_MODULES.length;
  check(`socratic: checks exist for all ${nModules} modules`, moduleIds.length === nModules && moduleIds.every((m, i) => m === i), moduleIds.join(","));
  check(
    "socratic: every question well-formed",
    [...Object.values(MODULE_CHECKS).flat(), ...DIAGNOSTIC_QUESTIONS].every(
      (qq) => qq.options.length >= 3 && qq.correctIndex >= 0 && qq.correctIndex < qq.options.length && qq.hint.length > 0 && qq.explanation.length > 0,
    ),
  );
  check("socratic: diagnostic has 5 questions", DIAGNOSTIC_QUESTIONS.length === 5);
  const finalQs = buildFinalAssessment();
  check(`socratic: final covers ${nModules} modules + integrative`, finalQs.length === nModules + 1 && finalQs.slice(0, nModules).every((qq, i) => qq.module === i) && finalQs[nModules]!.module === -1, finalQs.map((qq) => qq.module).join(","));
  check("socratic: overall percent maths", overallPercent({ 0: 5, 1: 3 }, 16) === 10);
  check("socratic: diagnostic seeds level 2 (easy) / 3 (hard)", diagnosticLevelFor(0, true) === 2 && diagnosticLevelFor(5, true) === 3 && diagnosticLevelFor(10, false) === 0);

  // 17. Markov-switching regime probability (fractal fit reused for macro regime).
  const downRets = Array.from({ length: 300 }, (_, i) => (i % 5 === 0 ? -0.02 : i % 5 === 1 ? -0.004 : 0.001));
  const downFit = fitMarkov2State(downRets, { minLen: 120 });
  const downCls = downFit.status === "ok" ? classifyRegime(downFit) : null;
  check("markov: sustained downtrend reads bear-leaning", !!downCls && downCls.currentBearProb > downCls.currentBullProb, JSON.stringify(downCls));
  const upRets = Array.from({ length: 300 }, (_, i) => (i % 9 === 0 ? -0.001 : 0.0015 + (i % 4) * 0.0005));
  const upFit = fitMarkov2State(upRets, { minLen: 120 });
  const upCls = upFit.status === "ok" ? classifyRegime(upFit) : null;
  check("markov: sustained uptrend reads bull-leaning", !!upCls && upCls.currentBullProb > upCls.currentBearProb, JSON.stringify(upCls));

  // 18. Nowcast-lite fields from fundamentals.
  const cpiLevels = Array.from({ length: 36 }, (_, i) => 100 * Math.pow(1.003, i));
  const gdpLevels = Array.from({ length: 24 }, (_, i) => 100 * Math.pow(1.006, i));
  const funds = await computeMacroFundamentals({
    USD: {
      rate: [{ date: "2026-09-01", value: 4 }, { date: "2026-12-01", value: 4.25 }],
      cpi: cpiLevels.map((value, i) => ({ date: `2024-${String((i % 12) + 1).padStart(2, "0")}-01`, value })),
      gdp: gdpLevels.map((value, i) => ({ date: `${2020 + Math.floor(i / 4)}-${String((i % 4) * 3 + 1).padStart(2, "0")}-01`, value })),
    } } as never);
  check("nowcast: CPI 3m pace ~0.3%/mo", funds.details.USD?.cpi_mom3_avg != null && Math.abs((funds.details.USD.cpi_mom3_avg as number) - 0.3) < 0.02, JSON.stringify(funds.details.USD));
  check("nowcast: GDP trend-next present and finite", funds.details.USD?.gdp_yoy_next_trend != null && Number.isFinite(funds.details.USD.gdp_yoy_next_trend as number));
  check("fundamentals: per-field as-of captured", funds.asOf?.USD?.cpi != null && funds.asOf?.USD?.gdp != null, JSON.stringify(funds.asOf?.USD));

  // 19. Calibration cap + shadow equity.
  const capped = capConfidenceByTrackRecord("High", { resolved: 20, hitRatePct: 30 });
  check("calibration: losing record caps High->Medium", capped.confidence === "Medium" && !!capped.reason);
  check("calibration: thin record never caps", capConfidenceByTrackRecord("High", { resolved: 5, hitRatePct: 0 }).confidence === "High");
  check("calibration: winning record never upgrades", capConfidenceByTrackRecord("Low", { resolved: 20, hitRatePct: 80 }).confidence === "Low");
  const guidedCapped = buildGuidedThesis(guidedSnapshot, { equity: 20000, riskPct: 0.5, riskUsd: 100 }, guidedNow, { resolved: 20, hitRatePct: 30 });
  check("guided: track record caps confidence with reason", guidedCapped.confidence === "Medium" && guidedCapped.confidenceReasons.some((r) => r.includes("track record")), `${guidedCapped.confidence} ${guidedCapped.confidenceReasons.join(" | ")}`);
  check("guided: card carries auction state", guided.card?.auctionState === "imbalance", JSON.stringify(guided.card));
  const shadow = shadowEquityCurve(
    [
      { dateKey: "2026-12-10", decision: "guided_trade", riskUsd: 50, outcome: { status: "target_hit" as const, rMultiple: 2, daysObserved: 4 } },
      { dateKey: "2026-12-11", decision: "stand_aside", riskUsd: 50, outcome: { status: "no_trade" as const, rMultiple: null, daysObserved: 0 } },
      { dateKey: "2026-12-12", decision: "guided_trade", riskUsd: 50, outcome: { status: "stopped_out" as const, rMultiple: -1, daysObserved: 2 } },
    ],
    10000,
  );
  check("shadow equity compounds resolved R only", shadow.equity === 10050 && shadow.resolvedTrades === 2, JSON.stringify(shadow));

  // 20. Fractal catalogs back the new API routes.
  check("fractal: V8 catalog non-empty", getV8Catalog().length > 0);
  const v2cat = getV2YearRoundCatalog() as unknown as Record<string, unknown>;
  check("fractal: V2 catalog has strategies/portfolios", Array.isArray(v2cat.strategies) && Array.isArray(v2cat.portfolios), Object.keys(v2cat).join(","));

  // 21. Flip tests: inverting the input must flip the output. These guard the
  // silent-failure class of bug (wrong month, wrong sign, stale window) that
  // typechecks cannot see.
  const rel = new Date("2026-12-16T13:30:00Z");
  const hot = decideStateChange(null, { currency: "USD", eventName: "Consumer Price Index", surpriseZ: 1.2, releaseTsUtc: rel });
  const cold = decideStateChange(null, { currency: "USD", eventName: "Consumer Price Index", surpriseZ: -1.2, releaseTsUtc: rel });
  check("flip: hot CPI -> hawkish", hot.changed && hot.state.stance === "hawkish" && hot.state.inflationTrend === "rising", JSON.stringify(hot));
  check("flip: cold CPI -> dovish", cold.changed && cold.state.stance === "dovish" && cold.state.inflationTrend === "falling", JSON.stringify(cold));
  const small = decideStateChange(null, { currency: "USD", eventName: "Consumer Price Index", surpriseZ: 0.3, releaseTsUtc: rel });
  check("flip: sub-0.5σ surprise -> no change", !small.changed, JSON.stringify(small));
  const noiseOverride = decideStateChange(null, { currency: "USD", eventName: "Consumer Price Index", surpriseZ: 2, releaseTsUtc: rel, measuredTier: "noise" });
  check("flip: measured noise tier overrides keyword setter", !noiseOverride.changed, JSON.stringify(noiseOverride));
  const dayNudge = decideStateChange(null, { currency: "USD", eventName: "Consumer Price Index", surpriseZ: 2, releaseTsUtc: rel, measuredTier: "day_shifter" });
  check("flip: measured day-shifter nudges, never moves state", !dayNudge.changed && !!dayNudge.nudge, JSON.stringify(dayNudge));
  const unempHot = decideStateChange(null, { currency: "USD", eventName: "Unemployment Rate", surpriseZ: 1, releaseTsUtc: rel });
  check("flip: higher unemployment -> dovish (sign inverted)", unempHot.changed && unempHot.state.stance === "dovish", JSON.stringify(unempHot));
  check("classify: unemployment is labour setter, bad-when-high", classifyEvent("Unemployment Rate").tier === "direction_setter" && classifyEvent("Unemployment Rate").goodWhenHigh === false);

  const cpiEvent = { currency: "USD", event: "Consumer Price Index", importance: "high", release_ts_utc: rel.toISOString(), date: "2026-12-16", time: "13:30" } as never;
  const gateIn = buildGateJson({ events: [cpiEvent], now: new Date(rel.getTime() - 5 * 60000) });
  const gateOut = buildGateJson({ events: [cpiEvent], now: new Date(rel.getTime() - 12 * 3600000) });
  check("flip: inside blackout -> STAND_ASIDE", gateIn.decisions.USD === "STAND_ASIDE", JSON.stringify(gateIn.decisions));
  check("flip: 12h before release -> TRADE (window open, not blackout)", gateOut.decisions.USD === "TRADE", JSON.stringify(gateOut.decisions));
  check("flip: gate states its surprise bucket", gateIn.surprise_kind === "none" && gateOut.surprise_kind === "none");
  const noteFar = buildEventNote({ currency: "USD", event: "Consumer Price Index", releaseTsUtc: rel.toISOString(), nowUtc: new Date(rel.getTime() - 36 * 3600000).toISOString(), blackoutMinutes: 15, gate: null });
  const noteNear = buildEventNote({ currency: "USD", event: "Consumer Price Index", releaseTsUtc: rel.toISOString(), nowUtc: new Date(rel.getTime() - 10 * 60000).toISOString(), blackoutMinutes: 15, gate: { decision: "STAND_ASIDE" } });
  check("flip: note >24h out never claims a gate decision", noteFar.text.includes("not active yet"), noteFar.text);
  check("flip: note inside window shows STAND_ASIDE", noteNear.text.includes("STAND_ASIDE"), noteNear.text);

  const idx = [
    { date: "2026-01-01", value: 100 },
    { date: "2026-02-01", value: 102 },
    { date: "2026-03-01", value: 101 },
  ];
  const mom = printsFromFirstRelease(idx, "index-mom-pct");
  check("flip: rising index -> positive MoM print", mom[0]!.value > 0 && mom[1]!.value < 0, JSON.stringify(mom));
  const prints = [1, 2, 3, 4, 5].map((v, i) => ({ releaseDate: `2026-0${i + 1}-01`, value: v }));
  const fc = rollingMeanForecasts(prints, 2);
  check("proxy: forecast = mean of strictly past prints", fc.length === 3 && fc[0]!.forecast === 1.5 && fc[2]!.forecast === 3.5, JSON.stringify(fc));
  const perturbed = rollingMeanForecasts(prints.map((p, i) => (i === 4 ? { ...p, value: 999 } : p)), 2);
  check("proxy: perturbing current print never moves its own forecast (no look-ahead)", perturbed[2]!.forecast === 3.5, JSON.stringify(perturbed));
  check(
    "proxy: only USD series have verified release dates (OECD load-date quarantine)",
    PROXY_SERIES.filter((d) => d.currency === "USD").every((d) => d.releaseDateVerified) &&
      PROXY_SERIES.filter((d) => d.currency !== "USD").every((d) => !d.releaseDateVerified),
    JSON.stringify(PROXY_SERIES.map((d) => `${d.seriesId}:${d.releaseDateVerified}`))
  );

  const t0 = rel.getTime();
  const score = scoreTradesAgainstGate(
    [
      { symbol: "EURUSD", openTimeMs: t0, rMultiple: -1 },
      { symbol: "GBPUSD", openTimeMs: t0, rMultiple: 2 },
      { symbol: "EURUSD", openTimeMs: t0 + 48 * 3600000, rMultiple: 1 },
      { symbol: "AUDCHF", openTimeMs: t0, rMultiple: 0.5 },
    ],
    [{ currency: "USD", startMs: t0 - 900000, endMs: t0 + 900000, gate: "STAND_ASIDE" }]
  );
  const sa = score.buckets.find((b) => b.bucket === "STAND_ASIDE")!;
  const outB = score.buckets.find((b) => b.bucket === "outside")!;
  check("gate-vs-trades: entries inside USD blackout bucket as STAND_ASIDE", sa.trades === 2 && sa.avgR === 0.5, JSON.stringify(score));
  check("gate-vs-trades: entries outside every window bucket as outside", outB.trades === 2 && outB.totalR === 1.5, JSON.stringify(score));
  check("gate-vs-trades: EURUSD touches EUR+USD", JSON.stringify(currenciesForSymbol("EURUSD")) === JSON.stringify(["USD", "EUR"]) || JSON.stringify(currenciesForSymbol("EURUSD").sort()) === JSON.stringify(["EUR", "USD"]));

  // 22. Weekend awareness: the app must not present a closed weekend market
  // as a trading day (2026-12-19 = Saturday, 2026-12-20 = Sunday).
  check("weekend: Friday 21:00 UTC still open", !isWeekendMarketClosed(new Date("2026-12-18T21:00:00Z")));
  check("weekend: Friday 23:00 UTC closed", isWeekendMarketClosed(new Date("2026-12-18T23:00:00Z")));
  check("weekend: Saturday closed all day", isWeekendMarketClosed(new Date("2026-12-19T12:00:00Z")));
  check("weekend: Sunday 21:00 UTC still closed", isWeekendMarketClosed(new Date("2026-12-20T21:00:00Z")));
  check("weekend: Sunday 23:00 UTC reopened", !isWeekendMarketClosed(new Date("2026-12-20T23:00:00Z")));
  check("weekend: Monday open", !isWeekendMarketClosed(new Date("2026-12-21T09:00:00Z")));
  const satLiq = liquidityFlags("2026-12-19");
  const monLiq = liquidityFlags("2026-12-21");
  check("weekend: liquidity flags mark Saturday thin/weekend", satLiq.weekend && satLiq.isThin && satLiq.tags.includes("weekend"), JSON.stringify(satLiq));
  check("weekend: liquidity flags leave Monday alone", !monLiq.weekend, JSON.stringify(monLiq));
  const gateSat = buildGateJson({ events: [], now: new Date("2026-12-19T12:00:00Z") });
  const gateMon = buildGateJson({ events: [], now: new Date("2026-12-21T12:00:00Z") });
  check("weekend: gate JSON states market_closed on Saturday", gateSat.market_closed === true);
  check("weekend: gate JSON states market open on Monday", gateMon.market_closed === false);
  const guidedSat = buildGuidedThesis(guidedSnapshot, { equity: 20000, riskPct: 0.5, riskUsd: 100 }, new Date("2026-12-19T08:00:00Z"));
  const satGate = guidedSat.gates.find((g) => g.key === "market_open");
  check("weekend: guided thesis blocks on Saturday (stand aside)", !!satGate && !satGate.passed && guidedSat.blockers.includes("market_open") && guidedSat.decision === "stand_aside", JSON.stringify({ gate: satGate, blockers: guidedSat.blockers, decision: guidedSat.decision }));
  check("weekend: guided thesis keeps Sunday checklist on Saturday", guidedSat.sundayChecklist.length === 5, JSON.stringify(guidedSat.sundayChecklist.map((c) => c.key)));

  // 23. Pair-level direction: base vs quote stance, split/aligned flags,
  // and never inventing a lean from a missing leg.
  const st = (currency: string, stance: DirectionState["stance"]): DirectionState => ({
    currency, stance, inflationTrend: "unknown", labourTrend: "unknown",
    changedAt: "2026-12-01T00:00:00.000Z", evidence: "test", source: "test",
  });
  const splitPair = pairDirectionStates({ EUR: st("EUR", "hawkish"), USD: st("USD", "dovish") });
  check("pair: EUR hawkish vs USD dovish -> EURUSD base lean, split", splitPair.EURUSD?.lean === "base" && splitPair.EURUSD.split === true && !splitPair.EURUSD.aligned, JSON.stringify(splitPair.EURUSD));
  const alignedPair = pairDirectionStates({ EUR: st("EUR", "hawkish"), USD: st("USD", "hawkish") });
  check("pair: both hawkish -> no lean, aligned", alignedPair.EURUSD?.lean === "none" && alignedPair.EURUSD.aligned === true && alignedPair.EURUSD.split === false, JSON.stringify(alignedPair.EURUSD));
  const quotePair = pairDirectionStates({ GBP: st("GBP", "neutral"), USD: st("USD", "hawkish") });
  check("pair: GBP neutral vs USD hawkish -> quote lean", quotePair.GBPUSD?.lean === "quote", JSON.stringify(quotePair.GBPUSD));
  const missingLeg = pairDirectionStates({ EUR: st("EUR", "hawkish") });
  check("pair: missing USD leg -> EURUSD omitted, never guessed", missingLeg.EURUSD === undefined && Object.keys(missingLeg).length === 0, JSON.stringify(missingLeg));
  const gatePair = buildGateJson({ events: [], now: new Date("2026-12-21T12:00:00Z"), directionStates: { EUR: st("EUR", "dovish"), USD: st("USD", "hawkish") } });
  check("pair: gate JSON carries pair_direction (quote lean)", gatePair.pair_direction.EURUSD?.lean === "quote", JSON.stringify(gatePair.pair_direction));

  // 24. Analogues and secondary calendar.
  const fA: AnalogueFeatures = { vix: 20, spxChg: 1, hyOas: 3, pRiskOff: 0.4 };
  check("analogues: identical features -> distance 0", featureDistance(fA, { ...fA }) === 0);
  check("analogues: fewer than 2 shared features -> null", featureDistance(fA, { vix: 21, spxChg: null, hyOas: null, pRiskOff: null }) === null);
  check("analogues: bigger VIX gap -> bigger distance", (featureDistance(fA, { ...fA, vix: 40 }) ?? 99) > (featureDistance(fA, { ...fA, vix: 22 }) ?? -1));
  const now24 = Date.parse("2026-12-20T00:00:00Z");
  const ranked = rankAnalogues(fA, now24, [
    { atMs: now24 - 5 * 86400000, regimeLabel: "recent", features: { ...fA } },
    { atMs: now24 - 200 * 86400000, regimeLabel: "far-but-similar", features: { ...fA, vix: 21 } },
    { atMs: now24 - 400 * 86400000, regimeLabel: "old-and-different", features: { vix: 35, spxChg: -3, hyOas: 6, pRiskOff: 0.9 } },
  ]);
  check("analogues: recent excluded, similar ranked first", ranked.length === 2 && ranked[0]!.regimeLabel === "far-but-similar", JSON.stringify(ranked.map((r) => r.regimeLabel)));
  const bars24 = Array.from({ length: 15 }, (_, i) => ({ tsMs: now24 + i * 86400000, close: 100 + i }));
  const fr = forwardReturns(bars24, now24);
  check("analogues: +5d/+10d forward returns from real bars", fr.d5 === 5 && fr.d10 === 10, JSON.stringify(fr));
  check("analogues: median of even count averages middle two", median([1, 3]) === 2 && median([5]) === 5 && median([null, null]) === null);

  const calEv = (over: Record<string, string>) => ({ currency: "USD", event: "Consumer Price Index", importance: "high", date: "2026-12-16", time: "13:30", release_ts_utc: "2026-12-16T13:30:00.000Z", forecast: "0.3%", previous: "", actual: "", ...over }) as never;
  const cmp = compareCalendars(
    [calEv({}), calEv({ event: "Only Primary", forecast: "1" })],
    [calEv({ forecast: "0.4%" }), calEv({ event: "Only Secondary", forecast: "2" })]
  );
  check("secondary: matched + disagreement detected", cmp.matched === 1 && cmp.forecastDisagreements.length === 1, JSON.stringify(cmp));
  check("secondary: one-sided high events listed both ways", cmp.missingInSecondary[0]?.includes("Only Primary") === true && cmp.missingInPrimary[0]?.includes("Only Secondary") === true, JSON.stringify(cmp));
  check("secondary: identical calendars agree fully", compareCalendars([calEv({})], [calEv({})]).forecastDisagreements.length === 0);

  // 25. Kind separation proof: consensus and proxy surprises for the SAME
  // event code must z-score against their own priors only. Interleaved
  // series with very different scales (consensus ±10, proxy ±1): if the
  // kinds were pooled, both z's below would be far from 2.0.
  const interleaved: Array<{ code: string; kind: "consensus" | "proxy"; surprise: number }> = [];
  const consPriors = [10, -10, 10, -10, 10];
  const proxPriors = [1, -1, 1, -1, 1];
  for (let i = 0; i < 5; i++) {
    interleaved.push({ code: "USD_CPI", kind: "consensus", surprise: consPriors[i]! });
    interleaved.push({ code: "USD_CPI", kind: "proxy", surprise: proxPriors[i]! });
  }
  interleaved.push({ code: "USD_CPI", kind: "consensus", surprise: 21.9 });
  interleaved.push({ code: "USD_CPI", kind: "proxy", surprise: 2.19 });
  const zs25 = computeKindSeparatedSurprises(interleaved);
  check("kinds: priors themselves get no z (<5 priors)", zs25.slice(0, 10).every((z) => z === null), JSON.stringify(zs25));
  check("kinds: consensus z uses consensus priors only (≈2.0)", zs25[10] != null && Math.round(zs25[10]! * 100) === 200, JSON.stringify(zs25[10]));
  check("kinds: proxy z uses proxy priors only (≈2.0, not pooled)", zs25[11] != null && Math.round(zs25[11]! * 100) === 200, JSON.stringify(zs25[11]));
  const fewProxy = computeKindSeparatedSurprises([
    ...Array.from({ length: 8 }, () => ({ code: "USD_CPI", kind: "consensus" as const, surprise: 5 })),
    { code: "USD_CPI", kind: "proxy" as const, surprise: 5 },
  ]);
  check("kinds: proxy event cannot borrow consensus priors", fewProxy[fewProxy.length - 1] === null, JSON.stringify(fewProxy));

  // 26. Macro explainer pieces: surprise index split/sign, chunking, render.
  const nowMs26 = Date.parse("2026-12-23T12:00:00Z");
  const ev26 = (event: string, actual: number, forecast: number, daysAgo: number) => ({
    currency: "USD", event, actual, forecast, tsMs: nowMs26 - daysAgo * 86400000,
  });
  const surpriseEvents = [
    ev26("Non-Farm Payrolls", 200, 100, 20), ev26("Non-Farm Payrolls", 150, 100, 10), ev26("Non-Farm Payrolls", 250, 100, 3),
    ev26("Consumer Price Index", 0.1, 0.3, 18), ev26("Consumer Price Index", 0.2, 0.3, 8), ev26("Consumer Price Index", 0.4, 0.3, 2),
  ];
  const si = computeSurpriseIndices(surpriseEvents, nowMs26)[0]!;
  check("explainer: activity beats -> positive index", si.activity != null && si.activity > 0, JSON.stringify(si));
  check("explainer: inflation split from activity (cool first, hot recent)", si.inflation != null && si.inflation < si.activity! && si.inflationN === 3 && si.activityN === 3, JSON.stringify(si));
  check("explainer: low coverage flagged under 20 releases", si.lowCoverage === true, JSON.stringify(si));
  check("explainer: 4-week change reflects recent hot CPI", si.inflationChange != null && si.inflationChange > 0, JSON.stringify(si));

  const long26 = Array.from({ length: 120 }, (_, i) => `line ${i}: some explainer sentence that is long enough to matter.`).join("\n");
  const chunks26 = chunkText(long26, 500);
  check("explainer: chunks respect the limit", chunks26.every((c) => c.length <= 500), JSON.stringify(chunks26.map((c) => c.length)));
  check("explainer: chunks rejoin to the original content", chunks26.join("\n").replace(/\s+/g, " ").trim() === long26.replace(/\s+/g, " ").trim(), "");
  const rendered26 = renderExplainer({
    asof: "2026-12-23", regimeLine: "tightening, inflation rising, labour falling.",
    riskLine: "Neutral (VIX 17.39).",
    models: [{ model: "Regime", stage: "tightening", regime: "inflation rising", reading: "bear 96%" }],
    modelNotes: [{ model: "Regime", note: "Tightening with sticky inflation is dollar-supportive." }],
    combining: "The models lean 2-1 toward a firmer dollar.",
    currencyNotes: [{ currency: "USD", note: "hawkish · COT 83 crowded long" }],
    weekAhead: ["12-23 13:30 USD — Core PCE"],
    caveats: ["Context, not a signal."],
  });
  check("explainer: render carries every section", ["TRADE IDEAS", "MODEL TABLE", "Regime", "Combining the reads", "BY CURRENCY", "WEEK AHEAD", "CAVEATS"].every((s) => rendered26.includes(s)), rendered26.slice(0, 200));

  // 27. Cross-event surprise momentum index (-1..+1, decayed, kind-labelled).
  const now27 = Date.parse("2026-12-23T12:00:00Z");
  const day27 = 86400000;
  const ev27 = (over: Partial<SurpriseIndexEvent>): SurpriseIndexEvent => ({
    eventCode: "USD_CPI", currency: "USD", kind: "proxy", tsMs: now27 - 5 * day27,
    actual: 0.4, forecast: 0.2, previous: 0.3, eventName: "Consumer Price Index", ...over,
  });
  check("unit: percent event on index level -> mismatch", detectUnitMismatch({ eventName: "CPI y/y", actual: 104.09, forecast: 103.673, previous: 103.5 }) === true);
  check("unit: rate event -> no mismatch", detectUnitMismatch({ eventName: "Unemployment Rate", actual: 4.2, forecast: 4.1, previous: 4.2 }) === false);
  check("unit: same-scale level disguised as change -> mismatch", detectUnitMismatch({ eventName: "Non-Farm Employment Change", actual: 159209, forecast: 159042, previous: 159000 }) === true);
  check("unit: level actual vs small change forecast -> mismatch", detectUnitMismatch({ eventName: "Non-Farm Employment Change", actual: 159209, forecast: 150, previous: 159000 }) === true);
  check("unit: missing actual -> no mismatch", detectUnitMismatch({ eventName: "CPI y/y", actual: null, forecast: 3 }) === false);

  const priors27 = Array.from({ length: 6 }, (_, i) => ev27({
    tsMs: now27 - (60 - i * 5) * day27, actual: i % 2 === 0 ? 0.4 : 0.0, forecast: 0.2,
  }));
  const zScored = scoreSurpriseEvent(ev27({}), priors27);
  check("surprise-idx: z from priors (diffs 4×+0.2/2×−0.2, sd≈0.219, z≈+0.91)", zScored != null && !zScored.signOnly && Math.abs(zScored.score - 0.91) < 0.05, JSON.stringify(zScored));
  const signOnlyScored = scoreSurpriseEvent(ev27({ eventName: "CPI y/y", actual: 104.09, forecast: 103.673 }), priors27);
  check("surprise-idx: unit-unsure -> sign only (+1)", signOnlyScored != null && signOnlyScored.signOnly && signOnlyScored.score === 1, JSON.stringify(signOnlyScored));
  const negScored = scoreSurpriseEvent(ev27({ eventName: "CPI y/y", actual: 100, forecast: 103.673 }), []);
  check("surprise-idx: unit-unsure negative -> -1", negScored?.score === -1 && negScored.signOnly === true);

  const hotSeries = Array.from({ length: 20 }, (_, i) => ev27({
    tsMs: now27 - (25 - i) * day27, actual: 0.5, forecast: 0.2,
  }));
  const hot27 = computeSurpriseMomentumIndex(hotSeries, now27)[0]!;
  check("surprise-idx: persistent beats -> positive bounded index", hot27.index != null && hot27.index > 0.3 && hot27.index <= 1 && hot27.source === "proxy", JSON.stringify(hot27));

  const mixed27 = computeSurpriseMomentumIndex([
    ...Array.from({ length: 12 }, (_, i) => ev27({ kind: "consensus", tsMs: now27 - (20 - i) * day27, actual: 0.3, forecast: 0.2 })),
    ...Array.from({ length: 12 }, (_, i) => ev27({ kind: "proxy", tsMs: now27 - (20 - i) * day27, actual: 0.1, forecast: 0.2 })),
  ], now27)[0]!;
  check("surprise-idx: >=10 consensus -> consensus source (never pooled)", mixed27.source === "consensus" && mixed27.index != null && mixed27.index > 0, JSON.stringify(mixed27));

  const recent27 = computeSurpriseMomentumIndex([
    ...Array.from({ length: 10 }, (_, i) => ev27({ tsMs: now27 - (90 - i * 5) * day27, actual: 0.5, forecast: 0.2 })), // old priors only
    ev27({ tsMs: now27 - 1 * day27, actual: 0.6, forecast: 0.2 }), // one recent beat
    ev27({ tsMs: now27 - 29 * day27, actual: 0.0, forecast: 0.2 }), // older miss inside window
  ], now27)[0]!;
  check("surprise-idx: decay favours the recent beat", recent27.index != null && recent27.index > 0 && recent27.n === 2, JSON.stringify(recent27));

  const empty27 = computeSurpriseMomentumIndex([], now27);
  check("surprise-idx: no events -> no rows (never fabricated)", empty27.length === 0);
  const oldOnly27 = computeSurpriseMomentumIndex([ev27({ tsMs: now27 - 45 * day27 })], now27)[0]!;
  check("surprise-idx: events older than 30d -> null index", oldOnly27.index === null && oldOnly27.n === 0, JSON.stringify(oldOnly27));

  // 28. Sprint: driver attribution, relative value, strength, result card.
  check("drivers: perfect positive correlation", pearson([1, 2, 3, 4, 5, 6, 7, 8], [2, 4, 6, 8, 10, 12, 14, 16]) === 1);
  check("drivers: perfect negative correlation", pearson([1, 2, 3, 4, 5, 6, 7, 8], [16, 14, 12, 10, 8, 6, 4, 2]) === -1);
  check("drivers: too few points -> null", pearson([1, 2, 3], [1, 2, 3]) === null);
  check("drivers: alignment by date ignores mismatches", alignDailySeries(
    [{ dateKey: "2026-01-01", value: 1 }, { dateKey: "2026-01-02", value: 2 }],
    [{ dateKey: "2026-01-02", value: 20 }, { dateKey: "2026-01-03", value: 30 }]
  ).length === 1);

  const rv28 = buildRelativeValue({
    perCurrency: {
      EUR: { policyRate: 3, cpiYoy: 2, yield2y: 2.5, asof: "2026-12-20" },
      USD: { policyRate: 4, cpiYoy: 3, yield2y: 4, asof: "2026-12-20" },
    },
    surprise: [
      { currency: "EUR", index: 0.4, source: "proxy", n: 20, latestAt: null, signOnlyShare: 0 },
      { currency: "USD", index: -0.2, source: "proxy", n: 20, latestAt: null, signOnlyShare: 0 },
    ],
    vix: 18,
    hyOas: 3,
  });
  const eurUsd28 = rv28.rows.find((r) => r.pair === "EURUSD")!;
  check("relative: nominal 2Y diff base-quote (2.5-4 = -1.5)", eurUsd28.nominal2yDiff === -1.5, JSON.stringify(eurUsd28));
  check("relative: real diff equal policy-CPI (1-1 = 0)", eurUsd28.realDiff === 0, JSON.stringify(eurUsd28));
  check("relative: surprise spread base-quote (+0.6)", eurUsd28.surpriseSpread === 0.6, JSON.stringify(eurUsd28));
  check("relative: missing legs stay null, never invented", rv28.rows.find((r) => r.pair === "GBPJPY")?.realDiff === null);

  const str28 = computeCurrencyStrengthFromMoves(
    [
      { base: "EUR", quote: "USD", pct: 1 },
      { base: "GBP", quote: "USD", pct: -0.5 },
    ],
    [
      { base: "EUR", quote: "USD", pct: 2 },
      { base: "GBP", quote: "USD", pct: -1 },
    ]
  );
  check("strength: EUR positive, USD mirrored negative", str28.find((s) => s.currency === "EUR")?.change1wPct === 2 && str28.find((s) => s.currency === "USD")?.change1wPct === -0.5, JSON.stringify(str28));

  const due28 = eventResultsDue([
    { currency: "USD", event: "CPI", importance: "high", release_ts_utc: "2026-12-23T13:30:00.000Z", date: "2026-12-23", time: "13:30" } as never,
  ], new Date("2026-12-23T15:35:00.000Z"));
  check("result card: T+2h due with late minutes", due28.some((d) => d.stage === "T+2h" && d.lateMinutes > 0), JSON.stringify(due28));
  const card28 = buildEventResultNote({
    currency: "EUR", event: "CPI y/y", eventCode: "EUR_CPI_Y_Y",
    releaseTsUtc: "2026-12-17T10:00:00.000Z", nowUtc: "2026-12-17T10:35:00.000Z",
    stage: "T+30m", lateMinutes: 0, actual: "104.09", forecast: "103.673", previous: "104.77",
    bucket: "proxy", unitMismatch: true, surprise: 0.42, surpriseZ: 1.4, priorN: 12,
    moves: [{ pair: "EURUSD", pct: -0.1 }],
    measured: { pair: "EURUSD", tier: "direction_setter", drift1dPct: -0.19, drift5dPct: -0.15, signConsistency: 0.83, n: 12, confidence: "high", bucket: "proxy" },
    blackoutMinutes: 15,
    gateAtRelease: { decision: "STAND_ASIDE", untilUtc: "2026-12-17T10:15:00.000Z" },
    gateNow: { state: "DIGESTING", reason: "blackout over" },
  });
  check("result card: sign-only line, no size/z, guard passes", card28.text.includes("Sign only") && !card28.text.includes("z 1.40") && card28.guard.ok, card28.text.split("\n").slice(0, 6).join(" | "));

  // 29. Books batch: dollar-smile legs + leading-edge agreement (pure).
  check("smile: VIX>=22 -> haven/funding even on hot US activity", classifyDollarSmile({ vix: 25, usdActivity: 80, slopeChgBp: 10 }) === "haven/funding");
  check("smile: US beats + curve not flattening -> us-exceptionalism", classifyDollarSmile({ vix: 16, usdActivity: 40, slopeChgBp: 5 }) === "us-exceptionalism");
  check("smile: flattening curve cancels US beats -> mixed", classifyDollarSmile({ vix: 16, usdActivity: 40, slopeChgBp: -8 }) === "mixed");
  check("smile: calm + US misses -> soft-middle", classifyDollarSmile({ vix: 14, usdActivity: -30, slopeChgBp: -2 }) === "soft-middle");
  check("smile: no VIX and no activity -> unavailable, never guessed", classifyDollarSmile({ vix: null, usdActivity: null, slopeChgBp: null }) === "unavailable");
  check("smile: calm but only one leg readable -> mixed", classifyDollarSmile({ vix: 15, usdActivity: null, slopeChgBp: null }) === "mixed");
  check("leading: momentum + vs hawkish state -> agree", leadingEdgeAgreement(0.42, "hawkish") === "agree");
  check("leading: momentum + vs dovish state -> disagree (state lagging)", leadingEdgeAgreement(0.42, "dovish") === "disagree");
  check("leading: momentum - vs hawkish state -> disagree", leadingEdgeAgreement(-0.3, "hawkish") === "disagree");
  check("leading: missing momentum or state -> unavailable", leadingEdgeAgreement(null, "hawkish") === "unavailable" && leadingEdgeAgreement(0.3, null) === "unavailable" && leadingEdgeAgreement(0, "hawkish") === "unavailable");

  // 30. FX universe: 28 G8 crosses everywhere measurement happens.
  check("universe: exactly 28 unique crosses", FX_PAIRS.length === 28 && new Set(FX_PAIRS.map((p) => p.pair)).size === 28);
  check("universe: every currency appears in exactly 7 crosses", G8_CURRENCIES.every((c) => FX_PAIRS.filter((p) => p.base === c || p.quote === c).length === 7));
  check("universe: no exotics (G8 legs only)", FX_PAIRS.every((p) => (G8_CURRENCIES as readonly string[]).includes(p.base) && (G8_CURRENCIES as readonly string[]).includes(p.quote)));
  check("universe: yahoo symbol pattern BASEQUOTE=X", FX_PAIRS.every((p) => p.symbol === `${p.pair}=X`));
  check("universe: includes traded core EURUSD/GBPUSD/AUDCHF", ["EURUSD", "GBPUSD", "AUDCHF"].every((c) => isFxPair(c)));
  check("universe: splitPair USDJPY + rejects exotic USDTRY", splitFxPair("USDJPY")?.base === "USD" && splitFxPair("USDJPY")?.quote === "JPY" && splitFxPair("USDTRY") === null && !isFxPair("USDTRY"));
  check("universe: MAJOR_PAIRS completed to the same 28 set", MAJOR_PAIRS.length === 28 && MAJOR_PAIRS.every(([b, q]) => isFxPair(`${b}${q}`)) && FX_PAIRS.every((p) => MAJOR_PAIRS.some(([b, q]) => b === p.base && q === p.quote)));
  check("universe: driver tracking covers 28 crosses + JP225", TRACKED_PAIRS.length === 29 && TRACKED_PAIRS.some((p) => p.pair === "JP225") && FX_PAIRS.every((p) => TRACKED_PAIRS.some((t) => t.pair === p.pair && t.symbol === p.symbol)));
  check("universe: reactions measure 28 crosses + JP225", REACTION_PAIRS.length === 29 && FX_PAIRS.every((p) => REACTION_PAIRS.some((t) => t.pair === p.pair)));
  const fullMoves = FX_PAIRS.map((p) => ({ base: p.base, quote: p.quote, pct: 1 }));
  const fullStrength = computeCurrencyStrengthFromMoves(fullMoves, fullMoves);
  check("universe: strength coverage 7 per currency on full universe", fullStrength.length === 8 && fullStrength.every((s) => s.coverage === 7), JSON.stringify(fullStrength.map((s) => s.coverage)));
  check("universe: pair-drivers handcrafted + generated fallback", getPairDrivers("EURUSD")?.drivers[0]?.kind === "usd" && getPairDrivers("GBPAUD") != null && getPairDrivers("GBPAUD")!.drivers.some((d) => d.kind === "commodity_link") && getPairDrivers("EURJPY")!.drivers.some((d) => d.kind === "risk_sentiment") && getPairDrivers("USDTRY") === null);

  // 31. Horizons: +1h (intraday) and +21d (daily) measured by measureReaction.
  const rel31 = Date.UTC(2026, 0, 5, 13, 30); // Mon 2026-01-05 13:30 UTC
  const daily31: ReactionBar[] = [];
  for (let i = 0; i < 40; i++) {
    const ts = Date.UTC(2026, 0, 5) + i * 86400000;
    const close = i === 0 ? 100 : 100 + i; // +1/day drift after release day
    daily31.push({ tsUtc: ts, open: close, high: close, low: close, close });
  }
  const intraday31: ReactionBar[] = [];
  for (let m = -60; m <= 180; m += 15) {
    const close = m <= 15 ? 100 : 100 + (m - 15) / 15; // base at blackout end (T+15m)=100, +1 per 15m
    intraday31.push({ tsUtc: rel31 + m * 60000, open: close, high: close, low: close, close });
  }
  const horizons31 = measureReaction(intraday31, daily31, rel31, 15);
  check("horizons: +1h measured from blackout-end base (=+3% at T+60m)", horizons31.returnsPct["+1h"] != null && approx(horizons31.returnsPct["+1h"]!, 3, 0.01), JSON.stringify(horizons31.returnsPct));
  check("horizons: +21d measured from EOD close (=+21%)", horizons31.returnsPct["+21d"] != null && approx(horizons31.returnsPct["+21d"]!, 21, 0.01), JSON.stringify(horizons31.returnsPct));
  const young31 = measureReaction(intraday31, daily31.slice(0, 10), rel31, 15);
  check("horizons: young event has no +21d (honest blank, not zero)", young31.returnsPct["+21d"] == null && young31.returnsPct["+1d"] != null);
  const noIntra31 = measureReaction([], daily31, rel31, 15);
  check("horizons: no intraday bars -> no +1h but +1d/+21d still measured", noIntra31.returnsPct["+1h"] == null && noIntra31.returnsPct["+1d"] != null && noIntra31.returnsPct["+21d"] != null);

  // 32. US growth nowcast (pure latest-observation pick).
  check("nowcast: empty series is null", latestNowcast([]) === null);
  check(
    "nowcast: takes the last observation",
    latestNowcast([
      { date: "2026-07-01", value: 1 },
      { date: "2026-10-01", value: 2 },
    ])?.value === 2,
  );

  // 33. World Bank parser, regime suite, BoE OIS pure helpers, forecast archive.
  const wbKeys = Object.keys(WB_INDICATORS) as Array<keyof typeof WB_INDICATORS>;
  const wbFixture = [
    [{}, [
      { countryiso3code: "USA", date: "2024", value: -4.09 },
      { countryiso3code: "USA", date: "2025", value: -3.83 },
      { countryiso3code: "USA", date: "2026", value: null },
      { countryiso3code: "DEU", date: "2025", value: 4.2 },
    ]],
    [{}, [{ countryiso3code: "USA", date: "2025", value: 1.1e12 }]],
    [{}, [{ countryiso3code: "USA", date: "2023", value: 180 }]],
    [{}, [{ countryiso3code: "USA", date: "2025", value: 2.1 }]],
  ];
  const wbParsed = parseWorldBankResponses(wbFixture, wbKeys);
  const wbUsa = wbParsed.find((r) => r.currency === "USD")!;
  check("worldbank: latest non-null year wins (CA 2025 -3.83)", wbUsa.currentAccountPctGdp?.value === -3.83 && wbUsa.currentAccountPctGdp?.year === 2025, JSON.stringify(wbUsa));
  check("worldbank: EUR mapped via DEU, missing legs stay null", wbParsed.find((r) => r.currency === "EUR")?.currentAccountPctGdp?.value === 4.2 && wbUsa.reservesUsd?.value === 1.1e12 && wbParsed.find((r) => r.currency === "JPY")?.reservesUsd === null);

  const suiteFirm = classifyRegimeSuite({ policyStance: "tightening", inflationTrend: "rising", labourTrend: "rising", smileLeg: "us-exceptionalism", usdMomentum: 0.4, slopeChgBp: 10, vix: 25 });
  check("regime suite: aligned firm inputs -> firm-dollar regime", suiteFirm.label === "firm-dollar regime" && suiteFirm.score >= 3, JSON.stringify(suiteFirm));
  const suiteMixed = classifyRegimeSuite({ policyStance: "tightening", inflationTrend: "falling", labourTrend: "rising", smileLeg: "mixed", usdMomentum: -0.3, slopeChgBp: -5, vix: null });
  check("regime suite: conflicting inputs -> mixed label with both sides named", suiteMixed.label === "mixed / transitional regime" && suiteMixed.firm.length > 0 && suiteMixed.soft.length > 0, JSON.stringify(suiteMixed));
  const suiteEmpty = classifyRegimeSuite({ policyStance: null, inflationTrend: null, labourTrend: null, smileLeg: "unavailable", usdMomentum: null, slopeChgBp: null, vix: null });
  check("regime suite: all missing -> mixed with unreadable list", suiteEmpty.label === "mixed / transitional regime" && suiteEmpty.unreadable.length >= 5);

  const boeRows: unknown[][] = [
    [null, "UK OIS spot curve"],
    ["months:", 1, 2, 3, 6, 12],
    ["Refresh"],
    [new Date("2026-12-01T00:00:00Z"), 4.0, 4.1, 4.2, 4.5, 5.0],
    [new Date("2026-12-02T00:00:00Z"), 4.1, 4.2, 4.3, 4.7, 5.2],
  ];
  const boeParsed = parseBoeSpotShortEnd(boeRows);
  check("boe: parser takes last dated row", boeParsed?.asof === "2026-12-02" && boeParsed?.points.length === 5, JSON.stringify(boeParsed));
  check("boe: spot interpolation at 9m", boeParsed != null && approx(spotAtTenor(boeParsed.points, 9)!, 4.95, 0.01));
  const boeChanges = boeParsed ? impliedChangesBp(boeParsed.points) : { m3: null, m6: null, m12: null };
  check("boe: implied changes vs 1m spot (m3 +20bp, m12 +110bp)", boeChanges.m3 === 20 && boeChanges.m12 === 110, JSON.stringify(boeChanges));
  check("boe: empty curve -> nulls", parseBoeSpotShortEnd([]) === null && impliedChangesBp([]).m3 === null);

  check("archive: pre-release forecast archived", shouldArchiveForecast(1000, 2000, "3.1%") === true);
  check("archive: post-release sighting rejected", shouldArchiveForecast(2000, 2000, "3.1%") === false && shouldArchiveForecast(3000, 2000, "3.1%") === false);
  check("archive: empty forecast rejected", shouldArchiveForecast(1000, 2000, "  ") === false && shouldArchiveForecast(1000, 2000, null) === false);

  // 34. UK nowcast parser (UCL MacroMonitor string-number payloads).
  const ukParsed = parseUkNowcast({
    nowcast: { quarter: "Q4 2026", estimate: "0.49", confidence: { level90: ["-0.16", "1.13"] } },
    vintageDate: "2026-12-25",
  });
  check("uk-nowcast: string estimate + band parsed", ukParsed?.estimatePct === 0.49 && ukParsed?.band90?.[0] === -0.16 && ukParsed?.band90?.[1] === 1.13 && ukParsed?.vintageDate === "2026-12-25", JSON.stringify(ukParsed));
  check("uk-nowcast: junk payloads are null", parseUkNowcast(null) === null && parseUkNowcast({ nowcast: { quarter: "Q4 2026" } }) === null && parseUkNowcast("x") === null);

  // 35. Rates models: term premium, front-end regime, reflexivity, path shape.
  check("term-premium: expected = yield - premium", decomposeYield(5.0, 0.88).expectedPct === 4.12);
  check("term-premium: missing leg -> null expected", decomposeYield(null, 0.88).expectedPct === null && decomposeYield(5.0, null).expectedPct === null);
  const cpiFlat = Array.from({ length: 16 }, (_, i) => ({ date: `2026-${String(i + 1).padStart(2, "0")}-01`, value: 100 * Math.pow(1.003, i) }));
  const paceFlat = inflationPace(cpiFlat);
  check("rates-regime: steady 0.3%/mo CPI -> YoY ~3.7%, pace ~3.7%", paceFlat.yoyPct != null && approx(paceFlat.yoyPct, 3.66, 0.05) && paceFlat.pace3mAnnPct != null && approx(paceFlat.pace3mAnnPct, 3.66, 0.05), JSON.stringify(paceFlat));
  check("rates-regime: too-short CPI series -> nulls", inflationPace(cpiFlat.slice(0, 5)).yoyPct === null);
  check("rates-regime: gap>0 + accelerating -> agrees tightening", frontEndRegime(40, { yoyPct: 3, pace3mAnnPct: 4 }) === "pricing agrees: tightening pressure");
  check("rates-regime: gap>0 + cooling -> hawkish vs pace", frontEndRegime(40, { yoyPct: 3, pace3mAnnPct: 2 }) === "pricing hawkish vs cooling pace");
  check("rates-regime: gap<0 + cooling -> agrees easing", frontEndRegime(-30, { yoyPct: 3, pace3mAnnPct: 2 }) === "pricing agrees: easing pressure");
  check("rates-regime: gap<0 + rising -> fights pace", frontEndRegime(-30, { yoyPct: 3, pace3mAnnPct: 4 }) === "pricing fights rising pace");
  check("rates-regime: missing gap -> unreadable", frontEndRegime(null, { yoyPct: 3, pace3mAnnPct: 4 }) === "unreadable");
  check("reflexivity: sign flip flagged", correlationShiftRead(0.6, -0.5) === "FLIPPED sign between 60d and 20d");
  check("reflexivity: stable + weak reads", correlationShiftRead(0.5, 0.45) === "stable" && correlationShiftRead(0.1, -0.1) === "weak in both windows" && correlationShiftRead(null, 0.4) === "not enough stored bars");
  check("path: first-hour fade", classifyReactionPath(0.4, -0.1, null, null) === "first-hour move fades by next day");
  check("path: builds over time", classifyReactionPath(0.1, 0.2, 0.3, 0.5) === "builds over time");
  check("path: front-loaded holds", classifyReactionPath(null, 0.5, 0.3, 0.2) === "front-loaded, then holds");
  check("path: week reverses over month", classifyReactionPath(null, 0.2, 0.3, -0.4) === "week move reverses over the month");
  check("path: nothing measured", classifyReactionPath(null, null, null, null) === "not measured");
  check(
    "horizons thin guard: below 5 releases is thin, 5+ is ok",
    MIN_TRUSTED_N === 5 &&
      horizonSampleTrust(null) === "none" &&
      horizonSampleTrust(0) === "none" &&
      horizonSampleTrust(4) === "thin" &&
      horizonSampleTrust(5) === "ok"
  );

  // 36. Curve regimes: quadrant classifier + aligned row builder (pure).
  check("curve: bull steepening", classifyCurveRegime(-30, 20) === "bull steepening");
  check("curve: bear steepening", classifyCurveRegime(25, 15) === "bear steepening");
  check("curve: bull flattening", classifyCurveRegime(-20, -25) === "bull flattening");
  check("curve: bear flattening", classifyCurveRegime(30, -10) === "bear flattening");
  check("curve: flat slope change -> unclear", classifyCurveRegime(30, 0) === "flat / unclear" && classifyCurveRegime(null, 5) === "flat / unclear");
  const mkSeries = (start: number, step: number, n: number) =>
    Array.from({ length: n }, (_, i) => ({ date: `2026-01-${String(i + 1).padStart(2, "0")}`, value: start + step * i }));
  const row36 = curveRegimeRow("2Y-10Y", mkSeries(4.0, 0.01, 30), mkSeries(4.2, 0.03, 30));
  // long +0.03/day = +60bp/20d (bear), slope +0.02/day = +40bp/20d (steepening)
  check("curve: aligned row finds bear steepening", row36.regime === "bear steepening" && row36.slopeChg20dBp != null && approx(row36.slopeChg20dBp, 40, 1) && approx(row36.slopeBp ?? -1, 78, 1), JSON.stringify(row36));
  check("curve: short history -> unclear, no invented numbers", curveRegimeRow("2Y-10Y", mkSeries(4, 0, 5), mkSeries(4, 0, 5)).regime === "flat / unclear");

  // 37. Built-all batch: TP move split, inflation split, UK real parser, carry/vol.
  const split37 = splitYieldChange(5.0, 4.8, 0.9, 0.5);
  check("tp-split: yield +20 = TP +40 + expected -20 -> term-premium-led", split37.yieldChgBp === 20 && split37.tpChgBp === 40 && split37.expectedChgBp === -20 && split37.driver === "term-premium-led", JSON.stringify(split37));
  check("tp-split: expected-led when path reprices more", splitYieldChange(5.0, 4.5, 0.9, 0.8).driver === "expected-path-led");
  check("tp-split: missing leg -> all null", splitYieldChange(null, 4.5, 0.9, 0.8).yieldChgBp === null);
  check("inflation-split: oil spike only -> supply-led", classifyInflationDriver(25, 0.0) === "supply-led (energy shock)");
  check("inflation-split: unemployment falling only -> demand-led", classifyInflationDriver(2, -0.5) === "demand-led (labour tightening)");
  check("inflation-split: both/neither -> mixed; missing -> unreadable", classifyInflationDriver(25, -0.5) === "mixed" && classifyInflationDriver(0, 0) === "mixed" && classifyInflationDriver(null, 0) === "unreadable");
  const ukRows37: unknown[][] = [
    [null, "UK implied real spot curve"],
    ["years:", 2.5, 5, 10],
    [new Date("2026-11-27T00:00:00Z"), 1.19, 1.62, 2.1],
    [new Date("2026-11-30T00:00:00Z"), 1.19, 1.62, 2.2],
  ];
  const ukParsed37 = parseBoeRealSpot(ukRows37);
  check("uk-real: parser takes last row, years->months", ukParsed37?.asof === "2026-11-30" && ukParsed37?.points[1]?.months === 60 && ukParsed37?.points[2]?.pct === 2.2, JSON.stringify(ukParsed37));
  check("carry/vol: diff/vol arithmetic + nulls", carryToVol(1.5, 7.5) === 0.2 && carryToVol(null, 7.5) === null && carryToVol(1.5, 0) === null);
  const flatCloses = Array.from({ length: 30 }, (_, i) => 100 + i);
  const vol37 = realizedVolPct(flatCloses);
  check("carry/vol: steady +1/day closes -> small positive vol", vol37 != null && vol37 > 0 && vol37 < 3, String(vol37));
  check("carry/vol: too-few closes -> null vol", realizedVolPct([100, 101]) === null);

  // 38. Genius prototype: ridge recovery, walk-forward honesty, row builder.
  const synX: number[][] = [];
  const synY: number[] = [];
  for (let i = 0; i < 40; i++) {
    const a = (i % 7) - 3, b = ((i * 3) % 11) - 5, c = ((i * 5) % 9) - 4;
    synX.push([a, b, c]);
    synY.push(5 + 2 * a - 3 * b + 0.5 * c);
  }
  const synBeta = ridgeFit(synX, synY, 0.001);
  check("genius ridge: recovers true coefficients on noiseless data", approx(synBeta[0]!, 5, 0.05) && approx(synBeta[1]!, 2, 0.05) && approx(synBeta[2]!, -3, 0.05) && approx(synBeta[3]!, 0.5, 0.05), JSON.stringify(synBeta));
  check("genius ridge: predicts training points", approx(ridgePredict(synBeta, synX[10]), synY[10]!, 0.1));
  const synRows: MonthlyRow[] = synX.map((x, i) => ({
    month: `202${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`,
    x: [...x, 0, 0, 0],
    yNextChgBp: synY[i],
  }));
  const synWf = walkForward(synRows, 20, 0.001);
  check("genius walk-forward: linear truth scores high OOS R² vs zero", synWf.oosR2vsZero != null && synWf.oosR2vsZero > 0.9 && synWf.oosN === 20, JSON.stringify(synWf));
  const mkMonthly = (start: number, step: number, n: number) =>
    Array.from({ length: n }, (_, i) => {
      const d = new Date(Date.UTC(2020 + Math.floor(i / 12), i % 12, 15));
      return { date: d.toISOString().slice(0, 10), value: start + step * i };
    });
  const builtRows = buildMonthlyRows({
    tp10: mkMonthly(0.5, 0.01, 24),
    y10: mkMonthly(4.0, 0.02, 24),
    gap: mkMonthly(0.4, 0.01, 24),
    cpi: mkMonthly(260, 0.8, 24),
    oil: mkMonthly(70, 0.5, 24),
  });
  check("genius rows: 24 months -> 10 aligned rows, target = next-month yield change (+2bp)", builtRows.length === 10 && builtRows[0].yNextChgBp === 2, JSON.stringify(builtRows[0]));

  // 39. USD factor: leg sign, regression maths, aligned report, stacked basket.
  check("usd-factor: leg sign by quote and base", usdLegReturn("EUR", "USD", 1.2) === 1.2 && usdLegReturn("USD", "JPY", 1.2) === -1.2 && usdLegReturn("EUR", "GBP", 1.2) === null);
  const xs39 = [-1, -0.5, 0, 0.5, 1, -0.8, 0.3, 0.7, -0.2, 0.4, 0.9, -0.6, 0.1, 0.8, -0.3, 0.6, -0.9, 0.2, 0.5, -0.4, 0.7, -0.1, 0.3, -0.7];
  const ys39 = xs39.map((x) => 2 * x + 0.01);
  const reg39 = regressOnUsd(xs39, ys39);
  check("usd-factor: beta 2, r2 1 on a pure dollar pair", reg39?.beta === 2 && reg39?.r2 === 1 && reg39?.n === 24, JSON.stringify(reg39));
  check("usd-factor: short history -> null", regressOnUsd(xs39.slice(0, MIN_REGRESSION_N - 1), ys39.slice(0, MIN_REGRESSION_N - 1)) === null);
  check("usd-factor: no dollar variation -> null", regressOnUsd(new Array(24).fill(0.1), ys39) === null);
  const mkPair39 = (pair: string, base: string, quote: string, rets: number[]): PairSeries => {
    const m = new Map<string, number>();
    rets.forEach((r, i) => m.set(new Date(Date.UTC(2026, 0, 2 + i)).toISOString().slice(0, 10), r));
    return { pair, base, quote, returns: m };
  };
  const eur39 = mkPair39("EURUSD", "EUR", "USD", xs39);
  const jpy39 = mkPair39("USDJPY", "USD", "JPY", xs39.map((x) => -x));
  const eg39 = mkPair39("EURGBP", "EUR", "GBP", xs39.map((x) => 0.3 * x));
  const factor39 = buildUsdFactorSeries([eur39, jpy39, eg39]);
  check("usd-factor: factor is the average of the two USD legs", factor39.size === 24 && approx(factor39.get([...factor39.keys()][0]!)!, xs39[0]!, 1e-9));
  const rep39 = buildUsdFactor({ series: [eur39, jpy39, eg39], windowDays: 60, stackedPairs: ["EURUSD", "EURGBP"] });
  const eurRow = rep39.rows.find((r) => r.pair === "EURUSD")!;
  const jpyRow = rep39.rows.find((r) => r.pair === "USDJPY")!;
  const egRow = rep39.rows.find((r) => r.pair === "EURGBP")!;
  check("usd-factor: EURUSD loads +1 and USDJPY -1 on the factor", eurRow.beta === 1 && jpyRow.beta === -1 && eurRow.usdSharePct === 100, JSON.stringify([eurRow, jpyRow]));
  check("usd-factor: a cross with no USD leg still loads its true beta", egRow.crossWithoutUsd === true && egRow.beta === 0.3 && egRow.usdSharePct === 100, JSON.stringify(egRow));
  check("usd-factor: stacked basket beta is the mean leg beta, full share", rep39.stacked?.beta === 0.65 && rep39.stacked?.usdSharePct === 100 && rep39.stacked?.n === 24, JSON.stringify(rep39.stacked));
  check("usd-factor: own vol is below total vol", eurRow.pairVolPct != null && eurRow.ownVolPct != null && eurRow.ownVolPct <= eurRow.pairVolPct);
  const bars39 = Array.from({ length: 4 }, (_, i) => ({ tsUtc: Date.UTC(2026, 0, 2 + i), open: 100, high: 100, low: 100, close: 100 + i }));
  const rets39 = dailyReturnsPct(bars39);
  check("usd-factor: daily returns keyed by UTC date", rets39.size === 3 && rets39.has("2026-01-05"));

  // 40. Fixed train/test split: weights stop at 2022-12, every month after is a test.
  const mkHoldRows = (startYear: number, n: number, f: (x: number) => number): MonthlyRow[] =>
    Array.from({ length: n }, (_, i) => {
      const d = new Date(Date.UTC(startYear + Math.floor(i / 12), i % 12, 15));
      const x = (i % 7) - 3;
      return { month: d.toISOString().slice(0, 7), x: [x, ((i * 3) % 5) - 2], yNextChgBp: f(x) };
    });
  check("holdout: split month is 2022-12", HOLDOUT_TRAIN_END === "2022-12");
  const pre40 = mkHoldRows(2019, 48, (x) => 2 * x);
  const post40 = mkHoldRows(2023, 12, (x) => 2 * x);
  const split40 = trainTestSplit([...pre40, ...post40], { lambda: 1e-6 });
  check(
    "holdout: 48 pre months trained, 12 post months tested",
    split40.trainN === 48 && split40.testN === 12 && split40.testStart === "2023-01" && split40.testEnd === "2023-12",
    JSON.stringify(split40)
  );
  check(
    "holdout: same rule after the split -> R2 1, no miss, direction always right",
    split40.oosR2vsZero === 1 && split40.maeModelBp === 0 && split40.signHitPct === 100,
    JSON.stringify(split40)
  );
  const flipped40 = trainTestSplit([...pre40, ...mkHoldRows(2023, 12, (x) => -2 * x)], { lambda: 1e-6 });
  check(
    "holdout: a rule that flips after 2022 still uses pre-2023 weights only",
    flipped40.oosR2vsZero != null && flipped40.oosR2vsZero < 0 && flipped40.signHitPct === 0,
    JSON.stringify(flipped40)
  );
  const short40 = trainTestSplit(mkHoldRows(2023, 12, (x) => x));
  check(
    "holdout: no pre-2023 history -> nulls, counts kept",
    short40.trainN === 0 && short40.testN === 12 && short40.oosR2vsZero === null && short40.maeModelBp === null,
    JSON.stringify(short40)
  );

  // 41. Scaling and tuning: train-only numbers, picked from a fixed grid.
  const scaler41 = fitScaler([[0, 10], [2, 30], [4, 50]]);
  check(
    "tuning: scaler centres and scales each feature",
    scaler41.mean[0] === 2 && scaler41.mean[1] === 30 && approx(scaler41.sd[0], Math.sqrt(8 / 3), 1e-9),
    JSON.stringify(scaler41)
  );
  const raw41 = fitRidgeScaled(pre40, 1e-6);
  check(
    "tuning: scaled fit keeps raw-unit predictions",
    approx(ridgePredict(raw41.beta, pre40[0].x), pre40[0].yNextChgBp, 1e-4),
    JSON.stringify(raw41.beta)
  );
  // 156 train months (2010-01 to 2022-12) is long enough to tune.
  const long41 = mkHoldRows(2010, 156, (x) => 2 * x + ((x * 7) % 3));
  const tuned41 = tuneOnTrain(long41);
  check(
    "tuning: picks a penalty from the grid and a shrink factor from the grid",
    (RIDGE_LAMBDA_GRID as readonly number[]).includes(tuned41.lambda) &&
      (PREDICTION_SHRINK_GRID as readonly number[]).includes(tuned41.shrink) &&
      tuned41.cvR2 != null,
    JSON.stringify({ lambda: tuned41.lambda, shrink: tuned41.shrink, cv: tuned41.cvR2 })
  );
  const pinned41 = tuneOnTrain(long41, { lambda: 7 });
  check(
    "tuning: a pinned penalty is left alone and the forecast is not shrunk",
    pinned41.lambda === 7 && pinned41.shrink === 1 && pinned41.cvR2 === null,
    JSON.stringify({ lambda: pinned41.lambda, shrink: pinned41.shrink, cv: pinned41.cvR2 })
  );
  check("tuning: genius history starts in 1990", GENIUS_OBSERVATION_START === "1990-01-01");
  // The test window must not change the picked weights.
  const a41 = trainTestSplit([...long41, ...post40]);
  const b41 = trainTestSplit([...long41, ...mkHoldRows(2023, 12, (x) => -5 * x)]);
  check(
    "tuning: only train months set lambda, shrink and weights",
    a41.lambda === b41.lambda && a41.shrink === b41.shrink && a41.cvR2Train === b41.cvR2Train,
    JSON.stringify([a41.lambda, a41.shrink, a41.cvR2Train, b41.lambda, b41.shrink, b41.cvR2Train])
  );

  // ── Tweet-derived macro models (07) ──────────────────────────────────────
  // Percentile machinery
  const rising: Pt[] = Array.from({ length: 300 }, (_, i) => ({
    date: new Date(Date.now() - (300 - i) * 86400000).toISOString().slice(0, 10),
    value: 1 + i * 0.01,
  }));
  const risingStat = percentileOfLatest(rising, { windowDays: 365, minObs: 100 });
  check("percentile: rising series ranks 100th pct, z > 1.5", risingStat != null && risingStat.pct === 100 && risingStat.z > 1.5, JSON.stringify(risingStat));
  check("percentile: minObs gate nulls short history", percentileOfLatest(rising.slice(0, 50), { windowDays: 365, minObs: 100 }) == null);
  const fallingRecent: Pt[] = [
    ...Array.from({ length: 200 }, (_, i) => ({ date: new Date(Date.now() - (250 - i) * 86400000).toISOString().slice(0, 10), value: 5 })),
    ...Array.from({ length: 50 }, (_, i) => ({ date: new Date(Date.now() - (50 - i) * 86400000).toISOString().slice(0, 10), value: 1 })),
  ];
  const lowStat = percentileOfLatest(fallingRecent, { windowDays: 365, minObs: 100 });
  check("percentile: recent lows rank low", lowStat != null && lowStat.pct <= 30 && lowStat.z < -1, JSON.stringify(lowStat));

  // 40 months: 2023-01..2026-04 (years driven by floor(i/12))
  const longMonthly = (start: number, step: number): Pt[] =>
    Array.from({ length: 40 }, (_, i) => ({
      date: new Date(Date.UTC(2023 + Math.floor(i / 12), i % 12, 1)).toISOString().slice(0, 10),
      value: start + step * i,
    }));
  const diffRows = buildDifferentialPercentiles({
    EUR: longMonthly(2.5, 0.01),
    USD: longMonthly(4.0, -0.005),
    JPY: longMonthly(1.0, 0.002),
  });
  const eurUsd = diffRows.find((r) => r.pair === "EURUSD");
  check(
    "diff percentiles: EURUSD latest diff = EUR − USD, n = 36",
    eurUsd != null && eurUsd.diff != null && approx(eurUsd.diff, 2.5 + 0.01 * 39 - (4.0 - 0.005 * 39), 0.01) && eurUsd.n === 36,
    JSON.stringify(eurUsd)
  );
  check(
    "diff percentiles: diverging trend ranks high (EUR up, USD down)",
    eurUsd != null && eurUsd.pct != null && eurUsd.pct >= 90 && eurUsd.z != null && eurUsd.z > 1,
    JSON.stringify(eurUsd)
  );
  const shortRows = buildDifferentialPercentiles({ EUR: mkMonthly(2.5, 0.01, 10), USD: mkMonthly(4.0, 0.0, 10) });
  const shortEurUsd = shortRows.find((r) => r.pair === "EURUSD");
  check("diff percentiles: short history nulls honestly", shortEurUsd != null && shortEurUsd.diff == null && shortEurUsd.n == null);

  // Meeting asymmetry — the Dec-16 BoE example: 18bp priced, 25bp step
  const boe = scenarioRows(18, 25);
  check(
    "asymmetry: 18bp priced -> hike +7, hold -18, cut -43",
    boe.find((s) => s.label === "hike")!.surpriseBp === 7 &&
      boe.find((s) => s.label === "hold")!.surpriseBp === -18 &&
      boe.find((s) => s.label === "cut")!.surpriseBp === -43,
    JSON.stringify(boe)
  );
  check("asymmetry: 18bp priced -> dovish risk dominates", asymmetryVerdict(boe) === "dovish_risk_dominates");
  check("asymmetry: sentence carries both surprises + skew", asymmetrySentence(boe, asymmetryVerdict(boe)).includes("+7bp") && asymmetrySentence(boe, asymmetryVerdict(boe)).includes("-18bp") && asymmetrySentence(boe, asymmetryVerdict(boe)).includes("dovish"));
  check("asymmetry: 0bp priced -> hawkish risk dominates (hike = +25 surprise)", asymmetryVerdict(scenarioRows(0, 25)) === "hawkish_risk_dominates");
  check("asymmetry: -10bp priced -> hawkish risk dominates", asymmetryVerdict(scenarioRows(-10, 25)) === "hawkish_risk_dominates");
  check("asymmetry: 12.5bp priced (midpoint) -> balanced", asymmetryVerdict(scenarioRows(12.5, 25)) === "balanced");
  const now = new Date();
  check("meeting hint: past date nulls (staleness guard)", parseMeetingHint("2020-01-01", now) == null);
  check("meeting hint: invalid nulls", parseMeetingHint("not-a-date", now) == null);
  check("meeting hint: future date parses", parseMeetingHint(new Date(now.getTime() + 40 * 86400000).toISOString(), now) != null);
  check("meeting hint: monthsUntil ~13 for +400d", Math.abs(monthsUntil(new Date(now.getTime() + 400 * 86400000), now) - 13.1) < 0.5);

  // Real-yield monitor
  const mkDaily = (start: number, step: number, n: number): Pt[] =>
    Array.from({ length: n }, (_, i) => ({
      date: new Date(Date.now() - (n - i) * 86400000).toISOString().slice(0, 10),
      value: start + step * i,
    }));
  const rym = buildRealYieldMonitor({
    real5: mkDaily(1.5, 0.001, 800),
    real10: mkDaily(2.0, 0.001, 800),
    be5: mkDaily(2.3, 0.0, 800),
    be10: mkDaily(2.4, 0.0, 800),
    ukReal10: 2.3,
    ukAsof: "2026-12-28",
  });
  check(
    "real yields: level + positive 20d change + GB-US diff -50bp",
    rym.us.real10.level != null && approx(rym.us.real10.level, 2.0 + 0.001 * 799, 0.01) &&
      rym.us.real10.chg20dBp != null && rym.us.real10.chg20dBp > 0 &&
      rym.uk.gbUsReal10yDiffBp === -50,
    JSON.stringify({ l: rym.us.real10.level, c: rym.us.real10.chg20dBp, d: rym.uk.gbUsReal10yDiffBp })
  );
  check("real yields: 10Y real percentile ranks high on rising series", rym.us.real10Percentile != null && rym.us.real10Percentile.pct >= 95);

  // Relationship monitor
  check("relationships: 7 defined with unique ids", RELATIONSHIPS.length === 7 && new Set(RELATIONSHIPS.map((r) => r.id)).size === 7);
  check("relationships: every def has a driverFreq", RELATIONSHIPS.every((r) => ["daily", "monthly", "quarterly"].includes(r.driverFreq)));
  check("relationship: stretched when legs oppose the map", classifyRelationship(2, 2, -1) === "stretched");
  check("relationship: aligned when legs follow the map", classifyRelationship(2, -2, -1) === "aligned");
  check("relationship: quiet inside |z| < 1", classifyRelationship(0.5, 2, -1) === "quiet");
  check("relationship: insufficient on nulls", classifyRelationship(null, 2, -1) === "insufficient");
  const upSeries = mkDaily(100, 0.1, 800);
  const relRow = buildRelationshipRow(
    { id: "t", name: "T", assetLabel: "a", driverLabel: "d", dir: -1, asset: { source: "fred", id: "A" }, driver: { source: "fred", id: "D" }, driverFreq: "daily", note: "n" },
    upSeries,
    upSeries
  );
  check(
    "relationship row: divergence = zAsset − dir*zDriver on synthetic legs",
    relRow.asset.z != null && relRow.driver.z != null && relRow.divergence != null && approx(relRow.divergence, relRow.asset.z - -1 * relRow.driver.z, 0.01) && relRow.state === "stretched",
    JSON.stringify(relRow)
  );

  // Financial conditions
  const flatThenHike = [...mkDaily(3.0, 0, 300), ...mkDaily(3.0, 0.004, 120)];
  const chgSeries = rollingChangeSeries(flatThenHike, 91);
  check("impulse: rolling 91d change picks up the hike", chgSeries.length > 10 && chgSeries[chgSeries.length - 1]!.value > 0.3, JSON.stringify(chgSeries.at(-1)));
  const leg = buildImpulseLeg(flatThenHike, "daily");
  check("impulse: hike leg has positive chg3m and high z", leg.chg3m != null && leg.chg3m > 0.3 && leg.z != null && leg.z > 1.2, JSON.stringify(leg));
  const idxBoth = impulseIndex(leg, leg);
  const idxOne = impulseIndex(leg, { chg3m: null, asof: null, z: null, frequency: "monthly" });
  const idxNone = impulseIndex({ chg3m: null, asof: null, z: null, frequency: "daily" }, { chg3m: null, asof: null, z: null, frequency: "daily" });
  check("impulse index: mean of legs, drops missing, null when empty", idxBoth.legsUsed === 2 && approx(idxBoth.index!, leg.z!, 0.01) && idxOne.legsUsed === 1 && approx(idxOne.index!, leg.z!, 0.01) && idxNone.index == null);

  // CB commentary
  check("commentary: speech speaker parsed before comma", parseSpeakerFromTitle("Bowman, Opening Remarks", "speech") === "Bowman");
  check("commentary: statement has no speaker", parseSpeakerFromTitle("Federal Reserve issues FOMC statement", "statement") == null);
  check(
    "commentary: url classification",
    classifyKindFromUrl("https://www.federalreserve.gov/newsevents/speech/bowman20261218a.htm") === "speech" &&
      classifyKindFromUrl("https://www.federalreserve.gov/newsevents/pressreleases/monetary-policy-20261216-a.htm") === "statement" &&
      classifyKindFromUrl("https://www.federalreserve.gov/newsevents/pressreleases/monetary-policy-fomcminutes.htm") === "minutes" &&
      classifyKindFromUrl("https://www.federalreserve.gov/newsevents/pressreleases/enforcement-2026.htm") == null
  );
  const stripped = extractTextFromHtml("<html><style>.x{}</style><body><p>Inflation&nbsp;remains &amp;elevated.</p></body></html>");
  check("commentary: html stripped, entities decoded", stripped === "Inflation remains &elevated.", JSON.stringify(stripped));
  check("commentary: long html capped at 8000", extractTextFromHtml(`<p>${"x".repeat(20000)}</p>`).length === 8000);
  check("commentary: score clamped to [-2,2]", clampScore(2.5) === 2 && clampScore(-3) === -2 && clampScore(1.2) === 1.2);
  check("commentary: confidence clamped to [0,100]", clampConfidence(150) === 100 && clampConfidence(-5) === 0);

  // Reaction model v0 (pure buckets + walk-forward vs baselines).
  check("reaction-model: surprise sign thresholds", surpriseSignOf(0.6) === 1 && surpriseSignOf(-0.6) === -1 && surpriseSignOf(0.49) === null && surpriseSignOf(0) === null);
  const mkObs39 = (i: number, tight: boolean, hot: boolean, follow: boolean): ReactionObs => ({
    ms: 1700000000000 + i * 86400000,
    pair: "EURUSD",
    family: "inflation",
    surpriseZ: hot ? 1.2 : -1.2,
    stance: tight ? "tightening" : "easing",
    fwd1dPct: (hot ? 1 : -1) * (follow ? 1 : -1) * 0.3,
  });
  const obs39: ReactionObs[] = [];
  for (let i = 0; i < 120; i++) {
    const tight = i % 2 === 0;
    const hot = i % 3 !== 0;
    obs39.push(mkObs39(i, tight, hot, tight));
  }
  const buckets39 = fitBuckets(obs39);
  const tightHot39 = buckets39.get(bucketKey(1, "tightening"))!;
  const easeHot39 = buckets39.get(bucketKey(1, "easing"))!;
  check("reaction-model: buckets learn stance-conditional follow rates", tightHot39.hitRateShrunk > 0.75 && easeHot39.hitRateShrunk < 0.45, JSON.stringify({ tightHot39, easeHot39 }));
  const score39 = walkForwardReaction(obs39, 40);
  check("reaction-model: walk-forward beats always-follow on stance-conditional truth", score39.modelHitPct != null && score39.followHitPct != null && score39.modelHitPct > score39.followHitPct && score39.n === 80, JSON.stringify(score39));
  check("reaction-model: too little history -> empty score", walkForwardReaction(obs39.slice(0, 10)).modelHitPct === null);

  // 40. Intervals, release schedules, implications grouping (pure).
  const wi40 = wilsonInterval(9, 10)!;
  check("wilson: 9/10 interval inside [0,1] and below certainty", wi40[0] > 0.5 && wi40[1] < 1 && wi40[0] < 0.9, JSON.stringify(wi40));
  const wiSmall = wilsonInterval(5, 5)!;
  check("wilson: 5/5 still wide (lower bound < 0.65)", wiSmall[0] < 0.65 && wiSmall[1] === 1, JSON.stringify(wiSmall));
  check("wilson: n=0 -> null", wilsonInterval(0, 0) === null);
  check("release-times: London winter 07:00 = 07:00 UTC", zonedTimeToUtc("2026-01-15", "07:00", "Europe/London").toISOString() === "2026-01-15T07:00:00.000Z");
  check("release-times: London summer 07:00 BST = 06:00 UTC", zonedTimeToUtc("2026-07-15", "07:00", "Europe/London").toISOString() === "2026-07-15T06:00:00.000Z");
  check("release-times: Tokyo 08:30 = 23:30 UTC previous day", zonedTimeToUtc("2026-03-20", "08:30", "Asia/Tokyo").toISOString() === "2026-03-19T23:30:00.000Z");
  const next40 = nextScheduledReleases(new Date("2026-12-29T00:00:00Z"), 8);
  check("release-times: next occurrence per schedule (4), sorted, all future", next40.length === 4 && next40.every((r, i) => i === 0 || next40[i - 1].instantUtc <= r.instantUtc) && next40[0].instantUtc > "2026-12-29T00:00:00.000Z", JSON.stringify(next40.map((r) => r.key)));
  const impl40 = buildImplicationsReport([
    { currency: "USD", eventCode: "USD_CPI", direction: "up", outcomeUp: true },
    { currency: "USD", eventCode: "USD_CPI", direction: "up", outcomeUp: false },
    { currency: "USD", eventCode: "USD_CPI", direction: "down", outcomeUp: false },
    { currency: "EUR", eventCode: "EUR_CPI", direction: "none", outcomeUp: true },
    { currency: "EUR", eventCode: "EUR_CPI", direction: "up", outcomeUp: null },
  ]);
  check("implications: groups scored directional calls only, hits counted", impl40.length === 1 && impl40[0].n === 3 && impl40[0].hits === 2 && impl40[0].hitRatePct === 66.7 && impl40[0].ciLoPct != null, JSON.stringify(impl40));

  // 42. Long-history builder (pure): surprises, forward returns, obs assembly.
  const prints42 = Array.from({ length: 30 }, (_, i) => ({
    family: "inflation",
    ms: Date.UTC(2020 + Math.floor(i / 12), i % 12, 13, 13, 30),
    value: i === 29 ? 0.9 : 0.2 + (i % 3) * 0.01,
  }));
  const surprises42 = surprisesFromPrints(prints42);
  check("long-history: surprises only after 12-print window + 5 surprise priors", surprises42.length === 13, `got ${surprises42.length}`);
  check("long-history: final hot print gets large positive z", (surprises42.at(-1)?.z ?? 0) > 2, JSON.stringify(surprises42.at(-1)));
  const bars42 = Array.from({ length: 10 }, (_, i) => ({ ms: Date.UTC(2026, 0, 5 + i), close: 100 + i }));
  const fwd42 = forwardReturnPct(bars42, Date.UTC(2026, 0, 7, 13, 30));
  check("long-history: forward return is EOD->next bar (+1% on +1/day closes ≈ +0.98%)", fwd42 != null && approx(fwd42, 0.9804, 0.01), String(fwd42));
  const lhObs42 = buildLongHistoryObs(
    [{ family: "inflation", ms: Date.UTC(2026, 0, 7, 13, 30), z: 1.5 }],
    { EURUSD: bars42, GBPUSD: bars42 },
  );
  check("long-history: one hot event -> two pair obs, unknown stance", lhObs42.length === 2 && lhObs42.every((o) => o.stance === "unknown" && o.fwd1dPct > 0));

  // 43. ECB curve parser + genius persistence baseline (pure).
  const ecbFix = {
    dataSets: [{ series: { "0:0:0:0:0:0:0": { observations: { "0": [3.022], "1": [3.005] } } } }],
    structure: { dimensions: { time: [{ values: [{ id: "2026-12-29" }, { id: "2026-12-30" }] }] } },
  };
  const ecbParsed43 = parseEcbLatest(ecbFix);
  check("ecb-curve: latest obs parsed from jsondata shape", ecbParsed43?.date === "2026-12-30" && ecbParsed43?.value === 3.005, JSON.stringify(ecbParsed43));
  check("ecb-curve: junk payload -> null", parseEcbLatest({}) === null && parseEcbLatest(null) === null);
  const constRows43: MonthlyRow[] = Array.from({ length: 60 }, (_, i) => ({
    month: `${2020 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`,
    x: [0.5, 0, 0, 0, 0, 0],
    yNextChgBp: 5,
  }));
  const hold43 = trainTestSplit(constRows43, { lambda: 1e-6 });
  check("genius persistence: constant series -> persistence mae 0, R² vs persistence 1", hold43.maePersistenceBp === 0 && hold43.r2VsPersistence === 1, JSON.stringify({ mae: hold43.maePersistenceBp, r2p: hold43.r2VsPersistence }));
  check("genius stability: coefFlips is an array (empty when stable)", Array.isArray(hold43.coefFlips));

  // 41. Alignment check: tick scoring, verdicts, weakest link (pure).
  const alAll = buildAlignment({ pair: "EURUSD", base: "EUR", quote: "USD", lean: "base", surpriseSpread: 0.4, gapChg20dBp: 25, pairLean: "base" });
  check("alignment: 3/3 ticks -> clear", alAll.score === 3 && alAll.verdict === "clear" && alAll.ticks.every((t) => t.ok === true), JSON.stringify(alAll));
  const alTwo = buildAlignment({ pair: "EURUSD", base: "EUR", quote: "USD", lean: "base", surpriseSpread: 0.4, gapChg20dBp: -10, pairLean: "base" });
  check("alignment: 2/3 -> reduced, weakest link names yields", alTwo.verdict === "reduced" && alTwo.weakestLink.startsWith("yields"), JSON.stringify(alTwo));
  const alNone = buildAlignment({ pair: "EURUSD", base: "EUR", quote: "USD", lean: "base", surpriseSpread: null, gapChg20dBp: null, pairLean: null });
  check("alignment: all evidence missing -> stand aside, ticks null not ok", alNone.verdict === "stand aside" && alNone.score === 0 && alNone.ticks.every((t) => t.ok === null));
  const alMixed = buildAlignment({ pair: "GBPUSD", base: "GBP", quote: "USD", lean: "mixed", surpriseSpread: 0.9, gapChg20dBp: 40, pairLean: "base" });
  check("alignment: no proposed direction -> stand aside regardless of ticks", alMixed.verdict === "stand aside" && alMixed.direction === "none");
  const alQuote = buildAlignment({ pair: "USDJPY", base: "USD", quote: "JPY", lean: "quote", surpriseSpread: -0.3, gapChg20dBp: -15, pairLean: "quote" });
  check("alignment: quote-lean sign flips all ticks consistently", alQuote.score === 3 && alQuote.verdict === "clear" && alQuote.direction === "long quote");

  // 44. Official projections and sourced 2027 dates (no bank views mixed in).
  const off44 = getOfficialMacroReport(new Date("2027-01-02T00:00:00Z"));
  const ids44 = off44.institutions.map((p) => p.id);
  check(
    "official projections: five official institutions and no data errors",
    off44.errors.length === 0 && ["fed-sep", "ecb-staff", "boj-outlook", "oecd-eo", "imf-weo"].every((id) => ids44.includes(id)),
    JSON.stringify({ ids: ids44, errors: off44.errors })
  );
  check(
    "official projections: every row matches its columns and a 2027 column exists",
    off44.institutions.every((p) => p.columns.some((c) => c.includes("2027")) && p.rows.every((r) => r.values.length === p.columns.length && r.values.every((v) => v == null || Number.isFinite(v)))),
    JSON.stringify(off44.institutions.map((p) => p.columns))
  );
  check(
    "official projections: not stale on 2 Jan 2027, Fed SEP stale after 17 Mar 2027",
    off44.stale.length === 0 && getOfficialMacroReport(new Date("2027-04-01T00:00:00Z")).stale.some((s) => s.id === "fed-sep"),
    JSON.stringify(off44.stale)
  );
  check(
    "official projections: disclaimer keeps bank views out of models",
    /Bank and market views are not stored here/.test(off44.disclaimer) && /do not feed/.test(off44.disclaimer)
  );
  const cal44 = off44.calendar;
  const ecb44 = cal44.filter((e) => e.institution === "ECB" && e.date);
  const boj44 = cal44.filter((e) => e.institution === "BoJ" && e.date);
  check(
    "2027 calendar: 8 ECB and 8 BoJ decision dates, sorted, https source on every row",
    ecb44.length === 8 && boj44.length === 8 && cal44.every((e) => e.sourceUrl.startsWith("https://")) && cal44.every((e, i) => i === 0 || (cal44[i - 1]!.date ?? cal44[i - 1]!.start ?? "") <= (e.date ?? e.start ?? "")),
    JSON.stringify({ ecb: ecb44.length, boj: boj44.length })
  );
  const jp44 = cal44.filter((e) => e.region === "JP" && e.kind === "election").map((e) => e.date);
  check(
    "2027 calendar: Japan local elections on 11 and 25 April 2027",
    jp44.includes("2027-04-11") && jp44.includes("2027-04-25"),
    JSON.stringify(jp44)
  );
  const windows44 = cal44.filter((e) => e.kind === "window");
  check(
    "2027 calendar: US debt ceiling is a dated window, not a single date",
    windows44.length >= 1 && windows44.every((e) => !e.date && !!e.start && !!e.end && e.start < e.end),
    JSON.stringify(windows44.map((e) => [e.id, e.start, e.end]))
  );

  if (failures > 0) {
    console.error(`\n${failures} check(s) FAILED`);
    process.exit(1);
  }
  console.log("\nAll Quant Macro v2 checks passed.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
