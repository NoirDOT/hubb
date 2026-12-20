// ─── Regime detection — port of `compute_regime()` from macro_engine_v12.py ──
//
// Python lines 594-626. Fetches ^VIX, ^GSPC, GC=F (10d period) via yfinance,
// reads `credit_hy` from `fredData["USD"]["credit_hy"]` (last value), then
// applies the threshold logic.
//
// We use `fetchYahooMulti` (concurrency-limited) for the 3 Yahoo tickers.
// All other logic (thresholds, score, label) is faithful to Python.

import { fetchYahooMulti } from "./yahoo-fetch";
import { classifyRegime, fitMarkov2State } from "@/lib/fractal/markov";
import type { FredDataMap, RegimeResult, RiskSentimentResult } from "./types";

const FETCH_PERIOD_DAYS = 260; // ~180 trading days: levels use the tail, Markov fit uses the series

function safeLast(values: number[]): number {
  for (let i = values.length - 1; i >= 0; i--) {
    if (Number.isFinite(values[i])) return values[i];
  }
  return 0;
}

/**
 * Compute the current risk regime.
 *
 * Fetches ^VIX, ^GSPC, GC=F via Yahoo (10d period). Reads `credit_hy` from
 * the FRED data map (USD). Returns all values needed for downstream
 * fear/greed + risk-sentiment computation.
 */
export async function computeRegime(fredData: FredDataMap): Promise<RegimeResult> {
  let hyOas = 0.0;
  let vix = 17.0;
  let vixAvailable = false;
  let pRiskOff: number | null = null;
  let spxChg = 0.0;
  let goldChg = 0.0;

  // ── HY OAS from FRED (BAMLH0A0HYM2) ────────────────────────────────────
  // HY OAS spreads are never 0 in practice (they are ~2–6%); a 0 here means
  // "no data", not "perfect credit". Track availability explicitly: a regime
  // label computed from missing inputs used to default to RISK_ON, which is
  // fail-open — dead feeds looked like calm markets. It now reads UNKNOWN.
  let hyAvailable = false;
  const usdCreditHy = fredData["USD"]?.["credit_hy"];
  if (Array.isArray(usdCreditHy) && usdCreditHy.length > 0) {
    // safe_last
    for (let i = usdCreditHy.length - 1; i >= 0; i--) {
      const v = usdCreditHy[i].value;
      if (Number.isFinite(v)) {
        hyOas = Math.round(v * 10) / 10;
        hyAvailable = true;
        break;
      }
    }
  }

  // ── VIX, SPX, Gold via Yahoo (10d period) ──────────────────────────────
  const period2 = new Date();
  const period1 = new Date(period2.getTime() - FETCH_PERIOD_DAYS * 24 * 60 * 60 * 1000);
  try {
    const prices = await fetchYahooMulti(
      ["^VIX", "^GSPC", "GC=F"],
      { period1, period2, interval: "1d" }
    );

    const vixCandles = prices["^VIX"] || [];
    if (vixCandles.length > 0) {
      const lastFiniteVix = vixCandles.map((c) => c.close).filter((v) => Number.isFinite(v));
      if (lastFiniteVix.length > 0) {
        vix = Math.round(safeLast(vixCandles.map((c) => c.close)) * 10) / 10;
        vixAvailable = true;
      }
    }

    const spxCandles = prices["^GSPC"] || [];
    if (spxCandles.length >= 5) {
      const last = spxCandles[spxCandles.length - 1].close;
      const back = spxCandles[spxCandles.length - 5].close;
      if (back && Number.isFinite(last) && Number.isFinite(back) && back !== 0) {
        spxChg = Math.round((last / back - 1) * 10000) / 100;
      }
    }

    // Markov-switching bear probability on SPX daily log-returns (same
    // Hamilton-filter machinery as the fractal module). With <120 returns
    // or a failed fit this stays null and the threshold label stands alone.
    if (spxCandles.length >= 130) {
      const spxReturns: number[] = [];
      for (let i = 1; i < spxCandles.length; i++) {
        const prev = spxCandles[i - 1]!.close;
        const cur = spxCandles[i]!.close;
        if (prev > 0 && cur > 0 && Number.isFinite(prev) && Number.isFinite(cur)) {
          spxReturns.push(Math.log(cur / prev));
        }
      }
      try {
        const fit = fitMarkov2State(spxReturns, { minLen: 120 });
        if (fit.status === "ok") {
          const cls = classifyRegime(fit);
          if (cls) pRiskOff = Math.round(Math.min(1, Math.max(0, cls.currentBearProb)) * 1000) / 1000;
        }
      } catch {
        pRiskOff = null;
      }
    }

    const goldCandles = prices["GC=F"] || [];
    if (goldCandles.length >= 5) {
      const last = goldCandles[goldCandles.length - 1].close;
      const back = goldCandles[goldCandles.length - 5].close;
      if (back && Number.isFinite(last) && Number.isFinite(back) && back !== 0) {
        goldChg = Math.round((last / back - 1) * 10000) / 100;
      }
    }
  } catch (e: unknown) {
    console.warn(`  [REGIME] Yahoo fetch failed: ${(e instanceof Error ? e.message : String(e))}`);
  }

  // ── Score thresholds ───────────────────────────────────────────────────
  //
  // FRED's BAMLH0A0HYM2 series is in PERCENT (e.g. 3.4 means 3.4%, or 340bps).
  // The previous thresholds compared percent to bps (hyOas > 500 / > 400),
  // which is always false — so the HY OAS branch never fired and the regime
  // score was driven solely by VIX (max +35). Score >= 55 (required for
  // RISK_OFF) was unattainable, so the regime could NEVER classify RISK_OFF
  // even when credit spreads were blowing out. Caught in the second audit.
  //
  // New thresholds are in percent (5% / 4% — credit stress / elevated).
  // Mirrors the Python original's intent but with the correct units.
  let score = 0;
  if (hyOas > 5) score += 40;
  else if (hyOas > 4) score += 25;

  if (vix > 30) score += 35;
  else if (vix > 20) score += 20;
  else if (vix < 15) score -= 15;

  score = Math.max(0, Math.min(100, score));

  const dataComplete = hyAvailable && vixAvailable;
  let label: RegimeResult["regime_label"];
  if (!dataComplete) label = "UNKNOWN";
  else if (score >= 55) label = "RISK_OFF";
  else if (score <= 20) label = "RISK_ON";
  else label = "NEUTRAL";

  return {
    regime_label: label,
    vix,
    hy_oas: hyOas,
    spx_chg: spxChg,
    gold_chg: goldChg,
    data_complete: dataComplete,
    p_risk_off: pRiskOff,
  };
}

// ─── Equity risk-appetite proxy gauge (port of Python lines 927-930) ────
//
// `max(0, min(100, int(50 - (vix - 20) * 2 + spxChg * 10)))`
// Python uses `int(...)` (truncation), then ties on boundaries.
//
// HONESTY NOTE: this is NOT the canonical Fear & Greed Index. It is a
// homemade proxy from the VIX level and the 4-session S&P change, so a calm
// VIX plus an equity rally prints "Extreme Greed" even when crypto/the
// canonical index reads Extreme Fear. UI and briefings must label it as a
// proxy. The canonical index is fetched separately below.
export function computeFearGreed(
  vix: number,
  spxChg: number
): { value: number; label: string } {
  const raw = 50 - (vix - 20) * 2 + spxChg * 10;
  const v = Math.max(0, Math.min(100, Math.trunc(raw)));

  let label: string;
  if (v > 80) label = "Extreme Greed";
  else if (v > 60) label = "Greed";
  else if (v > 40) label = "Neutral";
  else if (v > 20) label = "Fear";
  else label = "Extreme Fear";

  return { value: v, label };
}

export interface CryptoFearGreed {
  value: number;
  label: string;
  /** ISO date (UTC) of the latest daily reading. */
  asof: string;
}

/**
 * Canonical Crypto Fear & Greed Index from alternative.me (free, no key).
 * Returns null on any failure — callers must treat null as "unavailable",
 * never substitute the equity proxy above under this name.
 */
export async function fetchCryptoFearGreed(): Promise<CryptoFearGreed | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch("https://api.alternative.me/fng/?limit=1", {
      headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0 (compatible; MacroBiasBot/1.0)" },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      data?: Array<{ value?: string; value_classification?: string; timestamp?: string }>;
    };
    const row = json?.data?.[0];
    const value = Number(row?.value);
    if (!row || !Number.isFinite(value)) return null;
    const ts = Number(row.timestamp);
    return {
      value,
      label: String(row.value_classification ?? ""),
      asof: Number.isFinite(ts) ? new Date(ts * 1000).toISOString().slice(0, 10) : "",
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

// ─── Risk sentiment factor rules (port of Python lines 932-945) ─────────
export function computeRiskSentiment(
  vix: number,
  spxChg: number,
  goldChg: number,
  hyOas: number
): RiskSentimentResult {
  const bullish: { text: string }[] = [];
  const bearish: { text: string }[] = [];

  // spx_chg > 0 → bullish
  if (spxChg > 0) {
    bullish.push({
      text: `S&P 500 +${spxChg.toFixed(2)}% — risk appetite healthy`,
    });
  }
  // gold_chg > 1 → bearish (inflation hedge demand)
  if (goldChg > 1) {
    bearish.push({
      text: `Gold +${goldChg.toFixed(2)}% — inflation hedging demand`,
    });
  }
  // vix < 18 → bullish, else bearish
  if (vix < 18) {
    bullish.push({
      text: `VIX ${vix} — contained volatility, markets calm`,
    });
  } else {
    bearish.push({
      text: `VIX ${vix} — elevated; watch for risk-off shift`,
    });
  }
  // hy_oas > 4 → bearish, else bullish (percent, not bps — see comment above)
  if (hyOas > 4) {
    bearish.push({
      text: `HY OAS ${hyOas.toFixed(2)}% — credit stress elevated`,
    });
  } else {
    bullish.push({
      text: `HY OAS ${hyOas.toFixed(2)}% — credit conditions healthy`,
    });
  }

  return { bullish_factors: bullish, bearish_factors: bearish };
}


// MACROSYNERGY: GMM Regime Classifier (classifying-market-regimes)
export interface GMMResult { currentState: number; probability: number; regimeLabel: "RISK_ON" | "RISK_OFF" | "TRANSITION"; }
function gaussianPDF(x: number, mean: number, variance: number): number { return variance <= 0 ? 0 : (1 / Math.sqrt(2 * Math.PI * variance)) * Math.exp(-((x - mean) ** 2) / (2 * variance)); }
export function classifyRegimeGMM(returns: number[], nStates: number = 2, maxIter: number = 50): GMMResult {
  if (!returns || returns.length < 10) return { currentState: -1, probability: 0, regimeLabel: "TRANSITION" };
  const sorted = [...returns].sort((a, b) => a - b); const chunkSize = Math.floor(sorted.length / nStates);
  const states: { mean: number; variance: number; weight: number }[] = [];
  for (let i = 0; i < nStates; i++) { const chunk = sorted.slice(i * chunkSize, (i + 1) * chunkSize); const mean = chunk.reduce((s, x) => s + x, 0) / (chunk.length || 1); const variance = Math.max(chunk.length > 1 ? chunk.reduce((s, x) => s + (x - mean) ** 2, 0) / (chunk.length - 1) : 0.0001, 0.0001); states.push({ mean, variance, weight: 1 / nStates }); }
  for (let iter = 0; iter < maxIter; iter++) { const resp = returns.map(x => { const probs = states.map((s, k) => states[k].weight * gaussianPDF(x, s.mean, s.variance)); const total = probs.reduce((s, p) => s + p, 0); return total > 0 ? probs.map(p => p / total) : probs.map(() => 1 / nStates); }); let changed = false;
    for (let k = 0; k < nStates; k++) { const rs = resp.reduce((s, r) => s + r[k], 0); const nm = resp.reduce((s, r, i) => s + r[k] * returns[i], 0) / (rs || 1); const nv = Math.max(resp.reduce((s, r, i) => s + r[k] * (returns[i] - nm) ** 2, 0) / (rs || 1), 0.0001); if (Math.abs(states[k].mean - nm) > 0.0001) changed = true; states[k].weight = rs / returns.length; states[k].mean = nm; states[k].variance = nv; }
    if (!changed) break; }
  states.sort((a, b) => a.mean - b.mean);
  const last = returns[returns.length - 1]; const probs = states.map((s, k) => s.weight * gaussianPDF(last, s.mean, s.variance)); const total = probs.reduce((s, p) => s + p, 0); const norm = probs.map(p => total > 0 ? p / total : 0); const cs = norm.indexOf(Math.max(...norm));
  const label = nStates === 2 ? (cs === 0 ? "RISK_OFF" : "RISK_ON") : (cs === 0 ? "RISK_OFF" : cs === nStates - 1 ? "RISK_ON" : "TRANSITION");
  return { currentState: cs, probability: norm[cs], regimeLabel: label };
}
