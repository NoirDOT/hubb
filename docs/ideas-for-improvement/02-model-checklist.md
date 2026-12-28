# A checklist of macro models

Sources:

- @CognitoMacro, https://x.com/CognitoMacro/status/2135335012408930555 — eight
  models to learn or build.
- @MacroTrench, https://x.com/MacroTrench/status/2135401821313327248 — the
  order of the work: expectations, then yield gaps, then positioning, then
  catalysts, then invalidation, then the chart.

## The eight models, and where we stand

| # | Model | Plain meaning | We have it? |
| --- | --- | --- | --- |
| 1 | Nowcast of growth | A live guess of this quarter's growth, before the official number | **Built on main** (`nowcast-growth.ts`, US via FRED GDPNow; `/api/quant-macro/nowcast` + Advisor line. UK added via UCL MacroMonitor's free weekly nowcast JSON, `uk-nowcast.ts`) |
| 2 | Policy path from futures | What the market prices for the next meetings | Partly. USD via SOFR (`implied-path.ts`) and GBP via the official BoE SONIA OIS curve (`boe-ois.ts`, `/api/quant-macro/boe-ois`). ECB and BoJ: no confirmed free machine-readable OIS endpoint found (researched Dec 2026) — still blocked on a source |
| 3 | Yield curve and term premium | The shape of the curve, and the part that is not rate expectations | Yes (`yield-curve.ts`) |
| 4 | Yield factors (PCA) | The level, slope and curve moves that explain most of the change | Yes (`yield-pca.ts`) |
| 5 | Positioning (COT) | How crowded a currency trade is | Yes (`cot.ts`, `cot-zscore.ts`) |
| 6 | Surprise index | One number per currency: are the prints beating forecast? | **Built** (`surprise-index.ts`) |
| 7 | Real rate differential | The rate gap after inflation, per pair | **Built** (`relative-value.ts` - ex-post policy-rate minus CPI YoY, shown as "Real diff (pp)" on the Advisor; plus true market GBP real yields from the BoE real curve with a GBP-US 10Y real differential, `uk-real.ts`. The branch's `real-yield-differential.ts` is not on main and is not needed) |
| 8 | Regime model | Which state we are in: growth up or down, inflation up or down | **Built** (`regime-suite.ts` — regime v2 stance/trends + smile leg + surprise momentum + curve slope + VIX, composite label with conflicts named; shown in the explainer's Cycle & liquidity note) |

## What the checklist is good for

It is a clean list. Use it to see the gaps. Do not buy the paid product behind
it. Our three strongest pieces (curve, PCA, COT) already cover the middle of the
list.

## Next step

Build item 6, the surprise index. It is the best fit for us:

- We already store a surprise per event, per currency.
- It needs no new feed.
- It fits the 110-second daily job.
- It turns single events into one readable number.

How: for each currency, take the surprises from the last 30 days. Use the sign
only when the unit is not sure (see the unit rule in
`00-shipped-event-result-card.md`). Add them with a decay so old prints count
less. Show one number from −1 to +1.

Items 1 and 2 need data we do not have for free. Leave them.
