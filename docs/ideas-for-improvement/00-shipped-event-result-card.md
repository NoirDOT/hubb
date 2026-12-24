# Shipped: post-event result card

Source: the user's own request. "What happened, and what to expect next" after a
release.

## What it does

At T+30m and T+2h after a release, the daily job builds a card and sends it to
Discord. A late card still goes out inside 12 hours, and says
`late card, N min after due`.

Each card says:

- the event, the currency and the printed value
- the forecast and the surprise
- the bucket it used
- the move of the linked pairs since the release
- what to watch next

## Files

| File | Job |
| --- | --- |
| `src/lib/quant-macro/event-result-note.ts` | Card text, bucket label, `detectUnitMismatch` |
| `src/lib/quant-macro/event-result-data.ts` | Reads the event, the forecast and the price bars |
| `src/lib/quant-macro/weekly-rhythm.ts` | Sends the card at T+30m and T+2h |
| `src/lib/quant-macro/number-guard.ts` | Stops a card that prints a number not in the input |
| `src/lib/quant-macro/event-result-note.test.ts` | 8 unit tests |

## The bucket rule

A surprise is `consensus` only when a real consensus exists. Our free calendar
has no `actual` value, so most printed values come from FRED. Those cards are
labelled `proxy`, with source `fred-proxy`. The card always states its bucket.

## The unit rule

A proxy series can use a different unit than the event. Example: EUR CPI y/y
printed 104.09 against a forecast of 103.673. That 104.09 is an index level, not
a percent change.

`detectUnitMismatch` flags a card when:

- the event is quoted in percent (y/y, m/m, q/q, yoy, mom, qoq, or a `%` sign)
  and the value is outside ±20, or
- the actual is more than 5 times larger or smaller than both the forecast and
  the previous value.

On a mismatch the card prints only the sign: "above forecast" or "below
forecast". It makes no z-score claim. It also shows a "Unit caution" line.

## Check

```
bun test src/lib/quant-macro/event-result-note.test.ts
```

8 tests, 18 expects, all pass. `npx tsc --noEmit` passes.

## Still open

- No live print for a consensus event. The free calendar has no actual value.
- The Discord webhook returns HTTP 401 from the server. Cards reach `QmAlert`
  but not Discord.
- AUD, CHF, CAD and NZD have no measured pairs yet.
- An event named "Change" that carries a level on the same scale is now flagged.
  Example: USD Non-Farm Employment Change printed +166.50 from a level.
  The rule checks the event name and the size of the values.

## New modules (built in this round)

- `src/lib/quant-macro/surprise-index.ts`: cross-event surprise index.
  One number per currency, from the last 30 days of surprises, with decay.
- `src/lib/quant-macro/currency-strength.ts`: currency strength table.
  1-day and 1-week score per currency, from stored bars.
- `storeForecastAsOf` in `src/lib/quant-macro/event-result-data.ts`:
  stores a forecast with its asOf date so a later revision does not overwrite
  the original expectation.
