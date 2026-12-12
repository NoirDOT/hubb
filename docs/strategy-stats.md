# My strategy stats

These are the tested numbers from the 687-chart SmartMoney workbook and the
performance-stats read. The journal uses them as the yardstick: a live trade is
only "as planned" when it fits these limits.

Machine-readable copy: `src/data/strategy-stats.json`.

## Headline

| Item | Value |
| --- | --- |
| Charts | 687 (593 scored, 94 not scored) |
| Win rate | 68.3% |
| Expectancy | +2.49R per trade |
| Total | +1,478.7R |
| Pace | +16.6R per month, 106 trades per month |
| Longest losing run | 5 |
| Account | Equity Edge Instant, $2,500 |
| Risk per trade | 0.5% = $12.50 |

## Per pair

| Pair | Charts | Win rate | Net R | Avg R | Use |
| --- | --- | --- | --- | --- | --- |
| EURUSD | 173 | 86.1% | +603.3 | +3.49 | Core engine |
| JP225 | 80 | 68.8% | +260.0 | +3.25 | Index; keep separate |
| AUDCHF | 158 | 63.9% | +227.9 | +1.60 | Standard |
| NZDCHF | 114 | 62.0% | +165.3 | +1.45 | Track sweeps |
| GBPCAD | 133 | 56.6% | +132.3 | +1.29 | Strict filter |
| GBPUSD | 20 | 70.0% | +72.7 | +3.64 | Small sample; do not size up |

## Where the edge lives

- Short setups: 76.8% win rate.
- Asia session: 80.0% win rate.
- 4h entries: +3.30R on average.
- Winners had room: +5.68R maximum favourable move.

## Timing and targets

- Best weekday: Monday, +2.09R on average.
- Targets: 3R 28%, 2.5R 26%, 2R 26%, 1.5R 20%.
- Winners hold 6 days at the median.
- 8% of months are profitable. Best month +444R, worst −0.87R.
- One month can carry the year. A slow month is not a broken system.

## Honesty ledger

| Issue | Size | Handling |
| --- | --- | --- |
| Hindsight bias | systemic | Real future candles were visible. 2.5R and 3R targets are ceilings, not forecasts. |
| Calibration gap | 72 points | Chart read says 85.5%. The journal says 68.3%. Plan on 68.3%. |
| Undated trades | 181 rows | No end date. In totals only, not in the monthly table. |
| Cost model | estimated | Spread and slippage are set per pair. Check against a real broker statement. |

## Account rules (Equity Edge Instant, $2,500)

| Rule | Limit |
| --- | --- |
| Daily loss | 3% = $75 |
| Max loss, trailing | 5% = $125 |
| Per trade cap | 1% = $25 |
| Profit split | 90% |
| Consistency | 15% day cap |
| Safety buffer | 3% |
| Trade length | 5+ days, 2 hours average |
| News window | Flat 8 minutes around high-impact news |
| Weekend | Flat by Friday |

## Why 0.5% is the ceiling

| Scenario | At 1% ($25) | At 0.5% ($12.50) |
| --- | --- | --- |
| Five losses in a row | −$125 = −5R | −$62.50 = −2.5R |
| Two-loss day | −$50 = 67% of daily | −$25 = 33% of daily |
| Biggest loss on record | −$35 | −$17.50 |
| 1R day against a $250 base | 10% of base | 8% of base |

After two losses in a session, stop for the day. Resume the next session at half
risk until you are back in profit. Never size up after a loss.

## Weekly rhythm

1. **Sunday:** prep. Read the week, write the high-impact news, mark the levels, keep a written bias.
2. **Monday:** prime. Best tested day. Take the A+ setups at 0.5%.
3. **Two losses:** stop for the day.
4. **Friday:** flatten before the close.
5. **Day 14:** review. Check the consistency rule and the 2× duration average. Request a test payout at +$200 with a clean ratio.

## How the journal should use this

- Expected value per trade: 68.3% × 2.49R is the plan. A run of 20 trades
  under −2.5R is inside the tested losing streak.
- Risk check: $12.50 per trade on a $2,500 account. The Trade Log fills
  `riskAmount` from entry, stop and size. A trade over $12.50 breaks the plan.
- These figures are hypothetical. They are not advice.
