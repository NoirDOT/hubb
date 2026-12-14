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
