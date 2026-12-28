# Point-in-time macro data

Source: @macro_synergy, https://x.com/macro_synergy/status/2136011243475644754
(24 Dec 2026). A short video on "macro-quantamental" data. Two more videos are
linked in the post.

## The idea

A point-in-time series holds each value as the market saw it on that day. It
does not hold the value after later revisions.

Why it matters: US payrolls get two revisions after the first print. If you
backtest with today's final number, you trade data that did not exist on that
day. Your test looks better than real trading.

This is the largest known error in macro backtests. The post is right.

## What we already do

`src/lib/quant-macro/fred-proxy-backfill.ts` stores the first release of each
FRED series. It uses `fetchFredFirstReleaseSeries`. So the actual value on our
cards and in the reaction study is the first print, not the revised value.

## What is still wrong

The forecast side has no point-in-time data.

- The free calendar gives one forecast number, and only for the current week.
- Our proxy forecast is a rolling mean of past prints. That is not what
  analysts expected on that day.
- The reaction study compares the print with that mean. A surprise computed
  this way is a rough stand-in.

## Next step

| Step | Work | Cost |
| --- | --- | --- |
| 1 | Store the forecast value with its `asOf` date, so a later forecast does not overwrite the old one | Small |
| 2 | Keep the weekly calendar forecast in a table, keyed by event and date | Small |
| 3 | Label every backtest row as `forecast_source: calendar` or `proxy` | Small |
| 4 | Look for a free source of past consensus values | Research |

Step 4 is a search job. We do not know a free source yet. Until we find one, the
label in step 3 is the honest answer: "this surprise used a proxy forecast".

## Status update (28 Dec 2026)

Steps 1–3 are built on main: `forecastAsOf` is stored on QmEvent, surprise
rows carry their kind (`consensus`/`proxy`, labelled everywhere), and the
forecast archive table (`QmForecastSnapshot`) now records every distinct
pre-release calendar forecast from capture onward. Step 4 (historical
consensus values before capture started) remains open — no free source
found, and backfilling from revised series is explicitly not done.

## Do not do

- Do not backfill old forecasts from today's revised series. That repeats the
  error the post warns about.
