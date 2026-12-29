# Free data sources the macro engine uses

All sources below cost nothing. Two need a free account key. The engine keeps
running when one source fails; it tags the field and logs a warning.

| Source | Key | What it gives | Limits we accept |
| --- | --- | --- | --- |
| FRED (St. Louis Fed) | `FRED_API_KEY` (free) | Policy rates, CPI, GDP, unemployment, yields, HY spread, VIX, S&P 500, oil, gas, and **daily FX closes** | One value a day. Some series are revised later. |
| CFTC COT | none | Weekly futures positioning for 8 currencies and the dollar | Weekly, 3-day lag. The CFTC "U.S. Dollar Index" rows stop in Feb 2022. |
| Forex Factory weekly JSON | none | Economic calendar: date, time, currency, impact, forecast, previous | No `actual` value in the feed. 2 downloads per 5 minutes. |
| FRED release calendar | `FRED_API_KEY` | Exact release dates and the printed number per release | Holds revised values, so the print can differ. |
| Yahoo Finance chart | none | Intraday and daily candles for ETFs, futures, index symbols | Rate-limits (HTTP 429) and blocks many servers. Free backup added. |
| RSS news feeds | none | Headlines from 12 sites for the news block | No real-time feed. Headline sentiment is keyword-based. |
| Stooq (checked 28 Dec 2026) | none | Free bulk historical daily/hourly/5-min quotes in zips (stooq.com/db/h/) | **Not used:** the site announces free data ends 1 Jan 2027, is personal-use only, and sits behind a JavaScript proof-of-work wall that blocks server fetches. Yahoo/FRED cover our needs. |

## What changed on 2026-12-10

- Yahoo Finance returned HTTP 429 from the server. `src/lib/quant-macro/fred-prices.ts`
  now gives a free daily-close backup from FRED for the dollar, all 8 currencies,
  VIX, S&P 500, WTI, and Henry Hub gas. See `FRED_PRICE_PROXY`.
- `fetchYahooCandles` calls the backup on an HTTP error, a timeout, or an empty
  answer. The caller does not change.
- Check it: `npx tsx scripts/check-fred-prices.ts` (needs `FRED_API_KEY`).
- Test the MRKT "trade the repricing" claim: `npx tsx scripts/repricing-study.ts`.

## Liquidity force (added 2026-12-10)

MRKT reads four forces. The engine now reads all four from free data. The
fourth, liquidity, comes from two FRED series and has no paid input:

| Series | What it is | Weight |
| --- | --- | --- |
| `WALCL` | Fed total assets, weekly (Wednesday) | 60% |
| `BAMLH0A0HYM2` | US high-yield credit spread, daily | 40% |

The force runs from −1 (money drained) to +1 (money added). It shows on the
Best Pair Setups page as a backdrop. It does not change a ticket, and no trade
rule was tested on it. Check it: `npx tsx scripts/check-liquidity.ts`.

## Checked 29 Dec 2026: The Desk Files free-data catalogue

Cross-checked thedeskfiles.com/free-market-data-api against this list.
HUBB already uses the relevant core (FRED, CFTC COT, World Bank, Yahoo).
Additional sources evaluated:

| Source | Verdict |
|---|---|
| Stooq CSV/zips | Dead 1 Jan 2027, personal-use only, browser-gated — not used (see above) |
| US Treasury FiscalData (avg interest rates on public debt) | Free, no key. Possible future fiscal-cost input; not wired (low priority) |
| BEA API (GDP by industry) | Free key. Possible nowcast refinement; GDPNow already covers the headline |
| BLS API direct | FRED already mirrors BLS; direct API only matters for per-component CPI (future) |
| ECB SDMX (EXR / yield curves) | FX reference rates redundant with FRED/Yahoo; OIS still not cleanly available |
| SEC EDGAR, FINRA, 13F | US equity fundamentals/flows — out of scope for FX macro |
| Binance/Kraken/Coinbase/Deribit/CoinGlass | Crypto venues (Deribit options are BTC-only) — out of scope |

## Gaps we cannot close for free

- **Consensus forecast ranges** (min / median / max per release). Forex Factory
  gives one forecast number. No free source gives the spread of bank views.
- **Real-time headlines.** RSS lags. A paid squawk or a logged-in X session is
  needed for second-level news.
- **Intraday FX history.** FRED is daily. The first 15 minutes after a release
  are not visible in free daily closes.
- **Gold, copper, corn, soy** in daily form. FRED gold series are discontinued;
  copper is monthly.
