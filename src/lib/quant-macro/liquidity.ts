// ─── Liquidity force from free FRED data ────────────────────────────────────
//
// The MRKT framework reads four forces: growth, inflation, policy, liquidity.
// The engine already reads the first three from FRED. This file adds the
// fourth, from two free FRED series:
//
//   WALCL           Fed total assets, weekly (Wednesday), in $ millions.
//                   More assets = the Fed adds cash to the system.
//   BAMLH0A0HYM2    US high-yield credit spread, daily, in percent.
//                   A wider spread = credit is tighter = less liquidity.
//
// Score runs from −1 (draining) to +1 (adding). Each input is a change over
// its own horizon divided by the usual size of that change, so a move counts
// as big only if it is big for that series. The two inputs are then weighted
// 60% balance sheet, 40% credit.
//
// What this is: a backdrop reading, not a trade signal. Nothing here is fitted
// and nothing here was tested for an edge. It tells you whether money is
// getting easier or tighter in the background of the setup.
//
// Limits (accepted):
//   - WALCL prints weekly, on Thursday for the prior Wednesday. One week late.
//   - The Fed balance sheet moves slowly. The force turns over months.
//   - HY OAS is a US spread. Other regions show up only through the dollar.
//   - Both series need FRED_API_KEY, which is free.

import type { LiquidityForce, LiquidityLeg } from "@/types/quant-macro";

const FRED_BASE = "https://api.stlouisfed.org/fred/series/observations";
const TIMEOUT_MS = 20000;
const START = "2015-01-01";

/** Weekly points used for the balance-sheet change (13 weeks ≈ 3 months). */
const FED_WEEKS = 13;
/** Daily points used for the credit-spread change (20 sessions ≈ 1 month). */
const CREDIT_DAYS = 20;
const MIXED_BAND = 0.25;

interface Obs {
  date: string;
  value: number;
}

async function fetchSeries(seriesId: string): Promise<Obs[]> {
  const apiKey = process.env.FRED_API_KEY;
  if (!apiKey) return [];
  const url =
    `${FRED_BASE}?series_id=${encodeURIComponent(seriesId)}` +
    `&observation_start=${START}` +
    `&api_key=${encodeURIComponent(apiKey)}&file_type=json`;
  try {
    const res = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": "MacroBiasBot/1.0" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      console.warn(`  [LIQ] ${seriesId} HTTP ${res.status}`);
      return [];
    }
    const json = await res.json();
    const rows: Array<{ date: string; value: string }> = json?.observations ?? [];
    return rows
      .filter((r) => r.value && r.value !== ".")
      .map((r) => ({ date: r.date, value: Number(r.value) }))
      .filter((r) => Number.isFinite(r.value));
  } catch (e: unknown) {
    console.warn(
      `  [LIQ] ${seriesId} fetch failed: ${e instanceof Error ? e.message : String(e)}`
    );
    return [];
  }
}

function clamp(x: number, lo = -1, hi = 1): number {
  return Math.max(lo, Math.min(hi, x));
}

function round(x: number, dp: number): number {
  const f = 10 ** dp;
  return Math.round(x * f) / f;
}

function stdev(xs: number[]): number {
  if (xs.length < 10) return 0;
  const mean = xs.reduce((s, v) => s + v, 0) / xs.length;
  const varr = xs.reduce((s, v) => s + (v - mean) ** 2, 0) / (xs.length - 1);
  return Math.sqrt(varr);
}

/**
 * Level change over `lag` steps, plus the usual size of that change. Use this
 * for a series quoted in percent (a spread), where a ratio is misleading: a
 * move from 3.30% to 3.60% is +30 basis points, not +9.09%.
 */
function levelZ(obs: Obs[], lag: number): { change: number; z: number } | null {
  if (obs.length < lag + 30) return null;
  const last = obs[obs.length - 1].value;
  const back = obs[obs.length - 1 - lag].value;
  if (!Number.isFinite(last) || !Number.isFinite(back)) return null;
  const change = last - back;

  const diffs: number[] = [];
  for (let i = lag; i < obs.length; i++) {
    const d = obs[i].value - obs[i - lag].value;
    if (Number.isFinite(d)) diffs.push(d);
  }
  const sd = stdev(diffs);
  if (!(sd > 0)) return null;
  return { change, z: clamp(change / sd, -2, 2) };
}

/** Percent change over `lag` steps, plus the usual size of that change. */
function changeZ(obs: Obs[], lag: number): { change: number; z: number } | null {
  if (obs.length < lag + 30) return null;
  const last = obs[obs.length - 1].value;
  const back = obs[obs.length - 1 - lag].value;
  if (!(back > 0) || !Number.isFinite(last)) return null;
  const change = last / back - 1;

  const history: number[] = [];
  for (let i = lag; i < obs.length; i++) {
    const a = obs[i - lag].value;
    if (a > 0) history.push(obs[i].value / a - 1);
  }
  const sd = stdev(history);
  if (!(sd > 0)) return null;
  return { change, z: clamp(change / sd, -2, 2) };
}

/**
 * Read the liquidity force. Returns null when the key is missing or neither
 * series gives usable data. Never throws.
 */
export async function computeLiquidityForce(): Promise<LiquidityForce | null> {
  if (!process.env.FRED_API_KEY) {
    console.warn("  [LIQ] FRED_API_KEY missing — liquidity force is null");
    return null;
  }

  const [fed, credit] = await Promise.all([
    fetchSeries("WALCL"),
    fetchSeries("BAMLH0A0HYM2"),
  ]);

  const legs: LiquidityLeg[] = [];
  let weighted = 0;
  let weightUsed = 0;

  // ── Fed balance sheet: more assets = cash added ──────────────────────────
  const fedZ = changeZ(fed, FED_WEEKS);
  let fedForce: number | null = null;
  let fedDeltaBn: number | null = null;
  if (fedZ) {
    fedForce = fedZ.z;
    fedDeltaBn = round(
      (fed[fed.length - 1].value - fed[fed.length - 1 - FED_WEEKS].value) / 1000,
      1
    );
    weighted += 0.6 * fedZ.z;
    weightUsed += 0.6;
    legs.push({
      name: "Fed balance sheet",
      series: "WALCL",
      latest: round(fed[fed.length - 1].value / 1_000_000, 3),
      change: round(fedZ.change * 100, 2),
      unit: "% over 13 weeks",
      pushes: fedZ.z > 0.2 ? "more" : fedZ.z < -0.2 ? "less" : "flat",
      note:
        fedDeltaBn == null
          ? "weekly series, one week late"
          : `${fedDeltaBn > 0 ? "+" : ""}$${fedDeltaBn}bn in 13 weeks`,
    });
  } else {
    console.warn("  [LIQ] WALCL has too few rows — skipped");
  }

  // ── Credit spread: wider = less liquidity (the sign flips) ───────────────
  const creditZ = levelZ(credit, CREDIT_DAYS);
  let creditForce: number | null = null;
  if (creditZ) {
    creditForce = -creditZ.z;
    weighted += 0.4 * creditForce;
    weightUsed += 0.4;
    const lastBp = round(credit[credit.length - 1].value * 100, 0);
    const chgBp = round(creditZ.change * 100, 0);
    legs.push({
      name: "US high-yield spread",
      series: "BAMLH0A0HYM2",
      latest: lastBp,
      change: chgBp,
      unit: `bp over 20 sessions (now ${lastBp}bp)`,
      pushes: creditZ.z > 0.2 ? "less" : creditZ.z < -0.2 ? "more" : "flat",
      note: "wider spread = tighter credit",
    });
  } else {
    console.warn("  [LIQ] BAMLH0A0HYM2 has too few rows — skipped");
  }

  if (weightUsed === 0) return null;

  const score = round(clamp(weighted / weightUsed), 2);
  const label: LiquidityForce["label"] =
    score > MIXED_BAND
      ? "Adding"
      : score < -MIXED_BAND
        ? "Draining"
        : "Flat";

  const asOf = [fed[fed.length - 1]?.date, credit[credit.length - 1]?.date]
    .filter(Boolean)
    .sort()
    .pop() ?? "";

  console.log(
    `  [LIQ] ${label} (${score}) | fed ${fedForce ?? "-"} credit ${creditForce ?? "-"} | ${asOf}`
  );

  return {
    score,
    label,
    fed: fedForce == null ? null : round(fedForce, 2),
    credit: creditForce == null ? null : round(creditForce, 2),
    legs,
    as_of: asOf,
    limits: [
      "Backdrop only. No trade rule was tested on this reading.",
      "The Fed balance sheet prints weekly, one week late.",
      "The credit spread is US only.",
    ],
  };
}
