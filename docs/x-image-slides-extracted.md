# X post images — pulled, read and mapped to HUBB

Date: 19 Dec 2026.

The original ZIP held only 3 X images (`HX1eGGxWAAA4ZFA.jpg`,
`HXafP53XMAEh8rZ.png`, `HXcM1PVaQAAswi7.jpg`). The macro posts were in the
saved text files as headlines only.

On 19 Dec 2026 the slide images were pulled with the public fxtwitter API
(`https://api.fxtwitter.com/<handle>/status/<id>`) and read with the image
viewer. 61 images from 9 posts were downloaded. The files were kept in a
temporary folder only; this note holds the content.

| Post | Images | Read status |
| --- | --- | --- |
| @ridajarid2 — The CPI Field Manual (`2130940334310089145`) | 6 | All 6 pages read |
| @lodestarmacro — How to Use MACRO to Win at Trading (`2133910157201653904`) | 7 | Rules 12–20 read (pages 5–7) |
| @ridajarid2 — Fundamentals playbook, 16 notes (`2133175608402428219`) | 17 | Notes 12–16 read |
| @ridajarid2 — How to use Macro to win (`2131521401995792387`) | 5 | Slides 4–5 read |
| @Capital_Hungry — pre-release jobs pack (`2095776803025523069`) | 2 | Both read |
| @Seb_TFX — macro + auction masterclass (`2125372541095039404`) | 2 | Slide 2 (auction table) read |
| @lodestarmacro — weekly FX (`2133179585005269392`) | 6 | Saved, not read in this pass (time-sensitive) |
| @tradeloqfx — weekly outlook (`2132512128158622154`) | 6 | Saved, not read in this pass (time-sensitive) |
| @GoshawkTrades — systematic trading (`2132147736019616245`) | 6 | Saved, not read in this pass |

Numbers below come from December 2026 prints (gold near $3,800, Fed at
4.00–4.25%). Treat them as examples, not live levels.

---

## 1. @ridajarid2 — The CPI Field Manual (42 rules)

Source: https://x.com/ridajarid2/status/2130940334310089145

**The chain (Part I).** CPI moves the odds of the next hike. Those odds move
yields and the dollar. Gold (and FX) moves against both. Core CPI is the
number that counts. The Fed's 2% target is PCE, and most PCE pieces come from
CPI. Trade the surprise against the forecast, never the number alone.

**Rules that are portable:**

- **Core over headline.** Gasoline and food swing the headline. Core is the
  trend. Shelter keeps core sticky.
- **Yields move first.** Keep the 2Y yield next to the pair; it tracks the
  next Fed meetings better than the 10Y.
- **A cool print can hit harder than a hot one.** When everyone is positioned
  for hikes, a miss forces a rush for the exit.
- **Know the levels before the print.** Write the nearest floor and ceiling
  first, so the spike has a place to go and a place where the idea is wrong.
- **The close matters more than the spike.** First candle = reaction, daily
  close = verdict.

**Scenario map (Part V).** Written before the release, read through core CPI:

| Core vs forecast | Dollar | Gold | Action |
| --- | --- | --- | --- |
| Hot (0.3%+ in the example) | Up | Down | Sell the first pullback into the release candle while yields rise |
| In line (0.2%) | Chop | Holds | Skip the first 15 minutes, trade the NY open in the direction yields pick |
| Cool (0.1% or less) | Down | Up | Buy the first dip after the spike, only if the dollar confirms lower |

The thresholds depend on the current consensus and on what is priced. The
portable form is: **surprise + priced-in odds + yield direction**.

**Execution rules (Part VI).**

- Never trade the first candle. Wait for the 15-minute close.
- Confirm gold with the dollar: gold up while the dollar and yields rise is
  not a trade.
- Size for a 3% day: cut size and give the stop room, or stay out.
- Write the plan before the release. Judge it at the close.
- Meta-rule: check core CPI against the consensus and the next-meeting odds
  against the priced odds (in the example: core 0.2%, January odds 67%).

**Use in HUBB:**

- Already covered: pre-trade sheet with three branches (hot / on forecast /
  cool); news guard blocks entries within 30 minutes of High/Medium news
  (stronger than the 15-minute rule).
- Missing: the pre-trade sheet does not ask "what is priced?" for rates
  (no free OIS feed). Keep that step manual.
- Small useful change: add the "wait 15 minutes / first candle is noise"
  line and the "core vs forecast" field to the CPI branch card.

## 2. @lodestarmacro — How to Use MACRO to Win at Trading (rules 12–20)

Source: https://x.com/lodestarmacro/status/2133910157201653904

- **12 — Costs are a filter.** Spreads widen around releases. Seconds and
  hours have no macro edge for most traders; days to weeks carry the edge.
  Match the holding time to how fast macro reprices. Let the release settle.
- **13 — Size by volatility.** `position size = risk budget ÷ stop distance`.
  A pair that moves twice as much needs a stop about twice as wide and half
  the size. The macro view picks the direction; volatility picks the size.
  Never let a strong story increase the position.
- **14 — Flows and positioning.** Crowded longs → good news fails. Crowded
  shorts → bad news fails. Thin liquidity → sharp spikes. Risk-off flows →
  haven bid. Positioning data is delayed: use it as context.
- **15 — The weakest link.** If each link holds with confidence q, the view
  holds with `P = q^k`. Five links at 80% = 33%, not 80%. Name the weakest
  link and what data would break it. If you cannot name it, you have no view.
- **16 — Every edge fades.** Review each view after every major release and
  every central-bank meeting for the currencies involved. Decide in advance
  what data ends the view.
- **17 — Hot CPI worked case.** Headline hot, core barely above forecast,
  prior revised down, hike mostly priced → the currency rises for minutes
  then fades. Moves last when the surprise is large, revisions agree, and
  little was priced.
- **18 — Good views look wrong.** A sound view can lose for weeks. Being
  early and being wrong look the same at first. Change the view when the
  reasons change, not when the price moves.
- **19 — Five checks, one page:** Event → Surprise → Pricing → Divergence →
  Risk. Review after each release and meeting.
- **20 — Four stages before real size:** Watch → Journal → Paper trade →
  Small real size. Move up one stage at a time. If a stage fails, go back
  down.

**Use in HUBB:**

- The 5-check line is a good fit for the pre-trade sheet or the trade
  ticket: `Event → Surprise → Pricing → Divergence → Risk`.
- "Name the weakest link" pairs with "what would prove me wrong".
- The four stages map to the Study Guide (watch → journal → paper → small).
- The size rule is already the app's 0.5% risk logic; the copy "volatility
  picks the size, not conviction" belongs in the risk notes.
- Crowded-position warning can sit on the COT page (net position near a
  multi-year extreme = good news may fail).

## 3. @ridajarid2 — Fundamentals to trade any chart (notes 12–16)

Source: https://x.com/ridajarid2/status/2133175608402428219

- **12 — The words beat the decision.** The statement and the dot plot can
  say one thing while the market prices another. The gap between the
  central bank's words and market pricing is where the trade sits.
- **13 — Reading the calendar.** The week starts with the calendar: big
  releases, central-bank speakers, holidays that thin the market. Days
  before a big number usually range; breakouts before it fail often. Plan
  the week around the biggest event. Check release times in your own
  timezone. Size down before the release.
- **14 — Four macro setups** (chart only for the entry; pick the setup
  before the release, never after the candle):

  | Setup | When | Wait for |
  | --- | --- | --- |
  | Continuation | Print outside the range | The pullback after the spike (cleanest) |
  | Fade | In line or tiny surprise | The spike stalling at a level |
  | Divergence | Data says one thing, price ignores it | Price agreeing with the data |
  | Range break | Quiet days before a release | The break after the number |

- **15 — One trade, written down.** Journal every trade as a chain:
  catalyst → surprise → repricing → entry → review. Example: core CPI 0.5%
  vs 0.3% forecast → hawkish → yields and dollar up → long dollar on the
  pullback → exit when yields roll over. Note what can go wrong: details
  weaker than the headline, a speaker pushing back, or the move already
  done before entry.
- **16 — Pre-trade checklist:** Calendar; Forecast + bank range; Fed lens;
  Chain (yields, dollar, stocks); Setup; Size; Review (grade the read
  first, then the result).
  One-line guide: *Find the catalyst, measure the surprise, follow the
  repricing, use the chart for timing.*
  Numbers: Fed target 2%, 8 meetings a year, NFP first Friday, preferred
  gauge PCE.

**Use in HUBB:**

- Setup type (continuation / fade / divergence / range break) is a simple
  optional field on the trade ticket and journal.
- "Grade the read first, then the result" is a journal review prompt.
- The checklist overlaps the pre-trade sheet; add the missing "Fed lens"
  question and "bank forecast range" line.

## 4. @Capital_Hungry — pre-release jobs pack

Source: https://x.com/Capital_Hungry/status/2095776803025523069

Two images show his pre-release pack for the Aug 2026 US jobs report:
establishment-survey sector build-up → bottom-up payroll call below
consensus, plus household-survey arithmetic (an unemployment drop driven by
participation, not hiring).

**Use in HUBB:** method only. Write the expected number and the one number
that changes the view before the release. HUBB already blocks fresh entries
around the release (`news-guard.ts`). This is US-specific and not reusable
as free data.

## 5. @Seb_TFX — macro + auction masterclass

Source: https://x.com/Seb_TFX/status/2125372541095039404

Slide 2 carries the auction table: balance, imbalance, failed auction, and
the transmission chain (data → rate expectations → dollar → gold/FX). HUBB
already has this in `docs/x-posts-notes.md` §5 and in the auction verdict
on pair tickets.

---

## What is new and worth building

1. **Pre-trade sheet additions:** "core vs forecast" line; "what is priced"
   line; the 5 checks (Event → Surprise → Pricing → Divergence → Risk);
   "name the weakest link"; "wait 15 minutes, first candle is noise".
2. **Trade ticket / journal:** setup type (4 choices) and a "grade the read
   before the result" field.
3. **COT page:** crowded-position note (good news can fail when longs are
   crowded).
4. **Study Guide:** the four stages (watch → journal → paper → small real
   size) and "every edge fades — set the review date".

Nothing here changes the risk rules: 0.5% per trade stays the ceiling.
