# Macro FX study guide (short version)

A short guide built from the user's study order and the rules in
`docs/x-posts-notes.md`. Each step lists the free data source it needs and
where it lives in HUBB. The in-app version is the Study Guide page
(`src/data/macro-study-guide.ts`, 13 weeks, policy-first order).

Learn in this order. Then put it all together.

---

## Step 1 — Monetary policy

- **Learn:** what a central bank can change (policy rate, balance sheet),
  what it looks at (growth, inflation, labour), and how its tone moves
  expectations before any number prints.
- **Rule (post 1, @MacroTrench):** write one clear macro view before the
  charts. Write what would prove you wrong first. Do not collect many views.
- **Rule (post 3, @jeeniuzx):** build a chain — growth → inflation surprise →
  central-bank expectations → rate gap → risk mood → positioning → price.
- **Free source:** FRED (`DFEDTARU`, `DFEDTARL`, `WALCL`, policy rates) with a
  free `FRED_API_KEY`. Central bank statements from each bank's own site.
- **In HUBB:** Central Banks page; `bias <PAIR> <view>` macro bias log in the
  Telegram bot.

## Step 2 — Inflation and labour markets

- **Learn:** the main prints (CPI, core PCE, non-farm payrolls, unemployment,
  wages). Read the **surprise versus the forecast**, not the level.
- **Rule (post 2, @ridajarid2):** before a release, write the one number that
  would change the central bank's next move. Map forecast, what is already
  priced, the surprise, the dollar lean, and the auction level. Write a
  three-branch plan: hot / on forecast / cool.
- **Rule (post 8, @Capital_Hungry):** do not enter on the release. Spreads are
  wide and the first move is often a trap. Position ahead of time or wait for
  the confirmed move.
- **Free source:** FRED (`CPIAUCSL`, `CPILFESL`, `PCEPILFE`, `PAYEMS`,
  `UNRATE`) plus the FRED release calendar. Forex Factory weekly JSON for the
  forward calendar and impact tier.
- **In HUBB:** Economic Data page; Pre-trade sheet on the Calendar page;
  news guard (`news-guard.ts`) blocks entries within 30 minutes of a
  High/Medium release.

## Step 3 — Bond markets and interest rate differentials

- **Learn:** yields at 2Y and 10Y, the spread between two countries' yields,
  and why the **change** in the gap matters more than the gap itself.
- **Rule (post 2):** check three votes before a trade: rate futures, the
  dollar index, and the 10Y yield. All three leaning the same way means the
  move can last. Disagreement means chop.
- **Free source:** FRED (`DGS2`, `DGS10`, `DGS30`, `T10Y2Y`, plus foreign 10Y
  series) and `BAMLH0A0HYM2` for credit stress.
- **In HUBB:** Currency Strength page; Quant Macro composite (`composite.ts`)
  mixes the policy path with the real rate and growth.

## Step 4 — Forward curves and implied policy

- **Learn:** what the market already expects the central bank to do. A hike
  that is fully priced is old news. The trade sits in what is **not** priced.
- **Rule (post 2):** the priced-in path decides everything. After a move, an
  on-forecast number confirms the new path. Trade the path it confirms.
- **Rule (post 9, @macro_punting):** when your view becomes consensus, the
  burden of proof flips onto you. Steelman the other side. Keep front end,
  belly, and long end separate.
- **Free source:** CME FedWatch is the usual free view of implied policy, but
  CME blocks automated reads from our server. FRED 2Y yield plus the FRED
  target-rate series is the free proxy HUBB uses.
- **Gap:** HUBB has no live OIS path feed yet. The app states this gap.
  Treat this step as study plus manual FedWatch checks.
- **Worked example (pricing for the first 2027 meetings, Dec 2026):** BoE
  +20.3bp, Fed +20.0bp, SNB +12.3bp, BoC +3.4bp, ECB +3.0bp, BoJ +1.7bp,
  RBA −1.5bp. RBA was the only bank priced to ease (CognitoMacro, saved at
  `Local AI and Macro.txt` 362-371). 12-month gap: Fed +56bp vs RBA −36bp =
  92bp, expression short AUDUSD (same file, 648-656). Read the gap, not the
  level.

## Step 5 — Risk sentiment and haven demand

- **Learn:** when money runs to safety (USD, JPY, CHF, gold) and when it runs
  to risk (AUD, NZD, EM). Read VIX, credit spreads, stocks, and gold together.
- **Rule (post 2):** dollar up + stocks down + gold down = rates story or
  risk-off. Dollar up + stocks down + gold up = fear bid. Dollar down +
  stocks and gold up = easing story.
- **Free source:** FRED (`VIXCLS`, `SP500`, `BAMLH0A0HYM2`, `WALCL`) and
  Yahoo Finance daily candles.
- **In HUBB:** Regime page; Macro Heat Map; risk ranges from post 6 as
  background only.

## Step 6 — Positioning

- **Learn:** who is already long or short. Crowded positions unwind fast.
  Positioning is a condition, not a timing signal.
- **Rule (post 1):** review positioning before the week opens, not after the
  move.
- **Free source:** CFTC Commitments of Traders (weekly, no key). Use both
  level and change. Example (Dec 2026): large speculators cut the AUD net
  short by 71,559 contracts in one week and were still net short 95,822
  (`Local AI and Macro.txt` 604-608). A big change is not the same as a
  small position.
- **In HUBB:** COT page; auto COT via FuturesBench and FRED mapping.

## Step 7 — Cross-asset relationships

- **Learn:** how rates, the dollar, gold, oil, and stocks move as one chain.
  Gold and yields link and unlink over years. Do not treat a correlation as
  a law.
- **Rule (post 5, @Seb_TFX):** macro tells you what should reprice. The
  auction tells you whether it is. Fundamentals give direction. Price action
  gives timing. Wait one session to confirm acceptance before you trust a
  breakout.
- **Free source:** FRED daily closes (`fred-prices.ts`) plus Yahoo Finance
  charts for ETFs and futures.
- **In HUBB:** Intermarket page; pair tickets with the auction verdict
  (`auction-acceptance.ts`).

---

## Putting it all together

- **Rule (post 3):** a macro trade has three parts: thesis, trigger,
  invalidation. If signals conflict, make the trade smaller or do not trade.
- **Rule (post 2):** price is an auction. Trade the confirmed move, not the
  first spike.
- **Rule (post 5):** a failed breakout against your trade forces the action
  **Wait**.
- **HUBB flow:** macro bias log → pre-trade sheet with three branches →
  news guard → pair ticket with auction verdict → journal with reason,
  auction state, and 0.5% risk → weekend week review.

## Free source list

| Source | Key | Use |
| --- | --- | --- |
| FRED | `FRED_API_KEY` (free) | Rates, CPI, labour, yields, VIX, credit, daily FX closes |
| CFTC COT | none | Weekly positioning |
| Forex Factory weekly JSON | none | Calendar and impact tier |
| FRED release calendar | `FRED_API_KEY` | Release dates and printed numbers |
| Yahoo Finance chart | none | Daily and intraday candles |
| RSS news feeds | none | Headlines |
| CME FedWatch | none (manual) | Implied policy path, viewed by hand |
| Quant Shelf (hft.md/quant-books) | none | 216 free quant and maths books with a 5-stage reading map (study only) |
| Capital Flows primers | none | Free macro primers hub: FX primer 1-5, rates, regime and country primers, book list (study only) |

## Known gaps for free data

- No free consensus forecast range (min / median / max).
- No second-level news feed (RSS lags).
- No free intraday FX history from FRED.
- No live OIS path feed for step 4.
