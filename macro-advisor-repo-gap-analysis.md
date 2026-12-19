# Macro Advisor v2 vs. HUBB

Checked against the code at `d9ef1f1`. The live QuantMacro page is a client-rendered shell: a fetch returns only nav labels, so every point below comes from the code, not from the page.

## Verdict

You are further along than v2 assumes. About half the engine exists. What is missing is what v2 calls the moat: stored consensus history and UTC-stamped intraday reactions. Fix and wire. Do not rebuild.

## What already exists

| v2 item | Status | Where |
|---|---|---|
| First-release (ALFRED) actuals | Built | `src/lib/quant-macro/fred-vintage.ts`, used by `backtest-edge.ts`, `backtest-combo.ts` |
| Consensus (forecast / previous / actual) | Current week only | `calendar.ts` (ForexFactory weekly JSON) |
| Consensus history | Accumulating, but capped | every run appends the full payload to `QmMacroSnapshotHistory` (`persist.ts`) |
| Regime | Built, but a different kind | 2-state HMM on SPX returns + VIX/HY label (`regime.ts`, `fractal/markov.ts`). Risk-on/off only |
| Rates pricing | Partial | SOFR-implied path (USD only) |
| Event gate (no entries near red-folder news) | Built | `playbook.ts` |
| Implications knowledge | Prose curriculum | `src/data/macro-study-guide.ts` (13 modules) |
| LLM advisor | Built | 5-pass Gemini pipeline (`ai-briefing.ts`) |
| Walk-forward ML baseline | Built | `scripts/macro-model.ts` |

## Gaps and bugs, by cost

1. **`news-study.ts` reads the wrong reference month.** It uses the plain FRED series and `valueAsOf(series, releaseDate)` (lines 297-310, 322-330). On a mid-month release this returns the *next* month's observation, which is not published until a month later. So the "surprise" is the change in a print that was not out yet. I reproduced this on a synthetic series: release 2024-06-12 returns reference month 2024-06, not 2024-05. That is a look-ahead of one print.
   - Saved results (`src/data/news_study_results.json`): CPI r=0.014, PPI 0.022, HICP -0.008, payrolls -0.018. All about zero. PCE r=0.187 (p=0.007) is the only hit; do not trust it either.
   - A zero here cannot yet be read as "releases do not move the dollar". It can be this bug, or a weak proxy: the code measures change versus the previous print, not versus consensus.
   - Fix: build the series with `firstReleaseSeries()` from `fred-vintage.ts` and look up by release date. Minor: `r1` spans two daily bars (at-1 to at+1).
2. **No UTC release timestamp.** `calendar.ts` `parseTime()` keeps a local `HH:MM` via `getHours()`, so the value depends on the server timezone and breaks across DST. The raw ForexFactory string carries the offset. Store `new Date(raw).toISOString()`. Week bounds also mix local `getDay()` with UTC `toISOString()`.
3. **Daily-bar reactions only.** No +15m / +1h / +4h grid, no spread-normalised time, no pre-release drift. A release-day close also absorbs every other event of that day. Needs intraday bars (MT5 export or Dukascopy). Yahoo daily will not do.
4. **Consensus is not a first-class table.** It sits inside JSON blobs, and the actual only shows up in a later snapshot. Add an event table keyed by (currency, event, release_ts_utc) with last forecast seen before release, previous, actual, first/last seen. The feed is an unofficial mirror, so store what you see and log gaps.
5. **That history table is capped.** `persist.ts` keeps only the last 500 snapshot rows (prune after 500). At one run a day that is about 16 months. Check the row count and min date before you rely on it or backfill from it. Raise the cap if you need a longer consensus record.
6. **Regime history is not safe for backtests.** Today's number is fine: the last smoothed value equals the filtered value. But the parameters are fit on the full window and `smoothed_probs` covers the whole series. Per-event historical snapshots need a rolling refit and forward-only filtered probabilities. The v2 labels (tightening / easing / growth-shock) do not exist. Derive policy stance from DFF direction (already done in `news-study.ts`) and growth/inflation from vintage series.
7. **Scalar surprise only.** No per-component surprise, no revision deltas, no pre-release 24h/1h drift, no separate central-bank schema. All new.

## Smallest path, in build order

1. Fix and re-run `news-study.ts` on first-release data. One file, helper already written. Gives a baseline you can trust.
2. Count what you hold: `SELECT count(*), min("generatedAt") FROM "QmMacroSnapshotHistory"`. That sets whether you need a bought consensus dump. Check its licence for ML and derived use.
3. Add the event table with UTC timestamps. Backfill it from the snapshot history.
4. Add the intraday reaction job (+15m / 1h / 4h / EOD, spread-normalised) and pre-release drift from the same 1m data.
5. Regime v2: rolling filtered HMM plus a policy-stance label.
6. Implications map as structured entries (why it matters, dominant components, transmission by regime, traps). Convert the study-guide content. Keep dated anecdotes out of anything used for training (hindsight leakage).
7. Reuse the `ai-briefing.ts` passes, feeding them the v2 JSON snapshot plus the matching map entry.

## On the v2 plan itself

Its fixes (multi-component schema, UTC, pre-release drift, filtered HMM, post-spike windows, deferring LoRA) are all real gaps in your code. It reads as greenfield, though, and misses that the vintage layer, snapshot history, event gate and LLM pipeline already exist. Its sample numbers in the schema are illustrative only.
