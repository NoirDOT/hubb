# 07 — Tweet-derived macro models (the Dec-2026 harvest, built)

Source: the second harvest of the user's X archives (CognitoMacro's model
lists and the "relationships into 2027" post — see `../macro-tweets-ideas.md`).
This file records what was BUILT from that material, what each model honestly
measures on free data, and what stays gated.

All items follow the folder rules: free data only, missing values are null,
and the LLM only labels text (commentary tracker) — it never advises.

## What was built

| # | Model | Files | Data honesty |
| --- | --- | --- | --- |
| 1 | **Spread percentiles** — US 2Y/10Y daily 1Y percentile + 28-cross differential percentiles ("above the 95th percentile of the range" as a number, not a vibe) | `src/lib/quant-macro/spread-percentiles.ts`, route `/api/quant-macro/spread-percentiles` | Differentials are 10Y on OECD monthly legs (3Y window, min 24 months). **No free non-US 2Y exists** — that gap is labelled in the UI, not hidden. |
| 2 | **Meeting surprise asymmetry** — hike/hold/cut scenario surprises from what is priced ("18bp priced → hike is +7, hold is −18") | `src/lib/quant-macro/meeting-asymmetry.ts`, route `/api/quant-macro/meeting-asymmetry` | USD: front SOFR contract vs DFF (through front window, ~3m — meeting-agnostic, labelled). GBP: official BoE OIS spot at the meeting tenor, **only when a meeting hint is filled**. ECB/BoJ/RBA/BoC/RBNZ/SNB: honest "not priced on free data" rows. Meeting dates are NOT hard-coded — see policy below. |
| 3 | **Market real yields** — US TIPS real curve + breakevens + 20d/60d changes + 3Y percentile of the 10Y real, paired with the BoE UK real curve and the GBP−US real differential | `src/lib/quant-macro/real-yields-market.ts`, route `/api/quant-macro/real-yields` | Market-implied for USD and GBP only. EUR/JPY/others keep the ex-post (policy − CPI) proxy in relative value — labelled there, never mixed here. |
| 4 | **Relationship monitor** — the "2027 relationships" list made measurable: gold vs US real 10Y, USDJPY vs US−JP 10Y spread, EURUSD vs OAT−Bund, USDCAD vs WTI, S&P vs HY OAS, GBPUSD vs gilts, AUDUSD vs China GDP | `src/lib/quant-macro/relationship-monitor.ts`, route `/api/quant-macro/relationship-monitor` | Each leg z-scored on its OWN history (daily/monthly/quarterly gates — never cross-aligned). The *direction* stays handwritten (the implications map is the moat); the module only measures deviation: `stretched / aligned / quiet / insufficient`. |
| 5 | **Financial-conditions impulse** — per-currency index: z of 3m policy-rate change + z of 3m 10Y-yield change; basket FX vol from stored bars as context | `src/lib/quant-macro/financial-conditions.ts`, route `/api/quant-macro/financial-conditions` | US legs daily; other currencies monthly-stepped (OECD 10Y + FRED policy series). Basket vol is shown but NOT in the index (no stored vol history to z against yet). |
| 6 | **Fed commentary tracker v0** — official RSS ingest (press_all + speeches feeds), article text stored point-in-time, LLM hawk/dove score −2..+2 with evidence quote | `src/lib/quant-macro/cb-commentary.ts`, Prisma model `QmCbComment`, route `/api/quant-macro/cb-commentary`, wired into the **weekly** macro-layer job (3 scorings/run) | LLM is measurement only — it labels documents and can never advise. No key / feed down → rows stay `pending`, nothing faked. ECB/BoE/BoJ have no equivalent clean machine-readable speech feeds yet (calendars only). |

All six feed one "Macro models (tweet-derived)" section on the Advisor page,
plus the cron blind-window fix (below). Behaviour checks: 31 new checks in
`scripts/check-quant-macro-v2.ts` covering the percentile math, the Dec-16
BoE asymmetry vector (18bp priced → +7/−18/−43), staleness guards, z-score
classification, impulse rolling changes and the commentary parser/clamps.

## Also shipped in this batch

- **15m cron blind window fixed**: `.github/workflows/macro-layer.yml`
  changed `*/15 9-22 * * 1-5` → `*/15 * * * *` (case mapping updated too).
  The event-day path (calendar refresh T-3h..T+6h, advisor notes, call log)
  previously slept 22:00–09:00 UTC — exactly when Tokyo CPI (~23:30 UTC) and
  Australian releases (~00:30 UTC) fire. Off-window ticks are cheap no-ops
  thanks to the existing gate.
- `boe-ois.ts` now exports the raw spot curve (`getBoeOisSpotCurve`);
  `getBoeOisPath` derives from it — same cache, no behavior change.

## Deploy checklist (not doable from the dev box)

1. `bun run db:push` — new `QmCbComment` table (plus any earlier pending
   columns: horizons, `forecastAsOf`, `QmForecastSnapshot`).
2. Redeploy so the new routes + Advisor section go live.
3. First weekly run will ingest Fed commentary; scoring needs `GEMINI_API_KEY`
   (already used by the briefings).

## Meeting-date policy (deliberate)

The repo already removed stale hard-coded meeting dates once
(`central-banks.ts` honesty notes). This module repeats that rule:
`NEXT_MEETING_HINTS` starts EMPTY. Fill it from the official calendars when
refreshed; `parseMeetingHint` nulls any date in the past, so a stale hint can
never masquerade as a live meeting. Until hints exist, only the USD
front-contract pricing is shown (it is meeting-agnostic by construction).

## Still gated (unchanged)

- **2Y differentials** for non-US legs: no free daily non-US 2Y series. If one
  is confirmed, `buildDifferentialPercentiles` applies unchanged.
- **ECB/BoJ/RBA/BoC/RBNZ/SNB per-meeting pricing**: no confirmed free
  OIS/futures endpoint (see `05-option-implied-paths.md`).
- **Inflation swaps, 25-delta risk reversals**: paid feeds — recorded in
  `06-rejected.md`.
- **EUR/JPY market real yields**: no free TIPS-equivalent series.

## Next steps, in order

1. Fill `NEXT_MEETING_HINTS` quarterly from the official calendars (GBP row
   lights up automatically; USD stays meeting-agnostic).
2. Once ~30 scored Fed documents exist: measure score-shifts vs subsequent
   2Y yield moves — the tracker's payoff is a measured implication, not a
   dashboard number.
3. Store the financial-conditions index history (weekly row) so the basket-vol
   leg can be z-scored and folded into the index.
4. Fold percentile position into the advisor's claim-strength rules (a
   differential claim should cite its percentile, the way surprise claims
   cite their n).
