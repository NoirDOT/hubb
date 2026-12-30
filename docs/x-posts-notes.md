# Notes from nine X posts — completed reading

All nine posts have now been read in full, including images, the linked
Google Sheet and the linked Substack. Rules below are transcribed from the
posts themselves; "Use in HUBB" lines map each idea to what the app already
does or should do next. Full links are `https://x.com/<handle>/status/<id>`.

---

## 10. @mlemoglie — https://x.com/mlemoglie/status/2132053315676430468 (13 Dec 2026)

No trading rule. It is a tool share: **MacroEconometricModels.jl** by
Wookyung Chung (free, Julia, GPL-3.0) — see
https://github.com/FriedmanJP/MacroEconometricModels.jl

What it holds: standard macro models in one place — VAR/VECM/Bayesian VAR,
factor models and nowcasting (DFM/BVAR for mixed-frequency data),
GARCH/volatility, VAR forecasts with impulse-response charts,
local projections, DSGE, difference-in-differences and event studies,
plus built-in data (FRED-MD, FRED-QD, Penn World Table).

**Use in HUBB:** background only. Research/nowcast toolkit, not a live
trading signal and not a data feed — it gives no prices, no levels and no
entry rule. Keep our rule from post 2: forecast and price-in first,
auction second. Do not trade on this alone.

## 11. @tradeloqfx — https://x.com/tradeloqfx/status/2132512128158622154 (14 Dec 2026)

Six-image "G10 Macro Terminal" weekly outlook (Monday 14 Dec 2026 morning
edition). Regime call: **the hawkish Fed still leads** — dollar into the
last big central-bank week of 2026 after a seventh straight weekly gain;
oil fell ~6% Friday on oversupply; ECB + BoE decide Thu 17 Dec, BoJ Fri
18 Dec. VIX 23.3, WTI ~$78, Brent ~$85.

Biases (policy path + 2Y gap + pricing-vs-guidance; strength = how many of
the long/medium/short cycles agree, 3/3 = Strong, 2/3 = Moderate):

- **AUD/NZD bearish, strong** (1.2115): RBA on hold with ~16bp cuts priced
  over three meetings vs RBNZ hiking (peak lifted to 3.5%). 2Y gap +76bp
  narrowing (~19bp in a month), pair falling with it.
- **USD/CHF bullish, strong** (0.8633): widest 2Y gap in G10 (+455bp).
  SNB forecast assumes 0% throughout, yet market prices ~41bp of SNB
  hikes by end-2027 (49% for a March hike). Main risk: CHF safe-haven bid.
- **USD/CAD bullish, strong** (1.4381): Fed hiking vs BoC neutral after
  dropping its tightening hint; oil weak. Canada CPI Mon 14 Dec 18:30 PKT
  is the key test.
- **GBP/AUD bullish, moderate, event-dependent** (1.9833): BoE hike Thu
  75% priced but economists split (30 of 47); UK CPI Wed is the key test
  for the GBP leg.
- **USD/JPY neutral** (161.42): Tankan 27 (highest since 1991) backs a BoJ
  hike Friday; spot sits in the 161–162 zone where Tokyo warns of action.
- **EUR/USD no edge** (1.0789): both ECB and Fed hiking and priced in line
  (2Y gap −176bp, bearish trend, but no mispricing).

Pricing-vs-guidance divergences ranked: SNB market +41bp hawkish vs a 0%
SNB forecast (largest), RBA market ~16bp dovish vs "restrictive for a
time", BoE market more hawkish than a split MPC, BoJ market ~9bp below
consensus (1.50%). Fed (83.8% for Jan +25bp, peak 4.68%) and ECB (93.2%
for 17 Dec) priced in line with guidance — USD support comes from the
*level* of rates, not mispricing.

**Use in HUBB:** this is the Sunday-wizard format done professionally —
one regime, ranked biases with strength and the key event per pair. Our
Guided page independently picked **Long USD/CHF** the same morning
(features aligned: Fed hiking vs SNB 0%, widest 2Y gap), so the two views
corroborate. Tradeloq's extra long (USD/CAD) prints its CPI today —
per our rules: no fresh entry on the release, wait for auction
acceptance. The Thu/Fri ECB+BoE+BoJ cluster is an event week: expect
guided gates to block or demand acceptance triggers. Their 2Y-gap ranking
is what our intermarket differentials already compute; the
pricing-vs-guidance table is the piece we only have for the USD (SOFR
implied-path proxy) — SNB/RBA divergences have no free-data equivalent
yet, so treat those two rows as context, not signals.

## 12. @CognitoMacro — https://x.com/CognitoMacro/status/2137555833143832676 (28 Dec 2026)

*"Three websites I use for macro FX: Macro research: substack.com · Live
news feed: financialjuice.com · Macro models & analysis:
cognitomacro.com · Any others I'm missing?"*

**Use in HUBB:** this is his whole stack in one post. (1) Substack is his
research feed (`cognitoupdates.substack.com` — the weekly breakdowns behind
his model posts; free posts are readable without paying). (2) FinancialJuice
is his live headline feed — the same service whose free-tier API key we
could not obtain; HUBB currently covers this job with free calendar and
headline sources, so nothing changes unless API access is granted. (3)
cognitomacro.com is the terminal whose 16 models are counted in
`docs/macro-tweets-ideas.md` — we already have equivalents or proxies for
11 of them; the gaps remain commentary tracking, inflation swaps, 25-delta
risk reversals and BEER fair value.

## 13. @Globalflows (Capital Flows) — interest-rates primer (28 Dec 2026)

Tweet (28 Dec): steps to become an interest-rate trader — get
@EffMktHype's book *Bondistan* (gumroad; the primer links a PDF copy at
docdroid), feed it to your AI, then work through the free-paper list at
https://www.capitalflowsresearch.com/p/interest-rates-primer and build
regime models on TradingView/Yahoo/CME data. The primer itself (21 May
2024) is a structured curriculum:

- **Variables:** catalyst releases classified three ways — print vs
  expectations, initial price response size/direction, and whether price
  mean-reverts into the next high-volume window; plus positioning, curve
  segments (3m2y front end vs long end), and options-implied vol/skew.
- **Decomposition:** a long yield = realised short rate + expected short
  rate path + term premium. Front-end pricing is judged against the level
  *and* rate of change of inflation: that combination decides momentum vs
  mean-reversion regimes, and the higher-timeframe regime frames any
  shorter-term trade.
- **Trade selection:** don't take a view on a single catalyst unless the
  market's pricing of it is demonstrably offside (asymmetry from a larger
  mispricing, not a coin flip on one print); isolate which risk you are
  actually expressing (direction/speed/vol/timing — the options Greeks);
  flows clear mainly at CPI/NFP/FOMC, and backtested catalyst edges decay
  across regimes.
- **Free paper list:** ~20 SSRN links (abstract ids incl. 3232721, 1709636,
  2136820, 637481, 2055346, 1851854, 38460, 982) plus the NY Fed yield-curve
  FAQ. Book list overlaps our own library (Gliner; Willer et al.; Murphy —
  all already in the Downloads folder reviewed 27 Dec).

**Use in HUBB:** most of the framework is already implemented in our own
terms — catalyst scenario prep (guided brief), priced-in vs surprise
(SOFR path + BoE SONIA OIS), measured reactions at +1h/+1d/+5d/+21d with
whipsaw (the primer's response-size/mean-reversion classification),
regime suite, and driver attribution. Built later from this primer:
term-premium decomposition (NY Fed ACM via FRED THREEFYTP series, Advisor
“Rates decomposition & reflexivity” section), front-end 3m2y-vs-inflation-pace
regime, reflexivity check (20d-vs-60d correlation flips on stored bars), and
a typical-path classifier on the horizons table, and curve-regime
classification for all tenor combinations with 10Y nominal = real +
breakeven attribution and a Fed-funds-minus-CPI restraint gauge
(`curve-regimes.ts`), UK real gilt yields from the BoE real curve with a
GBP−US real differential, carry-to-vol in relative value, and a heuristic
demand/supply inflation split (oil 3m vs unemployment 6m). Still missing: options
vol/skew/Greeks expression — no free FX vol feed (Yahoo options needs a
crumb; see 05 doc). The *Bondistan* PDF is linked from the primer for the
user to read directly; we do not copy its text into the repo.

## 14. @VivekVRao1 — Stooq free historical quotes (24 Aug 2025)

https://x.com/VivekVRao1/status/1959651390017389014 — Stooq (Polish) offers
free historical intraday and daily quotes in big zip files: 5-minute back
~5 months, hourly ~16 months, daily since inception (stooq.com/db/h/).

**Checked live 28 Dec 2026 — do not build on it:** (1) the site banner
announces free historical data ends **1 Jan 2027** with no paid successor
planned; (2) data is personal-use only, commercial use prohibited;
(3) server-side fetches hit a JavaScript proof-of-work challenge (a real
browser passes it; Vercel/serverless requests do not get CSVs). Yahoo
already matches or beats the retention we use (1h ~24 months there vs
Stooq ~16), and FRED covers daily closes. A manual one-off download of
the daily zip before shutdown remains possible for a personal deep-history
archive, but nothing in HUBB depends on it. See docs/free-data.md.

## 15. @lodestarmacro — "How to use macro to win at trading" (29 Dec 2026)

https://x.com/lodestarmacro/status/2137902334441345198 — a 10-page Lodestar
Macro guide (image slides) covering the full loop: write the calendar,
forecast and invalidation before each release; read surprises against
expectations (details + revisions, not headlines); judge central banks by
the path and guidance, not the decision; track the 2-year yield gap's
*change* between the two currencies; compare each economy against its own
central bank's expectations first; confirm with three *different* kinds of
evidence (data surprises, yield gap, price trend — never double-count the
same data); check flows/positioning (COT) and risk regime (carry unwind,
haven demand); find the weakest link in the causal chain; size by
volatility (ATR/stop distance), count shared exposure across positions,
budget spread/slippage/swap and gap-beyond-stop risk; wait for the release
to settle and check the 2-year confirmation; match holding period to the
reason's timeframe; record confidence before outcomes and review decisions,
not just results.

**Use in HUBB:** nearly all of this is already implemented in our own terms
(guided pre-event scenarios, priced-in SOFR/BoE OIS paths, measured
surprise reactions + horizons with wait-to-settle +1h, 2Y differentials with
change tracking, COT percentiles, regime suite, shared-exposure via the
USD-factor view, execution costs in Study Guide Module 15, probability/Brier
scoring on event calls). Two elements worth stealing explicitly: (1) the
"pick indicators first" multiple-comparisons warning — our claim gating by
sample size is the same discipline from the other side; (2) naming the
*weakest link* in the daily view — the least-certain component of the
current macro chain — which the explainer's conflict reporting approximates
but does not yet state in one line. Sources cited by the guide (Treasury par
yields, Fed, ECB, BLS, CFTC, FRED DGS2) are all already HUBB primary sources.

## 16. New X bookmarks checked (29 Dec 2026 dump)

Checked the user's latest bookmark-page dump (13 posts, 27–29 Dec). Mostly
already-known material (Globalflows primer #13, HERMES/De-Americanisation
arXiv links — PDFs now in Downloads, Nyx tiny-LLM open-source update,
free-books Notion list). Three items are new:

- **@CognitoMacro, "My approach to FX in 2027"** — six-step loop: identify
  the macro regime → assess relative economic momentum → understand central
  bank reaction functions → analyse what's priced in → identify divergences
  → establish the main driver; repeat until the thesis changes. This is
  exactly the Advisor's current architecture (regime suite → surprise
  momentum → reaction functions via paths/asymmetry → driver attribution),
  so no new build — it validates the existing order.
- **@Vincent42_biu on LeJEPA-WM** — Brown/Chicago "world model" claim:
  Sharpe 8.55 backtested on US stocks 2015–2024. Treat as unverified hype
  until methodology/data are inspectable; not buildable on free data here
  and not used.
- **@JonatanRandin** — EURUSD possibly approaching a long-term cyclical
  bottom (major lows 2–3 years apart since 2017). A chart-cycle opinion,
  recorded as sentiment colour only; HUBB's EURUSD view comes from
  differentials/paths, not cycle counting.

Everything else in the dump (ICAN study posts, AI-agents roadmap zip,
hedge-fund career roadmap, sector-rotation tracker promo, free-university
aggregator, systematic-strategy marketing) has no HUBB model content and
was not filed further.

## 1. @MacroTrench — https://x.com/MacroTrench/status/2131959750786965773

Actual text — *"Sunday macro preparation: reassess central bank expectations ·
identify relative yield divergences · review positioning · map upcoming
catalysts · define what would invalidate your thesis. Then open the charts."*

**Rule:** one clear macro view, set before the charts; invalidation written
first. Do not collect many views.

**Use in HUBB:** one bias per pair set pre-session (`bias <PAIR> <view>` in
the Telegram bot — verified in `src/app/api/edgelog/telegram/route.ts`,
which holds trades that go against the logged bias).

## 2. @ridajarid2 — https://x.com/ridajarid2/status/2131521401995792387

Five images: a field guide, *"How to Use the Fundamentals to Trade Any
Market"* (worked example: FOMC 9 Dec + CPI 10 Dec 2026, when S&P fell 2.9%
and gold >1,500 pips in a session).

Rules read from the pictures:

- **Chain:** a number prints → rate expectations move → yields and the
  dollar react → only then do stocks, gold and FX reprice. Three tabs on a
  data day: rate futures, dollar index, 10Y yield. All three leaning the
  same way = the move lasts; disagreement = chop.
- **Map the release before it prints** — five questions: Forecast? Pricing
  (already in futures)? Surprise (what result changes the rate path)?
  Dollar (leaning the same way)? Level (where is price in the auction)?
  Plus a sixth: what happened last time? Field rule: *"Before every release,
  write down the one number that would change the Fed's next move."*
- **Priced-in decides everything:** a fully priced hike is old news; the
  dots/presser carry the trade. After a hawkish Fed, an on-forecast number
  is a confirmation — trade the path it confirms. A calm close on a hawkish
  day needs a second look.
- **Price is an auction:** fundamentals for direction, auction for timing.
  High volume = value accepted; fast thin moves = rejection. Three checks
  after any release — Hold (beyond the old high/low >1 session?), Build
  (volume grew there?), Follow-through (next data point pushes further or
  back inside?). A push above value failing twice rotates back through
  value. *"A breakout needs acceptance — give it one session."*
- **Dollar cross-check:** dollar up + stocks down + gold down = rates
  story/risk-off; dollar up + stocks down + gold up = fear bid; dollar down
  + stocks/gold up = easing story. 10Y is the third vote.
- **Pre-trade sheet (one page, filled before the print):** forecast,
  futures pricing, path-changer number, dollar lean, acceptance level —
  with a 3-branch tree (hot / on forecast / cool) written in advance.

> Provenance: the author's profile links `mrktedge.ai/?ref=rida` (see §7).

**Use in HUBB:** implemented as the Calendar-page pre-trade sheet
(`src/routes/quantmacro/PreTradeSheet.tsx` +
`src/lib/quant-macro/pre-trade-sheet.ts`, branches per release) and the
auction-acceptance verdict in pair tickets
(`src/lib/quant-macro/auction-acceptance.ts`).

## 3. @jeeniuzx — https://x.com/jeeniuzx/status/2131424317309104443

Full text: a professional macro trader doesn't say "I'm bullish USD" — they
build a chain of evidence: **Growth → Inflation (surprise vs expectations,
not the level) → Central-bank expectations → Rate differential (relative
change) → Risk sentiment → Positioning → Price**, then define
Thesis → Trigger → Invalidation. If signals conflict, the trade is smaller,
the timing is wrong, or there is no trade. *"Macro explains the environment.
Price tells you when the market agrees."* (The attached image is a generic
diagram: 4 core elements — Economic Indicators, Monetary Policy, Market
Sentiment, Geopolitics.)

**Use in HUBB:** reason first in the pre-trade note, then the entry. If you
cannot write the reason, there is no trade. Quant Macro composite v2
(`composite.ts`) now blends realised policy path with the ex-post real
rate, inflation level with 3m YoY momentum, and growth with GDP momentum +
unemployment change — closer to this chain, still without an OIS path feed.

## 4. @AnantaSumantera — https://x.com/AnantaSumantera/status/2128343791325327686

Retrieved post text covers deeper processing (data → implications →
connections), and truncates there. ⚠️ The "one idea per trade, small fixed
risk" line in earlier notes could **not** be verified in the retrieved post
body — it may live in thread replies. Keep the rule (the journal already
caps one trade at 0.5% and holds new trades on day-risk/daily-loss), but
don't cite this post alone for it.

## 5. @Seb_TFX — https://x.com/Seb_TFX/status/2125372541095039404

Two images: *"Macro tells you what should reprice. The auction tells you
whether it is."* — trading macro with auction market theory.

- **Three auction states:** Balance (overlapping value, rotations to POC —
  fade the edges), Imbalance (initiative activity, value migrating — trade
  with it), Failed auction (breaks out, can't hold outside, returns inside
  — narrative rejected, target the other side).
- **Transmission chain, each link its own auction:** data → rate
  expectations → dollar → gold/FX. Read ZT/ZN and 6E profiles, not just the
  traded asset (DXY has no futures volume). Gold value migrating lower
  while ZN value migrates lower (yields up) = repricing; gold breaking out
  while rates stay in yesterday's value = spike — cut size or fade.
- **Hot CPI worked example:** acceptance (TPOs build below VAL, value
  migrates lower, US2Y holds highs → continuation) vs rejection (back
  inside within 1–2 periods, buying tail, yields fade → fade to POC).
  *"Same number. Opposite trades. The auction decides."*
- **Don't treat correlations as laws:** gold decoupled from real yields in
  2022–25 on central-bank buying; when the chain breaks, the auction is the
  tiebreaker.
- **HTF bias:** weekly/monthly composite profiles first; macro regime +
  HTF value migration agree → directional, disagree → range or flat.
  Event playbook: pre-event balance stores energy; mark prior-day
  VAH/VAL/POC, naked POCs, single prints, poor highs/lows; after — time =
  acceptance, tail = rejection. Open types: Open-Drive (conviction),
  Open-Test-Drive, Open-Auction (no edge yet).
- Closing checklist ends with: *"What would a failed auction look like
  here, and is my invalidation defined before I enter?"*

**Use in HUBB:** pair tickets now carry a daily-close auction verdict
(`auction-acceptance.ts`); a failed breakout in the trade direction forces
action **Wait** in `pair-state.ts`. Daily spot bars have no volume profile,
so this is the time leg only — labelled as such on the ticket.

## 6. @tdarling1 — https://x.com/tdarling1/status/2116939317150884339

Post: *"Macro Cheat Sheet — lots of transition underway"* + Google Sheet
(opened and exported) + preview image. The sheet is Ted Darling's **42M
Regime dashboard** (snapshot 10/30/26): ~40 tickers (rates TNX/UST2Y, HYG,
SPX/NAZ/IWM, sector ETFs, TLT, commodity ETFs GDX/DBC/WTIC/gold/silver/
copper, global indices, VIX, USD/GBP/USDJPYY, BTC) with weekly and
long-term expected-move bands (LERR/HERR), reward/risk, trend deviation,
weekly % rank, and 5-year seasonality (best months at 80%/100% hit rates +
"avoid" month). No written rules in the sheet — the dashboard structure
(trend vs bands + seasonality colour) is the method. Seasonality hit-rates
on 5 samples are colour, not edge.

Sheet title "Risk Ranges" (tab "42M REGIME"):
https://docs.google.com/spreadsheets/d/1I4a0Sg6dyiEC2PT5P13qggfR8YeiDP_DPLYfvU4qvRo/edit?gid=1154760716
Snapshot specifics (10/30/26): the only clear BUY marks are IWM and NATGAS.
Key FX/levels rows — USD 101.96 (range 101.55–102.51, trend 99.6), GBP 1.339
(1.317–1.346, trend 1.349), USDJPY 157.55 (156.96–158.92, trend 157.81),
GOLD 3874 (3794–4099, trend 4343), TNX 4.929, UST2Y 4.598. Williams %R is
the "W%R" column; row tags read "42MWM - NP/HP/MP" (sheet does not define
an action for them).

**Use in HUBB:** levels map, not a signal — the sheet gives no entry, stop
or size rule, so never trade a row on the sheet alone. Built (weekly note
only): the Daily Routine page carries the Risk Ranges sheet as background
context and explicitly not an entry rule. HUBB's regime view covers the
same ground with live data.

## 7. @nilxbh — https://x.com/nilxbh/status/2099529372415717805

Founder ad for **MRKT** (Nilabh Anand, co-founder/CEO of MRKT AI;
`mrktedge.ai`, X `@MRKT_AI`). No trading rule in the post itself; the
photograph shows the MRKT terminal annotating a gold move ("smart money
priced in a hawkish Fed…"). See the MRKT section below.

## 8. @Capital_Hungry — https://x.com/Capital_Hungry/status/2095776803025523069

*"I NEVER trade the actual release for fresh entries"* — spread spikes and
slippage, LTF liquidity grabs, rarely one-sided; **the key is predicting
ahead of time.** The two attached images are his actual pre-release pack
for the Aug-2026 US jobs report: establishment-survey sector build-up →
bottom-up payroll call **sub-100k (~0k centre) vs ~+55k consensus**, plus
household-survey arithmetic (July's unemployment fall to 4.1% was
participation-driven — a mechanically fragile print).

**Use in HUBB:** built — `src/lib/edgelog/news-guard.ts` warns when a trade
sits within 30 minutes of a High/Medium release ("Do not enter on the
release. Wait 30 minutes, then trade the confirmed move"), and the bot
applies the same guard on new trades.

## 9. @macro_punting — https://x.com/macro_punting/status/2091615002662736049

Points to JWS Substack **#8 "Playing Devil's Advocate"** (read in full):
a year of bearish-rates arguments (strong nominal-growth engines, labour
not as weak as vibes, inflation pressure everywhere) became consensus, so
the author steelmans the bull case — front end (Warsh held in July on
stronger data than now; core PCE momentum cooled; ECI 3.6% isn't generating
wage-push; "a frozen labour market is not a tight one"; the three July
dissenters lose votes in Jan-2027; task forces lean monetarist + a wider
1–3% tolerance that reads dovish at the front but does **not** lower r\*
at the long end), belly (2y1y at the top of its range — a rally needs the
market to price *cuts*, which needs growth's second derivative to roll
over; fiscal impulse, front-loaded consumer demand, AI capex deceleration),
long end (separate the *value* question — what real rate clears given
return on capital/productivity — from the *spread* question — who is the
marginal buyer given deficits and impaired price-insensitive demand;
positioning/short-covering is the only "bullish" bid and it isn't durable).
Expression specifics from the article: front end — cautiously long only if
the ~40bp of priced hikes fail to arrive, in limited-loss option form
rather than linear (being wrong can mean three hikes); belly — decay into
receivers later, hedged for inflation shock today, or flatteners (e.g.
SOFR M7–Z8), and cheaper SOFR Reds call structures for the cuts tail;
long end — trade a short-covering squeeze as a squeeze, not a trend change.
Cited levels: 2y1y ranged 2.75–3% to 4–4.25% post-COVID and sat at 4.15%
when he wrote; a "hot" core print is above ~0.30% m/m.

**Portable rule:** when your view becomes consensus, the burden of proof
flips onto you. Steelman the other side, name what would change your mind,
and keep front-end / belly / long-end drivers separate.

---

## MRKT (`@MRKT_AI`, mrktedge.ai) — looked at, per request

A paid **news-reaction terminal** for gold, NQ, ES (now BTC): every headline
scored helps/hurts your market live; a Macro Heat Map of stories by impact;
news grouped into stories with tappable causal chains; a calendar with
**forecast ranges and per-outcome playbooks**; News Replay (replay past
news days bar-by-bar); Smart Money Flows; chart levels with an explicit
invalidation line; 24/7 news agents (Fed/Trump/Data/Geo/Gold/custom),
squawk, and MCP into Claude/ChatGPT/Grok/Cursor. Their own FAQ: *"Does
MRKT predict where price will go? No — it explains why price moved and
links each headline to price."* Listed pricing ~$45/$80/$180 per month
(Essential/Pro/Ultra); futures prices delayed today (live CME "soon" for
Pro/Ultra).

**Vs HUBB:** MRKT is strongest exactly where HUBB is weakest — live
headline→price tracing, priced-in ranges/playbooks, intraday replay and
auction levels — for US-centric instruments. HUBB is strongest where MRKT
doesn't go: G10 currency composites from FRED/COT, backtests, and journal
integration (bias log, news guard, risk caps). Complements, not substitutes.
Its free masterclass (6 episodes, presented by Nilabh) covers the same
ground as posts 2/5: growth/inflation/policy/liquidity, surprise vs the
institutional range, and a complete macro routine.

---

---

## 10. @MacroTrench - https://x.com/MacroTrench (timeline pasted 2026-12-23)

Independent macro research account. The posts that carried usable rules:

- **Direction ≠ profitable trade.** "You can get the macro thesis completely
  right and still lose money because of timing, positioning and what's
  already priced in. Direction is only half the battle."
- **Stale inputs.** CPI breadth was juiced by an oil spike that had already
  reversed 23% - so a Fed official's 50bp talk was based on data that no
  longer described the market. Check whether the driver reversed before
  trusting the conclusion.
- **Look inside CPI.** The sticky issue is shelter/OER (policy itself chokes
  housing supply); strip it out and supercore was cooling - no wage-price
  spiral. One hot component ≠ broad heat.
- **Energy leads the headline.** Falling oil/gasoline implies a cooler next
  CPI via base effects (and the reverse when they turn).
- **One print ≠ policy path.** "CPI was a beat, so the 50bp hike is real" -
  a print moves odds, not the decision; the reaction is the repricing
  versus what was already priced.
- **Positioning extremes.** EUR specs at an 11-year net short, US L/S
  leverage at the 0th percentile (biggest de-gross since Covid): a washed-out
  market while everyone watches the tech unwind.

**Use in HUBB:** added as study-guide checks in modules 2, 3, 5 and 11;
mirrors the gate's priced-in and digest logic.

## 11. @fxmacroguy - https://x.com/fxmacroguy (timeline pasted 2026-12-23)

40-year FX macro trader. The posts that carried usable rules:

- **Sentiment extremes**: Sentix equity sentiment deteriorating sharply while
  AAII bears lag -> a bounce wouldn't be unreasonable.
- **Retail positioning as a signal**: retail traders piled into AUD, NZD and
  JPY (via Dukascopy) - crowd positioning to fade, not follow.
- **COT detail**: large traders buying the ES dip while commercials sold -
  watch who is on each side, not just the net.
- **Long-horizon context**: the move in 10y yields was the second monthly
  breakout since 1981 - regime context over decades, not days.
- **Calendar discipline**: schedule the week around the calendar and get
  notified as events approach (his free guide) - the same weekly process
  HUBB automates.

**Use in HUBB:** positioning/sentiment check added to module 5; the COT
page already shows large-spec vs commercial sides.

## Study order note (user-supplied, no source link given)

If learning macro FX from scratch again, study in this order:

1. Monetary policy
2. Inflation and labour markets
3. Bond markets and interest rate differentials
4. Forward curves / implied policy
5. Risk sentiment / haven demand
6. Positioning
7. Cross-asset relationships

Then focus on putting it all together.

**Use in HUBB:** matches the existing chain from posts 2 and 3. HUBB covers
steps 1–3 and 5–6 with live FRED and COT data, plus the step-7 composite
(`composite.ts`). Step 4 (forward curves / implied policy) has no OIS path
feed yet — the app notes this gap. The "put it together" stage is the macro
bias log plus the Quant Macro composite.

---

*Reading completed 2026-12-14 from the posts, images, sheet export and
Substack text. Items marked ⚠️ were not verifiable in the retrieved post
body and are kept as unverified.*
