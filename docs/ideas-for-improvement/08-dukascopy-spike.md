# Dukascopy 1-minute data spike (29 Dec 2026)

Question: can free Dukascopy 1-minute bars replace/augment Yahoo 15m/1h for
spread-normalized reaction measurement and pre-release drift?

## What was tried

Direct datafeed URLs (the long-standing public pattern), EURUSD 1m files:

- `https://datafeed.dukascopy.com/datafeed/EURUSD/2026/12/24/12h_1m_prevbi5`
- same pattern for 23, 17, 10 Dec 2026, plus a HEAD check on 27 Dec

## Result: unreachable from here today

- 24/23 Dec: nginx **404** page (3,464-byte HTML error page, not LZMA data)
- 17/10/27 Dec: **503 Service Unavailable** (107-byte response)

So the public datafeed either changed its URL scheme, is down over the
holiday period, or blocks this network. No bars were decoded today, so the
planned checks (timestamp sanity, weekend gaps, overlap vs Yahoo 1h closes,
spread sanity) could **not** be run. This spike is inconclusive about data
quality — it only proves the endpoint is not reachable as-is.

## Where things stand instead

- Stooq daily history was downloaded 28 Dec 2026 before its 1 Jan 2027
  shutdown (224 MB world daily zip; 28 FX crosses extracted locally to
  `stooq_archive/daily_fx/`, outside the repo). That covers long daily
  backtests; it does not give 1-minute or spread data.
- Yahoo 15m/1h remains the intraday source; 1h whipsaw stays core-4 only.

## Next step when revisited

Retry the datafeed in January (post-holiday) and check whether Dukascopy
moved endpoints (their site now pushes the JForex/Swissquote stack). Until
a file actually downloads and decodes, do not design reaction measurement
around 1-minute data.
