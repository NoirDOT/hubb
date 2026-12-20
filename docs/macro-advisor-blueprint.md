# Macro Advisor Blueprint — verdict vs current HUBB

**Verdict:** the blueprint's core is correct — don't train one model on raw macro
series (too small, revised, non-stationary). Build engine + advisor + feedback loop.
But for HUBB today the order should be: **implications map and consensus ledger first,
reaction tables second, advisor prompting third, fine-tuning last (maybe never).**
A prompted frontier model reads the map + engine output well enough that fine-tuning
is an optimisation, not a prerequisite.

## What HUBB already has (no need to rebuild)

| Piece | Status |
|---|---|
| Point-in-time macro snapshot, stored daily | ✅ QmMacroSnapshot + history table |
| Consensus (forecast/previous) per release | ◐ ForexFactory feed in snapshot calendar; intraday actuals merged live. **No historical consensus archive** |
| First-release vintage actuals | ✅ ALFRED vintage CPI path exists |
| Regime model | ✅ Engine regime + Markov transition probability |
| Reaction measurement | ◐ Release Reactions panel (day move vs forecast surprise, live FF actuals) |
| Pricing/implied path | ◐ USD only (SOFR futures proxy); other CBs context-only |
| Positioning | ✅ COT auto-fetch (FuturesBench mirror), crowded/percentile flags |
| Deterministic thesis + gates | ✅ Guided thesis builder (scorecard, invalidation, sizing) |
| Advice feedback loop | ✅ Guided outcome scoring + AI track record + shadow equity |
| LLM briefings with numbers from code | ◐ 5-pass Gemini pipeline exists; per-number source tagging partial |
| 2–7B local model | ✘ No Ollama/local provider in llm-router (Gemini only) |

## Corrections to the generic blueprint

1. **Consensus is the long pole, and history can't be backfilled for free.**
   ForexFactory only carries the current week. Start the ledger now:
   every daily snapshot already stores that week's forecast/previous — persist
   calendar events into a dedicated `macro_events` table (first-seen wins) so
   history accumulates from today. Historical consensus at scale (TradingEconomics/
   FMP paid tiers, scraping calendars) is brittle/ToS-grey — treat it as a later
   enhancement, not a foundation.
2. **1m reaction history cannot come from Yahoo** (1m ≈ 7 days retained).
   Use Dukascopy free historical data (or MT5 export) for the instruments actually
   traded: EURUSD, GBPUSD, USDJPY, USDCHF, USDCAD, AUDUSD, XAUUSD, US30/NAS100 proxies.
3. **Regime layer already exists** — reuse engine regime + Markov transitions as
   features; add duration/hazard only if the reaction tables show regime-conditional
   sign flips worth modelling.
4. **The implications map is Phase 0, not training prep.** ~50 entries (indicator,
   why markets care, surprise definition, transmission by regime, traps) improve the
   *current* Gemini briefings and Guided explainers immediately via prompt injection,
   and later double as fine-tune data. Highest value per hour of anything here.
5. **Fine-tune last, if at all.** Test prompted (map + engine output) first; only
   fine-tune when flip tests fail under prompting. If tuning: Qwen2.5-7B class on
   rented/Colab GPU (QLoRA needs NVIDIA), export GGUF, serve via LM Studio/Ollama;
   code pre-fetches, model only writes. A 3B buys speed, not capability.
6. **Analogues before embeddings:** nearest-neighbour episode retrieval over stored
   daily snapshots (regime, composite scores, COT crowded flags, curve, vol) is
   buildable now from QmMacroSnapshotHistory payloads — no new data needed.
7. **Escalation rule:** engine computes net stance; model explains it. Conflicting
   signals (hot CPI + weak jobs) or novel regimes escalate to the frontier model —
   which in HUBB is already the default briefing path.

## Build order (revised)

0. **Implications map** (`docs/implications-map.md` or data file): ~50 indicators +
   central-bank events. Inject into AI briefing + Guided prompts.
1. **Consensus/event ledger:** persist snapshot calendar events daily
   (event key, first-seen forecast/previous, actual when printed, source).
   This is the dataset everything else waits on — start it now.
2. **Reaction tables:** Dukascopy 1m for traded instruments × top events
   (US CPI/PCE/NFP/FOMC, UK CPI/BoE, ECB, BoJ) × surprise bucket × regime.
   Credibility shrinkage toward pooled (e.g. all-inflation) cells.
3. **Advisor upgrade (no fine-tune):** briefing prompt gains map entries +
   reaction-table lookups + priced-in readout; output template = blueprint §3.
   Guided page gains story-test verdicts (reinforces/weakens/breaks thesis).
4. **Analogues panel:** nearest historical episodes from snapshot history,
   forward-path distribution, shown on Regime page.
5. **Feedback:** extend existing track-record calibration to advisor reports
   (confidence buckets vs hit rate, monthly).
6. **Local model (optional, last):** Ollama provider in llm-router; LoRA only
   after flip tests fail under prompting and ≥1–2k verified pairs exist.

## Validation gates (non-negotiable)

- Point-in-time only (vintage actuals, first-seen consensus); anonymise dates in
  any training pairs; test on post-cutoff events only.
- Beat do-nothing, surprise-direction, and random baselines; model news spreads.
  Check prop-firm news rules before any execution use.
- Flip tests: invert surprise sign / switch regime → implications must flip.
- Numbers from engine output only; every figure traceable to its input field.
- Macro remains context + risk filter. The guided thesis stays the decision
  surface; the advisor explains and quantifies, it does not originate trades.
