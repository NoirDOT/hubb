# Liquidity framework

Source: @altugozaslan, https://x.com/altugozaslan/status/2134943909738336277
(Turkish post on a liquidity framework).

## The idea

Price follows money. Before you read growth and inflation, check if money is
being added or taken away. The post splits liquidity into layers:

1. Central bank money — the balance sheet and reserves.
2. Bank credit — does a bank lend, or does it hold cash?
3. Market money — credit spreads, funding stress, repo.
4. Global money — the dollar and cross-border flows.

## What we already do

`docs/free-data.md` describes the liquidity force. It uses two free FRED series:

| Series | What it is | Weight |
| --- | --- | --- |
| `WALCL` | Fed total assets, weekly | 60% |
| `BAMLH0A0HYM2` | US high-yield credit spread, daily | 40% |

This force shows on the Best Pair Setups page as a backdrop. It does not change
a ticket, and no trade rule was tested on it. It covers layer 1 and part of
layer 3.

## What is missing

- Layer 2 (bank credit) needs loan data. Free, but monthly and slow.
- Layer 4 (global dollar) needs a cross-border flow or a dollar funding series.
  Free series exist but are weak.
- **Test added**: `scripts/liquidity-edge-test.ts` compares weekly force with next 5-day DXY/SPX move.

## Next step

Run a simple check before adding more layers. Take the force value each week.
Compare it with the next 5-day move of the dollar index and of the S&P 500. If
the force has no edge, keep it as context and stop. If it has an edge, then add
layer 2.

Do not add layers before that check. More inputs with no test is the same as
noise.
