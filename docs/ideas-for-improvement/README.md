# Ideas for improvement

This folder holds the ideas we took from the X posts the user sent, plus the
work that came out of them. Each file says what the idea is, if we can build it
with free data, and what to do next.

Two rules hold for every item here:

1. Free data only. No paid feed.
2. Rules and context decide. The LLM only explains. No model training yet.

## Files

| File | Source | Value for us | Status |
| --- | --- | --- | --- |
| [00-shipped-event-result-card.md](00-shipped-event-result-card.md) | Our own work, from the post-event question | High | Built on this branch |
| [01-point-in-time-data.md](01-point-in-time-data.md) | @macro_synergy | High | Half done. Forecast side is open. |
| [02-model-checklist.md](02-model-checklist.md) | @CognitoMacro, @MacroTrench | Medium | 7 of 8 built on main (policy path partial: USD + GBP done, ECB/BoJ blocked on a free OIS source) |
| [03-liquidity-framework.md](03-liquidity-framework.md) | @altugozaslan | Medium | Backdrop only; branch edge test found no edge (test not on main) |
| [04-currency-strength.md](04-currency-strength.md) | @financialjuice | Low | Built |
| [05-option-implied-paths.md](05-option-implied-paths.md) | @donnelly_brent | Low for now | Research done. No free API for EUR/GBP/JPY. |
| [06-rejected.md](06-rejected.md) | @Xeunbadejo and others | None | Do not build |

## Order of work

1. Point-in-time forecast fix. It protects every backtest we run. **Built.**
2. Cross-event surprise index. It uses data we already store. **Built.**
3. Currency strength table from our own bars. It is cheap and it replaces a
   paid screen. **Built.**
4. Fix the Change unit gap. **Built.**
5. Meeting pricing for EUR, GBP and JPY. It needs a new free source first.
6. Test the liquidity force. One check before adding more layers.
7. Real yield differential per pair. We have the pieces.
8. Commentary tracker. Needs a text pipeline.
9. Nowcast of growth. Needs a free nowcasting series.

## What we must not do

- Do not add a paid data feed to get a nicer number.
- Do not train a model on 8 events. The sample is too small.
- Do not trade a level from a post. A post gives context, not an entry.
