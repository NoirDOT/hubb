// ─── Phase 2 reaction study: tables from logged events + stored bars ─────────
//
// Run: bun run scripts/reaction-study.ts
// Reads QmEvent (consensus rows only), QmPriceBar (1h + 1d) and writes
// data/models/reaction-study.json. Needs DATABASE_URL in .env.local.
//
// Free-data limits are printed in the output:
//   - only logged consensus rows are used (surpriseKind = "consensus");
//     proxy surprise needs the naive expectation series and is reported separately
//   - history starts when the bars and the event log start
//   - thin-liquidity releases (holiday, month-end, quarter-end) are tagged and
//     kept out of the main tables
//   - regime label is "all" here until regime history is logged per event

import { mkdirSync, writeFileSync } from "node:fs";
import { db } from "../src/lib/db";
import {
  measureReaction,
  rankEventImportance,
  surpriseBucketTable,
  type Bar,
  type ImportanceInput,
  type SurpriseObs,
} from "../src/lib/quant-macro/reaction-study-v2";
import { isThinRelease } from "../src/lib/quant-macro/liquidity-calendar";
import { classifyEvent } from "../src/lib/quant-macro/direction-state";

const PAIRS = [
  { pair: "EURUSD", symbol: "EURUSD=X" },
  { pair: "GBPUSD", symbol: "GBPUSD=X" },
  { pair: "AUDCHF", symbol: "AUDCHF=X" },
  { pair: "JP225", symbol: "^N225" },
];

function parseNum(s: string | null | undefined): number | null {
  if (!s) return null;
  const m = s.replace(/[",\s]/g, "").match(/-?\d+(\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

function stdev(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = xs.reduce((s, x) => s + x, 0) / xs.length;
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
}

function mean(xs: number[]): number | null {
  return xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null;
}

async function loadBars(symbol: string, interval: "1h" | "1d", from: Date): Promise<Bar[]> {
  try {
    const rows = await db.qmPriceBar.findMany({
      where: { symbol, interval, tsUtc: { gte: from } },
      orderBy: { tsUtc: "asc" },
      take: interval === "1h" ? 60000 : 5000,
    });
    return rows.map((r) => ({
      tsUtc: r.tsUtc.getTime(),
      open: r.open,
      high: r.high,
      low: r.low,
      close: r.close,
    }));
  } catch {
    return [];
  }
}

async function main() {
  let events: Array<{
    event: string;
    eventCode: string;
    currency: string;
    releaseTsUtc: Date;
    forecastLast: string | null;
    actual: string | null;
    surpriseKind: string;
  }> = [];
  try {
    events = await db.qmEvent.findMany({
      where: { actual: { not: null }, forecastLast: { not: null }, surpriseKind: "consensus" },
      orderBy: { releaseTsUtc: "asc" },
      take: 600,
      select: {
        event: true,
        eventCode: true,
        currency: true,
        releaseTsUtc: true,
        forecastLast: true,
        actual: true,
        surpriseKind: true,
      },
    });
  } catch (e: unknown) {
    console.error(
      `[REACTION] Cannot read the database: ${e instanceof Error ? e.message : String(e)}. Set DATABASE_URL in .env.local.`
    );
    process.exit(1);
  }

  if (events.length === 0) {
    console.log("[REACTION] No consensus events logged yet. Nothing to measure.");
    process.exit(0);
  }

  // Surprise series per event code: z = (actual - forecast) / std of past surprises.
  const byCode = new Map<string, Array<{ ms: number; surprise: number }>>();
  for (const ev of events) {
    const f = parseNum(ev.forecastLast);
    const a = parseNum(ev.actual);
    if (f == null || a == null) continue;
    const code = ev.eventCode || `${ev.currency}_${ev.event.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`;
    const arr = byCode.get(code) ?? [];
    arr.push({ ms: ev.releaseTsUtc.getTime(), surprise: a - f });
    byCode.set(code, arr);
  }

  const from = new Date(events[0].releaseTsUtc.getTime() - 20 * 86400000);
  const barsBySymbol = new Map<string, { h1: Bar[]; d1: Bar[] }>();
  for (const p of PAIRS) {
    barsBySymbol.set(p.symbol, {
      h1: await loadBars(p.symbol, "1h", from),
      d1: await loadBars(p.symbol, "1d", from),
    });
  }

  // Per pair: surprise bucket observations + per (event x pair) accumulation.
  type Acc = {
    eventCode: string;
    pair: string;
    family: string;
    whipsaw: number[];
    reversal: number[];
    eod: number[];
    p3: number[];
  };
  const obsByPair: Record<string, SurpriseObs[]> = {};
  const acc = new Map<string, Acc>();
  let measured = 0;
  let thinSkipped = 0;
  let noBars = 0;

  for (const ev of events) {
    const f = parseNum(ev.forecastLast);
    const a = parseNum(ev.actual);
    if (f == null || a == null) continue;
    const code = ev.eventCode || `${ev.currency}_${ev.event.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`;
    const series = byCode.get(code) ?? [];
    const prior = series.filter((s) => s.ms < ev.releaseTsUtc.getTime()).map((s) => s.surprise);
    if (prior.length < 5) continue;
    const sd = stdev(prior);
    if (!(sd > 0)) continue;
    const z = (a - f) / sd;
    if (!Number.isFinite(z)) continue;

    const releaseMs = ev.releaseTsUtc.getTime();
    if (isThinRelease(releaseMs)) {
      thinSkipped++;
      continue;
    }

    const family = classifyEvent(ev.event || code).family;
    for (const p of PAIRS) {
      const bars = barsBySymbol.get(p.symbol)!;
      if (bars.h1.length === 0 || bars.d1.length === 0) {
        noBars++;
        continue;
      }
      const r = measureReaction(bars.h1, bars.d1, releaseMs, 15);
      const r1h = r.returnsPct["+1h"] ?? null;
      const rEod = r.returnsPct["EOD"] ?? null;
      const r1d = r.returnsPct["+1d"] ?? null;
      if (r1h == null && rEod == null) continue;
      measured++;

      const obs = obsByPair[p.pair] ?? [];
      obs.push({
        surpriseZ: z,
        regime: "all",
        return1hPct: r1h,
        return1dPct: rEod,
        surpriseKind: "consensus",
      });
      obsByPair[p.pair] = obs;

      const key = `${code}|${p.pair}`;
      let aRow = acc.get(key);
      if (!aRow) {
        aRow = { eventCode: code, pair: p.pair, family, whipsaw: [], reversal: [], eod: [], p3: [] };
        acc.set(key, aRow);
      }
      if (r.whipsawRangePct != null) aRow.whipsaw.push(r.whipsawRangePct);
      if (r.reversalRate != null) aRow.reversal.push(r.reversalRate);
      if (rEod != null) aRow.eod.push(rEod);
      const p3 = r.returnsPct["+3d"] ?? null;
      if (p3 != null) aRow.p3.push(p3);
      void r1d;
    }
  }

  const importanceInputs: ImportanceInput[] = [];
  for (const aRow of acc.values()) {
    const eodMean = mean(aRow.eod);
    if (eodMean == null) continue;
    const sameSign = aRow.eod.filter((x) => Math.sign(x) === Math.sign(eodMean)).length;
    const p3Mean = mean(aRow.p3);
    importanceInputs.push({
      eventCode: aRow.eventCode,
      pair: aRow.pair,
      family: aRow.family,
      n: aRow.eod.length,
      whipsawRangePct: mean(aRow.whipsaw),
      reversalRate: mean(aRow.reversal),
      digestedDriftPct: Math.round(eodMean * 1000) / 1000,
      signConsistency: Math.round((sameSign / aRow.eod.length) * 100) / 100,
      persistencePct: p3Mean == null ? null : Math.round(p3Mean * 1000) / 1000,
    });
  }

  const importance = rankEventImportance(importanceInputs);
  const surpriseTables = Object.fromEntries(
    Object.entries(obsByPair).map(([pair, obs]) => [pair, surpriseBucketTable(obs)])
  );

  const out = {
    generated_at: new Date().toISOString(),
    window: {
      start: events[0].releaseTsUtc.toISOString().slice(0, 10),
      end: events[events.length - 1].releaseTsUtc.toISOString().slice(0, 10),
    },
    notes: [
      "Consensus rows only (forecastLast + actual logged). Proxy surprise is not mixed in.",
      "Horizons +30m/+1h/+4h are measured after the 15-minute no-trade window.",
      "Multi-day drift is from the release-day close (EOD).",
      "Thin-liquidity releases (holiday, month-end, quarter-end) are tagged and excluded.",
      "Regime label is 'all' until regime history is stored per event.",
      "Small n is shrunk toward the pooled event family (Buhlmann, k=20).",
    ],
    counts: { events: events.length, measured, thinSkipped, noBars },
    importance,
    surpriseTables,
  };

  mkdirSync("data/models", { recursive: true });
  writeFileSync("data/models/reaction-study.json", JSON.stringify(out, null, 2));
  console.log(
    `[REACTION] events=${events.length} measured=${measured} thinSkipped=${thinSkipped} rows=${importance.length}`
  );
  const setters = importance.filter((i) => i.classification === "direction_setter");
  console.log(`[REACTION] direction-setters found: ${setters.length}`);
  process.exit(0);
}

main().catch((e) => {
  console.error("[REACTION] Fatal:", e);
  process.exit(1);
});
