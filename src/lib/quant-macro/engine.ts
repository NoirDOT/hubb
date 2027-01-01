// ─── Macro pipeline orchestrator — port of `main()` from macro_engine_v12.py ──
//
// Steps (mirrors Python main() lines 889-1014):
//   1.  Create a QmMacroRun with status="running"
//   2.  loadFredData()             — may be empty if FRED_API_KEY missing
//   3.  loadCot()                  — may be empty on failure
//   4.  computeCotScores()         — derives scores + details from COT records
//   5.  computeMomentumScores()    — 8 FX ETFs via Yahoo (120d)
//   6.  computeCommodityScores()   — 5 commodity tickers via Yahoo (60d)
//   7.  computeMacroFundamentals()  — extract per-currency fundamentals from FRED
//   8.  buildComposite()            — 4-pillar weighted sum
//   9.  buildCentralBanks()         — derive bias + narrative from policy_path_3m
//   10. computeBestPairs()           — top 8 pairs by score diff
//   11. computePairAnalysis()        — 8 display pairs with score/label/bias/note
//   11b. attachPairTickets()         — entry / stop / target / size per pair
//   12. computeIntermarket()         — 9 Yahoo correlations (35d)
//   13. computeRegime()              — VIX/SPX/Gold via Yahoo + HY OAS from FRED
//   14. computeFearGreed()
//   15. computeRiskSentiment()
//   16. fetchNews()                  — 12 RSS feeds
//   17. fetchCalendar()             — ForexFactory today + tomorrow
//   18. Build economic_data per currency
//   19. Assemble MacroDataPayload
//   20. saveMacroSnapshot()
//   21. Update QmMacroRun to status="success" with counts + durationMs
//   22. Return { payload, source: "live", runId }
//
// Wrap each external fetch in try/catch — never throw, always degrade.

import { BIAS_THRESHOLD, CURRENCIES } from "./constants";
import { loadCotWithSource, computeCotScores, type CotSource } from "./cot";
import { loadFredData } from "./fred";
import {
  buildComposite,
  computeCommodityScores,
  computeMacroFundamentals,
  computeMomentumScores,
} from "./composite";
import { buildCentralBanks } from "./central-banks";
import { computeBestPairs, computePairAnalysis } from "./pair-analysis";
import { attachPairTickets } from "./pair-ticket";
import { computeFlowFactors } from "./flow-score";
import { computeLiquidityForce } from "./liquidity";
import { buildPlaybooks, eventGuards } from "./playbook";
import type { PairStateLabel, PendingState } from "./pair-state";
import { db } from "@/lib/db";
import { computeIntermarket } from "./intermarket";
import {
  computeFearGreed,
  computeRegime,
  computeRiskSentiment,
  fetchCryptoFearGreed,
} from "./regime";
import { fetchNews } from "./news";
import { fetchCalendar } from "./calendar";
import {
  saveMacroSnapshot,
  saveMacroRun,
  updateMacroRun,
} from "./persist";
import { fetchImpliedPathProxy } from "./implied-path";
import { getPolicyRates } from "./policy-rates";
import { getOfficialFundamentals } from "./official-fundamentals";
import { getRiskLimits } from "@/lib/edgelog/risk-settings";
import { maybeNotifyBoth } from "./notifier-discord";
import type {
  EconomicDataCcy,
  MacroDataPayload,
} from "./types";

function nowTimestamp(): string {
  // Python: datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S UTC")
  // We use a UTC ISO string and slice to "YYYY-MM-DD HH:MM:SS UTC"
  return (
    new Date()
      .toISOString()
      .replace("T", " ")
      .slice(0, 19) + " UTC"
  );
}

/**
 * Run the full macro pipeline and persist the result.
 *
 * Returns `{ payload, source: "live", runId }` on success. If the entire
 * pipeline throws, the caller should fall back to the bundled sample JSON
 * (we don't do that here — we re-throw so the route handler can decide).
 */
export async function runMacroPipeline(): Promise<{
  payload: MacroDataPayload;
  source: "live";
  runId: string;
}> {
  const startMs = Date.now();
  const fredApiKeyPresent = Boolean(process.env.FRED_API_KEY);

  // 1. Create run record
  const runId = await saveMacroRun({
    pipeline: "macro",
    fredApiKeyPresent,
    status: "running",
  });

  console.log("\n" + "=".repeat(60));
  console.log("  MACRO BIAS ENGINE — TypeScript port (Phase 1)");
  console.log("  " + nowTimestamp());
  console.log("=".repeat(60));

  // Counts we'll report at the end
  let cotRowsFetched = 0;
  let newsItemsFetched = 0;
  let calendarEvents = 0;

  try {
    // 2. FRED data
    console.log("\n[1] Loading FRED macro data...");
    const fredData = await loadFredData();

    // 3. COT
    console.log("\n[2] Loading COT positioning data...");
    const { records: cotRecords, source: cotSource, fromCache: cotFromCache } = await loadCotWithSource();
    cotRowsFetched = cotRecords.length;
    console.log(`  [COT] source=${cotSource} fromCache=${cotFromCache} records=${cotRowsFetched}`);

    // 4. COT scores
    console.log("\n[3] Computing COT scores...");
    const { scores: cotScores, details: cotDetails } = computeCotScores(cotRecords);

    // 5. Momentum
    console.log("\n[4] Computing momentum scores (Yahoo 120d)...");
    const momScores = await computeMomentumScores();

    // 6. Commodity
    console.log("\n[5] Computing commodity scores (Yahoo 60d)...");
    const commodityScores = await computeCommodityScores();
    // commodityScores feeds into sentiment indirectly via the cot+momentum
    // composite — keep it for parity with Python (used implicitly through
    // the same record). We log it for visibility.
    console.log(
      `  [COMM] commodity scores: ${JSON.stringify(commodityScores)}`
    );

    // 6b. Implied policy-path proxy (USD, free SOFR futures via Yahoo).
    // Null is fine — USD monetary then uses realised path + real rate only.
    const impliedPathUsd = await fetchImpliedPathProxy().catch(() => null);
    if (impliedPathUsd) {
      console.log(
        `  [IMPLIED] USD front ${impliedPathUsd.implied_rates_pct[0]}% → deferred ${impliedPathUsd.implied_rates_pct[1]}% (expected 3m change ${impliedPathUsd.expected_change_3m_pp}pp, proxy)`,
      );
    } else {
      console.log("  [IMPLIED] USD path proxy unavailable this run — using realised path only");
    }

    // 6c. Official policy rates (BoC, RBA, SNB, BIS) for the five currencies
    // whose FRED series went stale. Never throws; failed rows stay null.
    console.log("\n[5b] Loading official policy rates...");
    const policyRates = await getPolicyRates().catch(() => null);
    if (policyRates) {
      for (const ccy of CURRENCIES) {
        const r = policyRates.rates[ccy];
        if (r?.value != null) console.log(`  [RATE] ${ccy} ${r.value}% as of ${r.date} — ${r.source}`);
      }
      if (policyRates.errors.length) console.log(`  [RATE] errors: ${policyRates.errors.join("; ")}`);
    }

    // 6d. Official CPI (OECD), EUR unemployment (Eurostat) and NZD GDP (Stats NZ).
    console.log("\n[5c] Loading official CPI / unemployment / NZ GDP...");
    const officialFundamentals = await getOfficialFundamentals().catch(() => null);
    if (officialFundamentals) {
      for (const ccy of CURRENCIES) {
        const row = officialFundamentals.byCcy[ccy];
        const cpi = row?.cpi?.points;
        const unemp = row?.unemp?.points;
        const gdp = row?.gdp?.points;
        if (cpi?.length) console.log(`  [CPI] ${ccy} ${cpi[cpi.length - 1]!.value} as of ${cpi[cpi.length - 1]!.date} — ${row!.cpi!.source}`);
        if (unemp?.length) console.log(`  [UNEMP] ${ccy} ${unemp[unemp.length - 1]!.value}% as of ${unemp[unemp.length - 1]!.date} — ${row!.unemp!.source}`);
        if (gdp?.length) console.log(`  [GDP] ${ccy} ${gdp[gdp.length - 1]!.value}% as of ${gdp[gdp.length - 1]!.date} — ${row!.gdp!.source}`);
      }
      if (officialFundamentals.errors.length) {
        console.log(`  [OFFICIAL] errors: ${officialFundamentals.errors.join("; ")}`);
      }
    }

    // 7. Macro fundamentals
    console.log("\n[6] Computing macro fundamentals...");
    const {
      monetary_sc,
      inflation_sc,
      growth_sc,
      details,
      sources: fieldSources,
      asOf: fieldAsOf,
      warnings: dataWarnings,
    } = await computeMacroFundamentals(fredData, {
      usdImpliedPath3m: impliedPathUsd?.expected_change_3m_pp ?? null,
      policyRates,
      officialFundamentals,
    });
    if (officialFundamentals?.errors.length) {
      for (const err of officialFundamentals.errors) {
        dataWarnings.push(`Official fundamentals: ${err}`);
      }
    }

    // 8. Composite
    console.log("\n[7] Building composite scores (5-pillar weighted)...");
    const { composite, attribution } = buildComposite(
      monetary_sc,
      inflation_sc,
      growth_sc,
      cotScores,
      momScores
    );

    // 9. Central banks
    console.log("\n[8] Building central bank stances...");
    const rateMeta: Record<string, { date: string | null; source: string | null; note: string | null }> = {};
    for (const ccy of CURRENCIES) {
      const r = policyRates?.rates?.[ccy];
      rateMeta[ccy] = {
        date: r?.value != null ? r.date : fieldAsOf?.[ccy]?.rate ?? null,
        source: r?.value != null ? r.source : null,
        note: r?.value != null ? r.note : null,
      };
    }
    const centralBanks = buildCentralBanks(details, fieldSources, rateMeta);

    // 10. Best pairs
    console.log("\n[9] Computing best pairs...");
    const bestPairs = computeBestPairs(composite, cotDetails);

    // 11. Pair analysis
    console.log("\n[10] Computing pair analysis...");
    const pairAnalysis = computePairAnalysis(composite, centralBanks, cotDetails);

    // 10b-0. Calendar + playbooks. Needed before the tickets: a high-impact
    // release blocks a new entry, so the ticket must know about it.
    console.log("\n[10b] Fetching calendar + playbooks (ForexFactory)...");
    const calendar = await fetchCalendar();
    calendarEvents = calendar.length;
    const playbooks = buildPlaybooks(calendar);
    const guards = eventGuards(playbooks);
    console.log(`  [CAL] ${calendar.length} events, ${playbooks.length} playbooks, ${Object.keys(guards).length} live guard(s)`);

    // 10b-1. Cross-market flows (one Yahoo call, 8 linked markets).
    console.log("\n[10c] Reading cross-market flows...");
    const flowFactors = await computeFlowFactors();
    console.log(
      `  [FLOW] usd ${flowFactors.usd} | risk ${flowFactors.risk} | ${flowFactors.legs.length}/8 markets read`
    );
    // 10b-2. Liquidity backdrop (free FRED: Fed balance sheet + HY spread).
    console.log("\n[10c2] Reading the liquidity backdrop...");
    const liquidity = await computeLiquidityForce();
    if (!liquidity) {
      dataWarnings.push("Data break: Liquidity force unavailable (WALCL / HY spread)");
    }

    const previousStates = await loadPreviousPairStates();

    // 11b. Trade tickets (price-based entry / stop / target / size)
    console.log("\n[10d] Building trade tickets (Yahoo 120d prices + ATR)...");
    const liveRates: Record<string, number | null> = {};
    for (const ccy of CURRENCIES) {
      const rateSrc = fieldSources[ccy]?.current_rate;
      liveRates[ccy] =
        rateSrc === "fred" || rateSrc === "official"
          ? details[ccy]?.current_rate ?? null
          : null;
    }
    // Sizing from the journal's own risk settings (DB → env → $10k/0.5%
    // default), so tickets and the guided card always agree on risk.
    const riskLimits = await getRiskLimits().catch(() => null);
    const ticketedPairs = await attachPairTickets(bestPairs, {
      attribution: attribution as unknown as Record<string, Record<string, number>>,
      composite,
      rates: liveRates,
      cotDetails,
      flowFactors,
      guards,
      previousStates,
    }, riskLimits ? { accountEquity: riskLimits.equity, riskPct: riskLimits.perTradePct } : {});
    const ticketCount = ticketedPairs.filter((p) => p.ticket).length;
    console.log(`  [TICKET] ${ticketCount}/${ticketedPairs.length} pairs have a ticket`);

    // 10e. Publish the state per pair, so the next run can confirm a change.
    const pairStates: Record<
      string,
      { state: PairStateLabel; pending?: PendingState }
    > = {};
    for (const p of ticketedPairs) {
      const t = p.ticket;
      if (!t) continue;
      pairStates[t.pair] = { state: t.state, pending: t.state_pending };
    }

    // 10f. Data health. Every free source can fail and return nothing without
    // an error. A dead feed looks like a calm market, so name the breaks here
    // and carry them into data_quality.warnings for the page to show.
    const healthBreaks: string[] = [];
    if (cotRowsFetched < 400) healthBreaks.push(`COT rows low: ${cotRowsFetched} (expected 1000+)`);
    if (calendarEvents < 20) healthBreaks.push(`Calendar events low: ${calendarEvents}`);
    // News count is checked after fetchNews below — checking it here always
    // read 0 and pushed a false "News items low: 0" warning into every payload.
    if (flowFactors.legs.length < 6) healthBreaks.push(`Flow markets read: ${flowFactors.legs.length}/8`);
    if (ticketCount < ticketedPairs.length / 2) {
      healthBreaks.push(`Tickets built: ${ticketCount}/${ticketedPairs.length}`);
    }
    if (Math.abs(cotScores["USD"] ?? 0) < 1e-9) {
      healthBreaks.push("USD COT is 0: CFTC stopped reporting the dollar index after Feb 2022");
    }
    for (const h of healthBreaks) console.warn(`  [HEALTH] ${h}`);
    dataWarnings.push(...healthBreaks.map((h) => `Data break: ${h}`));

    // 12. Intermarket
    console.log("\n[11] Computing intermarket (Yahoo 35d)...");
    const intermarket = await computeIntermarket();

    // 13. Regime
    console.log("\n[12] Computing regime (VIX/SPX/Gold + HY OAS)...");
    const regime = await computeRegime(fredData);

    // 14. Equity risk-appetite proxy (VIX + S&P) + canonical Crypto Fear & Greed.
    // These are different gauges and must never be substituted for each other.
    const fearGreed = computeFearGreed(regime.vix, regime.spx_chg);
    const cryptoFearGreed = await fetchCryptoFearGreed();

    // 15. Risk sentiment
    const riskSentiment = computeRiskSentiment(
      regime.vix,
      regime.spx_chg,
      regime.gold_chg,
      regime.hy_oas
    );

    // 16. News
    console.log("\n[13] Fetching news (12 RSS feeds)...");
    const news = await fetchNews();
    newsItemsFetched = news.length;
    if (newsItemsFetched < 5) {
      dataWarnings.push(`Data break: News items low: ${newsItemsFetched}`);
    }

    // 17. Calendar — already fetched in step 10b (the tickets need it).

    // 18. Build economic_data per currency
    console.log("\n[15] Building economic_data per currency...");
    const economicData: Record<string, EconomicDataCcy> = {};
    for (const ccy of CURRENCIES) {
      const d = details[ccy] || {};
      const comp = composite[ccy] ?? 0;
      const bias: EconomicDataCcy["bias"] =
        comp > BIAS_THRESHOLD
          ? "Bullish"
          : comp < -BIAS_THRESHOLD
            ? "Bearish"
            : "Neutral";
      economicData[ccy] = {
        bias,
        composite: Math.round(comp * 1000) / 1000,
        attribution: attribution[ccy] || {
          Monetary: 0,
          Inflation: 0,
          Growth: 0,
          Sentiment: 0,
        },
        indicators: {
          // Missing fundamentals are null ("n/a" in the UI), never 0 — a
          // fabricated 0.0% CPI/GDP read as real data in every consumer.
          "CPI YoY": { current: d.cpi_yoy ?? null, unit: "%" },
          "GDP Growth": { current: d.gdp_yoy ?? null, unit: "%" },
          Unemployment: { current: d.unemp ?? null, unit: "%" },
          "Policy Rate": { current: d.current_rate ?? 0, unit: "%" },
          "10Y Yield": { current: d.yield10y ?? null, unit: "%" },
          "CPI m/m pace": { current: d.cpi_mom3_avg ?? null, unit: "%/mo" },
          "GDP trend next": { current: d.gdp_yoy_next_trend ?? null, unit: "%" },
          "Policy Path (3M)": {
            current: Math.round((d.policy_path_3m ?? 0) * 1000) / 10,
            unit: "bp",
          },
        },
      } as unknown as EconomicDataCcy;
    }

    // 19. Assemble payload
    console.log("\n[16] Assembling JSON payload...");
    const payload: MacroDataPayload = {
      timestamp: nowTimestamp(),
      regime: {
        regime_label: regime.regime_label,
        vix: regime.vix,
        hy_oas: regime.hy_oas,
        spx_chg: regime.spx_chg,
        gold_chg: regime.gold_chg,
        data_complete: regime.data_complete ?? true,
        p_risk_off: regime.p_risk_off ?? null,
      },
      composite,
      attribution,
      cot: cotDetails as any,
      central_banks: centralBanks,
      economic_data: economicData as any,
      risk_sentiment: {
        // Equity risk-appetite proxy (VIX + S&P 4-session change) — NOT the
        // canonical Fear & Greed Index. Kept under fear_greed for compatibility.
        fear_greed: fearGreed,
        crypto_fear_greed: cryptoFearGreed,
        bullish_factors: riskSentiment.bullish_factors,
        bearish_factors: riskSentiment.bearish_factors,
      },
      news,
      calendar,
      intermarket,
      best_pairs: ticketedPairs,
      pair_analysis: pairAnalysis as any,
      calendar_playbooks: playbooks,
      flow_factors: flowFactors,
      liquidity: liquidity ?? undefined,
      pair_states: pairStates,
      _cotSource: cotSource,
      implied_path_usd: impliedPathUsd ?? null,
      data_quality: {
        fred_key_present: fredApiKeyPresent,
        fred_currencies_live: CURRENCIES.filter((c) =>
          Object.values(fieldSources[c] ?? {}).some(
            (s) => s === "fred" || s === "official",
          )
        ).length,
        field_sources: fieldSources,
        field_asof: fieldAsOf,
        cot_asof: cotRecords.length
          ? cotRecords.reduce((m, r) => (String(r.date).slice(0, 10) > m ? String(r.date).slice(0, 10) : m), "")
          : undefined,
        pillars:
          "composite: monetary, inflation, growth, sentiment. liquidity is read as a backdrop (free FRED), not in the composite.",
        warnings: dataWarnings,
      },
    } as unknown as MacroDataPayload;

    // 20. Save snapshot
    console.log("\n[17] Persisting snapshot...");
    await saveMacroSnapshot(payload, "live");

    const durationMs = Date.now() - startMs;

    // 21. Update run → success
    await updateMacroRun(runId, {
      status: "success",
      cotRowsFetched,
      newsItemsFetched,
      calendarEvents,
      durationMs,
      finishedAt: new Date(),
    });

    console.log(`\n  ✅ Macro pipeline complete in ${durationMs}ms`);
    console.log(`     Regime: ${regime.regime_label} | VIX ${regime.vix}`);
    console.log(`     News: ${newsItemsFetched} | Calendar: ${calendarEvents}`);
    console.log(`     COT records: ${cotRowsFetched}`);
    if (ticketedPairs[0]) {
      const t = ticketedPairs[0].ticket;
      console.log(
        `     Top setup: ${ticketedPairs[0].pair} (diff ${ticketedPairs[0].score_diff}, ${ticketedPairs[0].confidence})`
      );
      if (t) {
        console.log(
          `     Ticket: entry ${t.entry} stop ${t.stop} target ${t.target} ${t.lots} lots (risk $${t.risk_usd})`
        );
        console.log(
          `     Read: ${t.state} / ${t.action} | flows ${t.flow_score} (${t.flow_label})`
        );
      }
    }
    console.log("=".repeat(60) + "\n");

    // 22. Feature-edge backtest — DISABLED on auto-run.
    //
    // The fire-and-forget POST to /api/quant-macro/run-edge is heavy when the
    // Python backtest service isn't running — it falls back to the TS port
    // which runs 352 permutation tests × 1000 permutations each inside the
    // Next.js dev-server process and OOM-kills the 4GB sandbox box. The user
    // can manually trigger the feature-edge backtest from the Quant Macro →
    // Feature Edge Backtest page when they actually need fresh edge data.
    //
    // To re-enable on production deployments where the Python backtest-svc
    // is up (port 8002) and the box has headroom, set the env flag
    // AUTO_RUN_EDGE_BACKTEST=true.
    if (process.env.AUTO_RUN_EDGE_BACKTEST === "true") {
      try {
        const edgeUrl = `http://localhost:${process.env.PORT || 3000}/api/quant-macro/run-edge`;
        console.log("[18] Triggering feature-edge backtest (fire-and-forget HTTP)...");
        fetch(edgeUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        }).then((r) => {
          console.log(`  [EDGE] backtest triggered — HTTP ${r.status}`);
        }).catch((e: unknown) => {
          console.warn(`  [EDGE] backtest trigger failed (non-fatal): ${e instanceof Error ? e.message : String(e)}`);
        });
      } catch (edgeErr: unknown) {
        const edgeMsg = edgeErr instanceof Error ? edgeErr.message : String(edgeErr);
        console.warn(`  [EDGE] feature-edge trigger setup failed (non-fatal): ${edgeMsg}`);
      }
    } else {
      console.log("[18] Feature-edge backtest auto-trigger skipped (set AUTO_RUN_EDGE_BACKTEST=true to enable)");
    }

    // 23. Auto-notify (Discord + Telegram) if env flag is set.
    //    Default off — opt-in via AUTO_NOTIFY_AFTER_MACRO_RUN=true.
    if (process.env.AUTO_NOTIFY_AFTER_MACRO_RUN === "true") {
      try {
        const notify = await maybeNotifyBoth(payload);
        console.log(
          `  [NOTIFY] discord=${notify.discord.ok ? "ok" : "skip"} telegram=${notify.telegram.ok ? "ok" : "skip"} logId=${notify.logId || "(none)"}`
        );
      } catch (notifyErr: unknown) {
        const msg = notifyErr instanceof Error ? notifyErr.message : String(notifyErr);
        console.warn(`  [NOTIFY] maybeNotifyBoth failed: ${msg}`);
      }
    }

    return { payload, source: "live", runId };
  } catch (e: unknown) {
    const durationMs = Date.now() - startMs;
    const errMsg = (e instanceof Error ? e.message : String(e));
    console.error(`\n  ❌ Macro pipeline failed: ${errMsg}`);
    await updateMacroRun(runId, {
      status: "failed",
      cotRowsFetched,
      newsItemsFetched,
      calendarEvents,
      durationMs,
      error: errMsg,
      finishedAt: new Date(),
    });
    throw e;
  }
}

/**
 * Reads the states published by the last run, so a new state must confirm on
 * 3 runs before it replaces the old one. Never throws: an empty map just means
 * every pair starts fresh.
 */
async function loadPreviousPairStates(): Promise<
  Record<string, { state: PairStateLabel; pending?: PendingState }>
> {
  try {
    const row = await db.qmMacroSnapshot.findUnique({ where: { id: "current" } });
    if (!row) return {};
    const payload = JSON.parse(row.payload) as {
      pair_states?: Record<string, { state: PairStateLabel; pending?: PendingState }>;
    };
    return payload.pair_states ?? {};
  } catch (e: unknown) {
    console.warn(
      `  [STATE] previous states not loaded: ${e instanceof Error ? e.message : String(e)}`
    );
    return {};
  }
}
