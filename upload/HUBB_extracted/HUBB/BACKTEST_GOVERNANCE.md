# Backtest Governance Rules
> Extracted from Kieran Duff's "The Beginner's Guide to Systematic Trading" handbook.
> This document governs ALL backtesting work in this project.
> Explicit numerical thresholds are MUST-MEET floors/ceilings.
> Qualitative rules are MUST-DO disciplines.

---

## 1. Strategy Hypothesis Gate (Ch. 8)

Before any code is written, a strategy candidate MUST pass:
- Why should this behaviour exist? (structural/behavioural/liquidity reason, not "looked good")
- Can I test it with the data I have?
- Is there enough sample size? (hundreds minimum, not 12)
- Can it survive costs? (spread + slippage won't eat the edge)
- Would it add something different to the book?

Hypothesis MUST be written as plain-English claim before code.

Funnel: idea → hypothesis → simple rules → prototype → baseline backtest → robustness → portfolio fit → demo → live

Throughput: 5-15 raw ideas/day → 2-3 worth building. Most ideas should die.

## 2. Strategy Anatomy (Ch. 9)

ALL FOUR components must be defined before testing:
1. Entry rule — unambiguous, stranger could arrive at same trades
2. Exit rule — stop loss, take-profit, time-based, all matching entry logic
3. Position sizing rule — fixed-fractional, ATR-adjusted, explicit
4. Filter/regime rule — optional but if used, must justify why it works forward

Exit MUST match entry logic. Reward-to-risk is first-class (35% win at 3:1 beats 60% at 0.8:1).

## 3. Data Quality (Ch. 7)

- Broker data is suspect by default
- Gaps are invisible (MT5 connects with straight line)
- Verify at: SNB Jan 2015, PBOC Aug 2015, US election Nov 2016, COVID Mar 2020, gilt crisis Sep 2022
- Minimum history: ~10 years covering multiple regimes
- Modelling: "Every tick based on real ticks" when available
- Bar-data modes only for strategies trading on candle opens

## 4. Strategy Tester Config (Ch. 6)

| Setting | Required |
|---|---|
| Symbol | Exact broker symbol incl. suffix |
| Modelling | Every tick based on real ticks |
| Date range | 2015→2024 illustrative (multiple regimes) |
| Spread | Fixed, not "current" — then re-run at 1.5× and 2× |
| Commission | Exact per-lot/per-trade, entry AND exit |
| Deposit | Sized like live account |
| Slippage | FX majors 0.3-0.5 pips; indices/metals 1-2 points |

Optimisation = research tool, NOT validation tool. Optimise only on IS portion.

## 5. Backtest Methodology (Ch. 13)

Three-segment data split (MANDATORY):
- In-sample (training): ~25%
- Out-of-sample (validation): ~60%
- Final holdout: ~15% — opened EXACTLY ONCE, no re-tweaks

Minimum trade count: HUNDREDS. 15 trades over 10 years proves nothing.

Walk-forward: 3:1 train-to-test ratio. Stitched OOS equity curve is the result that matters.

Historical stress events MUST be replayed: SNB, PBOC, US election, COVID, gilt crisis.

Look-ahead trap: at every bar, ask what you'd actually know at that point.

## 6. Realism Rules — Costs (Ch. 17)

Three cost scenarios (MANDATORY):
- Optimistic — broker's good-day numbers
- Realistic — actual observed execution
- Pessimistic — 2× realistic

Spread: EURUSD 0.8 pips baseline. NZDCAD 2.5+ pips. Run baseline → 1.5× → 2×.
If strategy dies at 1.5× spread = too fragile.

Commission: exact number from broker. Model on entry AND exit.

Slippage: FX majors 0.3-0.5 pips/trade. Indices/metals 1-2 points.

Swap: must be modelled for overnight holds.

VPS: 2GB RAM minimum, $15-50/month, broker-close location. ≥15min TF = latency irrelevant.

## 7. Overfitting Defense (Ch. 14)

Max free parameters:
- ≤2: might have real signal
- 5-6: treat with deep suspicion
- ≥10: almost certainly mirroring the past

Parameter shift test: shift key params by 10-15%. Performance collapse = dead.
Parameter surface: plateau = real edge. Spike = fitted.
"Spikes are memorisation. Plateaus are signal."

Forbidden:
- Optimising on all data and judging by same results
- Using optimiser as validation tool
- Re-touching the holdout
- Adding filters with hindsight
- Treating a curve as an edge
- A perfect backtest is a WARNING, not a trophy
- Sortino >3 with max DD <4% = immediate overfitting suspicion

Four-point defence:
1. Ask the design question before touching the platform
2. Hold data back (IS/OOS/holdout split, every time)
3. Count your parameters (≤5-6)
4. Run full robustness battery

## 8. Robustness Testing Battery (Ch. 15)

| Test | What it tests | Pass | Fail |
|---|---|---|---|
| Walk-forward | Stability across windows | Edge persists OOS | Only in-sample |
| Out-of-sample | Untouched data | Holds on holdout | Collapses on unseen |
| Monte Carlo | Trade order sensitivity | Tight outcome band | Wide, fragile tails |
| Parameter plateau | Robustness to settings | Broad stable region | One isolated spike |
| Cost stress | Real frictions | Edge net of costs | Edge erased by spread |
| Historical stress | Crisis behaviour | DD stays contained | Blows through limits |

Monte Carlo: few hundred to few thousand paths. Look at 5th-percentile worst-case DD. Use for sizing.
"If 5% of paths produce 40% DD while backtest showed 12%, size for the 40%."

Cost stress: double spread, add 1 pip slippage, triple commission. Must survive pessimistic.

"A strategy needs to pass ALL of it. Not because any single test is definitive."

## 9. Metrics (Ch. 16)

| Metric | Threshold |
|---|---|
| Sharpe | >1.0 decent, >2.0 very well, >3.0 backtest = SUSPICIOUS |
| Sortino | Penalises only downside. Preferred for skewed returns |
| Sortino/Sharpe ratio | √2≈1.414: >1.414 = positive skew (trend), <1.414 = negative skew (mean-rev) |
| Max DD | Most important number. 20% DD = 25% to recover. 50% DD = 100% to recover |
| Time under water | Must be tolerable without interfering |
| Calmar | >1.0 floor (annualised return ÷ max DD) |
| Profit factor | >1.0 = made money. <1.5 = worrying |
| Expectancy | (win×avgWin) - (loss×avgLoss). Positive = makes money per trade |
| Trade count | Hundreds minimum |
| Win rate | NOT primary metric. 35% at 3:1 beats 60% at 0.8:1 |

"Read metrics as a panel, not a headline. Any one can be flattered; together they're harder to fake."

## 10. Position Sizing (Ch. 18)

Risk per trade: pick a number, size to it, NEVER override based on conviction.
Author's target: max DD ≈1% per sub-strategy.

Risk of ruin (MANDATORY calculation):
P(ruin) = ((1-edge)/(1+edge)) ^ units
where units = account_size / risk_per_trade

- Edge 1%, risk 0.5% → 50 units → P(ruin) ≈37%
- Edge 1%, risk 0.2% → 125 units → P(ruin) ≈8%

"Reducing position size by half does roughly the same work as doubling your edge."

Portfolio heat ceiling: 3-5% of book equity. Hard override, not suggestion.
When total open risk reaches ceiling, new entries are BLOCKED.

Volatility-adjusted sizing: ATR-based. Vol rises → sizes shrink. Vol falls → sizes expand.
Drawdown-adjusted: book in DD → sizes shrink. Get smaller when things go wrong.

Retail ruin threshold: 30-50% drawdown. Pick your number honestly.

## 11. Correlation & Portfolio (Ch. 19)

Measure on daily P&L (not returns). Min window: 6 months (12 better).

| Correlation | Treatment |
|---|---|
| <0.3 | Independent. Genuinely diversifying. |
| 0.3-0.6 | Position-size haircut. Shared exposure meaningful. |
| >0.6 | Same strategy in two arrangements. Drop one. |

"Labels lie. Diversity lives in the P&L, not the labels."
Correlation rises in stress. Green matrix can turn red in a single week.

Dual-layer risk (MANDATORY):
1. Sub-strategy layer: each has own risk budget
2. Portfolio overlay: aggregate view, reduces exposure across board if breached

"Diversification is not about counting strategies. It's about measuring how differently they behave when things go wrong."

## 12. Regime Filters (Ch. 20)

"Regime filters are one of the easiest ways to add complexity that looks smart in a backtest and costs you money live."

Every filter = extra parameters = degrees of freedom = overfitting opportunity.

Three-step validation (MANDATORY):
1. Label backtest history with regime definition
2. Split expectancy by label (edge should concentrate in one regime)
3. Price the misclassification: add lag, flip some labels randomly. If edge disappears = filter was fitting to classification precision.

"Most regime filters fail step three."
Survivors tend to be SIMPLE — single volatility measure with wide threshold.
"Complexity in filters is almost always a sign of overfitting."

## 13. Promotion: Demo → Live (Ch. 21)

8-item checklist: VPS running, broker login funded, EA attached, symbols visible, algo trading enabled, risk limits set, journal clean, first trade monitored.

"Deployment is a checklist, not a moment."

Week-one monitoring: NOT watching to see if it makes money. Watching to see if it behaves like testing said it would.

Scaling ladder: 25% → 50% → 100%, few days at each level.

Demo results should track the PESSIMISTIC backtest. If they track optimistic, cost model too generous.

## 14. Capacity & Limits (Ch. 22)

Capacity = max capital before strategy degrades its own returns.
"Once you cross that line, you are literally trading against yourself."

Order splitting: split single entry into N smaller child orders with delay.
Liquid pairs: few seconds between slices. Thinner markets: wider.

Market impact example: $2M single block on 15-pip avg winner = ~3 pips slippage = 20% of edge lost.

"Build strategies on instruments with enough liquidity to scale."

## 15. Kill Switch (Ch. 24)

Three thresholds, ALL written before live capital:
1. Drawdown: 95th-percentile max DD from Monte Carlo. Exceed = kill.
2. Recovery time: DD exceeds 95th-pct AND recovery > 1.5× 90th-pct recovery. Kill.
3. Regime mismatch: return drivers drifted from backtest period. Structural change.

When any fires: strategy comes OFF (not paused). Off = back to research.

Live-vs-backtest divergence — four checks:
1. Execution issue? → fix, continue
2. Regime changed? → reduce size, re-test
3. Beyond backtested DD? → pause, investigate
4. Whole book correlating against you? → cut exposure
If none explains and outside bounds → RETIRE.

"Paused is a word people use when they want to leave the door open. Off means back to research."

## 16. AI Guardrails (Ch. 11)

AI never gets a shortcut through testing.
Three-layer trust rule:
1. Multiple agents review code independently
2. Manual review — "If I cannot explain what every function does, the strategy does not go live"
3. Live observation on secondary account before main book

AI first-pass code compiles 80-90% of time. Remaining 10-20% needs manual correction.
AI cannot see live book or real-time correlation. Portfolio construction is ALWAYS manual.

## Quick Reference: Pass/Fail Checklist

- [ ] Hypothesis written as plain-English claim (Ch. 8)
- [ ] All four components specified: entry, exit, sizing, filter (Ch. 9)
- [ ] Rules unambiguous — stranger could arrive at same trades (Ch. 12)
- [ ] Structural reason for edge exists (Ch. 8, 14)
- [ ] Data quality verified at stress events (Ch. 7, 13, 15)
- [ ] Modelling = every tick based on real ticks (Ch. 6)
- [ ] Symbol matches exact broker symbol (Ch. 6)
- [ ] Date range spans multiple regimes: 2015→2024 (Ch. 6)
- [ ] Deposit sized like live account (Ch. 6)
- [ ] Spread: baseline + 1.5× + 2× sweep (Ch. 6, 17)
- [ ] Commission: exact, entry AND exit (Ch. 6, 17)
- [ ] Slippage modelled (Ch. 17)
- [ ] Swap modelled for overnight (Ch. 6, 17)
- [ ] Three cost scenarios: optimistic, realistic, pessimistic=2× (Ch. 15)
- [ ] Data split: IS≈25%, OOS≈60%, holdout≈15% (Ch. 13)
- [ ] Final holdout opened ONCE (Ch. 15)
- [ ] Walk-forward at 3:1 ratio (Ch. 15)
- [ ] Monte Carlo: few hundred to few thousand paths (Ch. 15)
- [ ] 5th-percentile worst-case DD computed for sizing (Ch. 15)
- [ ] Parameter plateau: broad stable region (Ch. 15)
- [ ] Parameter sensitivity: survives ±10-15% shifts (Ch. 14, 15)
- [ ] Parameter count ≤5-6 (Ch. 14)
- [ ] Historical stress replayed: SNB, PBOC, US election, COVID, gilt (Ch. 13, 15)
- [ ] Trade count: hundreds minimum (Ch. 6, 8)
- [ ] Profit factor >1.5 (Ch. 6)
- [ ] Sharpe <3.0 in backtest (Ch. 16)
- [ ] Calmar >1.0 (Ch. 16)
- [ ] Max DD below pull-the-plug level (Ch. 16)
- [ ] Time under water tolerable (Ch. 16)
- [ ] Sortino/Sharpe skew known (Ch. 16)
- [ ] Risk of ruin computed (Ch. 18)
- [ ] Risk per trade fixed (Ch. 18)
- [ ] Portfolio heat ceiling 3-5% enforced (Ch. 18)
- [ ] Correlation vs book <0.6 (or haircut if 0.3-0.6) (Ch. 19)
- [ ] Regime filter passed 3-step misclassification test (Ch. 20)
- [ ] Kill switch thresholds written: 95th-pct DD, 1.5× 90th-pct recovery, regime flag (Ch. 24)
- [ ] Demo tracks pessimistic backtest (Ch. 17)
