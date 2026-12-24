# Currency strength table

Source: @financialjuice, https://x.com/financialjuice/status/2135770917553017341
(23 Dec 2026). A link to their real-time currency strength chart (beta site).

## The idea

One line per currency. Each line is that currency's move against the other
seven, added up, over a short window. It shows which currency is strong now.

This is not a macro model. It is a display for trade timing: buy the strongest
against the weakest. It does not say why.

## Value for us

Low. We can rebuild it for free from bars we already store.

## How to build it

1. Read the stored bars for all 28 pairs of the 8 currencies.
2. Take the move over a window: 1 day and 1 week.
3. For each currency, average its move against the other seven, with the right
   sign.
4. Show a table: currency, 1-day score, 1-week score, rank.

Needs no new feed and no key.

## What it should not do

- Do not make it a ticket. Intraday strength flips fast.
- Do not mix it with the macro composite. One is timing, one is direction.

## Next step

Small job, no risk. Build it after the surprise index, not before.
