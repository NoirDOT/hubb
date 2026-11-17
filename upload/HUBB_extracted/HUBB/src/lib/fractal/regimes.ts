// ─── regimes.ts — Top-level fractal regime orchestrator ───────────────────────
//
// Faithful TS port of `compute_current_regime` from daily_signal_generator_v21.py.
//
// Pipeline per asset:
//   1. Fetch 10y daily bars via yf-historical.ts
//   2. Compute log returns
//   3. Fit 2-state Markov regime (markov.ts)
//   4. Classify regime + compute dynamic Kelly + extract 90d sparkline
//
// The 8 assets tracked match the Python V21 default set (high-impact macro +
// crypto + a representative large-cap equity):
//   SP500, GOLD, BTC, TLT, EURUSD, DXY, META, VIX
//
// Also computes the VIX regime check (low/normal/elevated/fear) which the
// Python used as a regime override signal — when VIX is in FEAR, all Kelly
// caps get reduced by 50% regardless of asset-level regimes.

import { getYfHistoricalBarsBatch, computeLogReturns } from "./yf-historical";
import {
  fitMarkov2State,
  classifyRegime,
  bullProbHistory,
  type MarkovFitResult,
  type RegimeClassification,
} from "./markov";

// ─── Types ───────────────────────────────────────────────────────────────────

export interface AssetRegime {
  asset: string;
  yahooSymbol: string;
  status: "ok" | "insufficient_data" | "fit_failed" | "fetch_failed";
  current_bull_prob_pct?: number;
  current_bear_prob_pct?: number;
  regime?: RegimeClassification["regime"];
  regime_color?: string;
  regime_action?: string;
  dynamic_kelly_pct?: number;
  base_kelly_pct?: number;
  kelly_reduction_pct?: number;
  p_bull_to_bear?: number;
  p_bear_to_bull?: number;
  bull_expected_duration_days?: number;
  bear_expected_duration_days?: number;
  bull_mean_daily_pct?: number;
  bear_mean_daily_pct?: number;
  bull_vol_daily_pct?: number;
  bear_vol_daily_pct?: number;
  latest_close?: number;
  latest_date?: string;
  n_obs?: number;
  bull_prob_history_90d?: number[];
}

export type RiskProfile = "conservative" | "moderate" | "aggressive";

export interface VixRegime {
  vix_level: number | null;
  regime: "LOW_VIX" | "NORMAL" | "ELEVATED" | "FEAR" | "NO_DATA";
  santa_filter_pass: boolean;
}

export interface RegimeSnapshot {
  date: string;
  generated_at: string;
  risk_profile: RiskProfile;
  base_kelly_pct: number;
  assets: AssetRegime[];
  vix_regime: VixRegime;
  fit_duration_ms: number;
  source: "live" | "cached";
  warnings: string[];
}

// ─── Constants (mirror Python) ───────────────────────────────────────────────

const BASE_KELLY: Record<RiskProfile, number> = {
  conservative: 0.10,
  moderate: 0.25,
  aggressive: 0.50,
};

const DEFAULT_PROFILE: RiskProfile = "moderate";

// The 8 assets tracked by V21's fractal module — chosen for macro coverage:
// equities (SP500, META), safe-haven (GOLD, TLT), FX (EURUSD, DXY), crypto (BTC),
// sentiment (VIX). Same set as the Python V21 default.
export const FRACTAL_ASSETS: string[] = [
  "SP500",
  "GOLD",
  "BTC",
  "TLT",
  "EURUSD",
  "DXY",
  "META",
  "VIX",
];

// Yahoo Finance symbol mapping (for display + cache keys)
const YF_SYMBOL: Record<string, string> = {
  SP500: "^GSPC",
  GOLD: "GC=F",
  BTC: "BTC-USD",
  TLT: "TLT",
  EURUSD: "EURUSD=X",
  DXY: "DX-Y.NYB",
  META: "META",
  VIX: "^VIX",
};

// ─── In-memory snapshot cache (10 min TTL — regimes change slowly) ──────────

const SNAPSHOT_TTL_MS = 10 * 60_000;
let _cachedSnapshot: { snapshot: RegimeSnapshot; expiresAt: number } | null = null;

export function getCachedSnapshot(): RegimeSnapshot | null {
  if (_cachedSnapshot && _cachedSnapshot.expiresAt > Date.now()) {
    return { ..._cachedSnapshot.snapshot, source: "cached" };
  }
  return null;
}

export function clearCachedSnapshot(): void {
  _cachedSnapshot = null;
}

// ─── VIX regime check (Python: check_vix_regime) ────────────────────────────

/**
 * Classify VIX into a regime label.
 *
 *   VIX < 15  → LOW_VIX    (risk-on, full position sizing)
 *   VIX ≤ 20  → NORMAL     (standard sizing)
 *   VIX ≤ 30  → ELEVATED   (reduce by 25%)
 *   VIX > 30  → FEAR       (reduce by 50%, defensive only)
 */
function classifyVixRegime(vixLevel: number | null): VixRegime {
  if (vixLevel == null || !Number.isFinite(vixLevel)) {
    return {
      vix_level: vixLevel ?? null,
      regime: "NO_DATA",
      santa_filter_pass: false,
    };
  }
  let regime: VixRegime["regime"];
  if (vixLevel < 15) regime = "LOW_VIX";
  else if (vixLevel <= 20) regime = "NORMAL";
  else if (vixLevel <= 30) regime = "ELEVATED";
  else regime = "FEAR";
  // Santa filter: VIX must be ≤ 25 for Santa rally entries (Dec-Feb)
  const santa_filter_pass = vixLevel <= 25;
  return { vix_level: vixLevel, regime, santa_filter_pass };
}

// ─── Dynamic Kelly computation (Python: dynamic_kelly_pct) ──────────────────

function computeDynamicKelly(
  bullProb: number,
  bearProb: number,
  profile: RiskProfile,
  vixRegime: VixRegime
): { dynamic_kelly_pct: number; base_kelly_pct: number; kelly_reduction_pct: number } {
  const base = BASE_KELLY[profile];
  // Bull regimes get full Kelly, bear regimes get 40% — same as Python.
  let dynamic = base * (bullProb * 1.0 + bearProb * 0.4);
  // VIX override: FEAR regime cuts Kelly in half across the board.
  if (vixRegime.regime === "FEAR") dynamic *= 0.5;
  else if (vixRegime.regime === "ELEVATED") dynamic *= 0.75;
  // Cap at base — Kelly never exceeds the profile cap.
  dynamic = Math.min(dynamic, base);
  const reduction = base > 0 ? (1 - dynamic / base) * 100 : 0;
  return {
    dynamic_kelly_pct: dynamic * 100,
    base_kelly_pct: base * 100,
    kelly_reduction_pct: reduction,
  };
}

// ─── Top-level: compute regime snapshot ────────────────────────────────────

/**
 * Compute the full fractal regime snapshot — same output shape as the Python
 * V21 daily_signal_generator. Fetches live bars from Yahoo for the 8 fractal
 * assets, fits Markov per asset, classifies regimes, computes dynamic Kelly.
 *
 * @param profile Conservative/moderate/aggressive Kelly cap. Default moderate (25%).
 * @param forceRefresh Bypass the 10min cache.
 */
export async function computeRegimeSnapshot(
  profile: RiskProfile = DEFAULT_PROFILE,
  forceRefresh = false
): Promise<RegimeSnapshot> {
  // Cache check
  if (!forceRefresh) {
    const cached = getCachedSnapshot();
    if (cached) return cached;
  }

  const startedAt = Date.now();
  const warnings: string[] = [];

  // 1. Fetch bars for all 8 assets concurrently (batched, 8-wide)
  const barsByAsset = await getYfHistoricalBarsBatch(FRACTAL_ASSETS, "10y", "1d");

  // 2. Fit Markov per asset
  const assetResults: AssetRegime[] = [];
  let vixLevel: number | null = null;

  for (const asset of FRACTAL_ASSETS) {
    const bars = barsByAsset.get(asset);
    if (!bars || bars.bars.length === 0) {
      assetResults.push({
        asset,
        yahooSymbol: YF_SYMBOL[asset] ?? asset,
        status: "fetch_failed",
      });
      warnings.push(`${asset}: bar fetch failed`);
      continue;
    }

    // Extract VIX level from the bars (last close)
    if (asset === "VIX") {
      vixLevel = bars.bars[bars.bars.length - 1].close;
    }

    const returns = computeLogReturns(bars.bars);
    if (returns.length < 500) {
      assetResults.push({
        asset,
        yahooSymbol: bars.yahooSymbol,
        status: "insufficient_data",
        latest_close: bars.bars[bars.bars.length - 1].close,
        latest_date: bars.bars[bars.bars.length - 1].date,
        n_obs: returns.length,
      });
      warnings.push(`${asset}: insufficient data (${returns.length} returns)`);
      continue;
    }

    const fit = fitMarkov2State(returns);
    if (fit.status !== "ok") {
      assetResults.push({
        asset,
        yahooSymbol: bars.yahooSymbol,
        status: fit.status,
        latest_close: bars.bars[bars.bars.length - 1].close,
        latest_date: bars.bars[bars.bars.length - 1].date,
        n_obs: returns.length,
      });
      warnings.push(`${asset}: Markov fit ${fit.status}`);
      continue;
    }

    const regime = classifyRegime(fit);
    if (!regime) {
      assetResults.push({
        asset,
        yahooSymbol: bars.yahooSymbol,
        status: "fit_failed",
      });
      continue;
    }

    // VIX uses itself for the VIX regime check; for everything else, we'll
    // apply the global VIX regime override below.
    const vixRegime = classifyVixRegime(vixLevel);
    const kelly = computeDynamicKelly(
      regime.currentBullProb,
      regime.currentBearProb,
      profile,
      vixRegime
    );

    assetResults.push({
      asset,
      yahooSymbol: bars.yahooSymbol,
      status: "ok",
      current_bull_prob_pct: regime.currentBullProb * 100,
      current_bear_prob_pct: regime.currentBearProb * 100,
      regime: regime.regime,
      regime_color: regime.regimeColor,
      regime_action: regime.regimeAction,
      dynamic_kelly_pct: kelly.dynamic_kelly_pct,
      base_kelly_pct: kelly.base_kelly_pct,
      kelly_reduction_pct: kelly.kelly_reduction_pct,
      p_bull_to_bear: (fit.p_bull_to_bear ?? 0) * 100,
      p_bear_to_bull: (fit.p_bear_to_bull ?? 0) * 100,
      bull_expected_duration_days: fit.bull_expected_duration_days,
      bear_expected_duration_days: fit.bear_expected_duration_days,
      bull_mean_daily_pct: fit.bull_mean_daily_pct,
      bear_mean_daily_pct: fit.bear_mean_daily_pct,
      bull_vol_daily_pct: fit.bull_vol_daily_pct,
      bear_vol_daily_pct: fit.bear_vol_daily_pct,
      latest_close: bars.bars[bars.bars.length - 1].close,
      latest_date: bars.bars[bars.bars.length - 1].date,
      n_obs: fit.n_obs,
      bull_prob_history_90d: bullProbHistory(fit, 90),
    });
  }

  const vixRegime = classifyVixRegime(vixLevel);

  const snapshot: RegimeSnapshot = {
    date: new Date().toISOString().slice(0, 10),
    generated_at: new Date().toISOString(),
    risk_profile: profile,
    base_kelly_pct: BASE_KELLY[profile] * 100,
    assets: assetResults,
    vix_regime: vixRegime,
    fit_duration_ms: Date.now() - startedAt,
    source: "live",
    warnings,
  };

  // Cache the snapshot
  _cachedSnapshot = {
    snapshot,
    expiresAt: Date.now() + SNAPSHOT_TTL_MS,
  };

  return snapshot;
}

// ─── Convenience: get a single asset's regime ──────────────────────────────

export async function getAssetRegime(asset: string): Promise<AssetRegime | null> {
  const snap = await computeRegimeSnapshot();
  return snap.assets.find((a) => a.asset === asset) ?? null;
}

