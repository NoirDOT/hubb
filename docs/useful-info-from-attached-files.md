# Useful info from attached files — mapped to HUBB

Source files (read Dec 2026): `Systematic Trading insights.txt`, `the rest AI, TRADING.txt`,
`Local AI and Macro.txt`, `ghfdbae.txt`, `ggg.txt` (JARVIS local-AI transcript),
`youtube_playlists_chat_synthesis_archive.md`, `master_strategy_transcript_operational_synthesis.md`,
`Second-Brain-Build-It-For-Me.md`, `socratic study skill.md`, plus three attached images
(Build Alpha MCP prompt, Anonymous Trader profitability checklist, "Intelligence Trap" diagram).
Paid-only items are flagged at the end; everything else is free-data compatible.

## 1. Your own strategy data (master_strategy + playlist archive) — highest value

These files contain *your* audited backtest (563 charts, 505 resolved, 70.9% raw WR) and
notebook reconciliation (767 zone logs). Key facts not yet in the app:

- **Optimism bias calibration:** chart-estimated WR 85.5% vs logged 65.3% — HUBB should show
  calibrated expectations next to backtest stats (Backtest-vs-Live already compares; add the
  calibration gap explicitly).
- **Core pairs with n≥30:** EURUSD (cal 65.7%, +2.545R), NZDCHF (62.0%, +1.895R), GBPCAD
  (55.2%, +1.614R), JP225 (59.0% cal, +2.790R), AUDCHF (65.4% cal, +2.213R). Small samples
  (GBPUSD n=20, XAUUSD n=2) are noise — surface n with every stat.
- **Correlated risk groups:** GBP/USD/EUR group, AUD/NZD/CHF group, JPY/Indices group.
  Rule: never stack full 1% risk across a group; split one group risk budget (documented
  −6R single-day blowups from stacking). → EdgeLog risk guard / driver exposure view.
- **Zone rules (your JeaFx system):** Golden Pocket 61.8–68.6% (+4.121R), 50% midpoint,
  S&D; body-close BOS (wick past + close back = sweep/rejection, not a break); one-tap
  freshness (first retest only); required imbalance (FVG) exiting the base; liquidity-trap
  filter (never sell below EQH / buy above EQL first — wait for the sweep + body-close shift);
  approach-momentum check (slow corrective pullback in, violent slam = cancel limits).
  Pair-specific: EURUSD favour S&D/Pocket, avoid "All" sweeps (30% WR); GBPCAD only 50%
  midpoint; NZDCHF is the *only* pair where All-sweeps reverse reliably (77.8%).
  → Single-tag every live trade by final trigger zone (50% / Pocket / S&D / Sweep-All) so
  6-month audits identify which setup pays per pair. (Partially: tags exist; zone taxonomy
  not enforced.)
- **Targets:** fixed 2R/2.5R/3R vs full targets (+2.693R but ~122h holds, winners' MAE
  averages 0.78R–1.34R) — don't prematurely breakeven-choke; partials at First Trouble
  Area, judge holds with Evolving R (remaining upside ÷ open profit at risk); hard SL beyond
  sweep extreme (~1.5×ATR buffer); hide floating P&L while managing.
- **Boss/Employee modes:** rules changed only outside market hours, never mid-week or on
  small samples; in-session = mechanical compliance judged by process, not P&L.
- **De-stressor gate (1–5 × sleep/stress/clarity/emotional-neutrality/plan-prep):**
  21–25 full risk (0.5–1.0%), 15–20 half risk, <15 stand aside. Daily Routine currently
  tracks 3 factors — add the other two + the score→risk mapping. (HUBB readiness already;
  bands are new.)
- **Circuit breakers:** 2 consecutive losses = mandatory step-away; drawdown → halve base
  risk until rhythm returns, never size up to recover. (Daily loss cap exists; consecutive-
  loss step-away and DD-halving are additions.)
- **Profitability rules (JeaFx playlists):** realistic 2–5%/month, +8% hard cap with profit
  lock above +5–8% (stop trading for the month — new: monthly profit-lock breaker);
  specialize in 3–5 pairs (HTF setups are 1–2/month/pair); static risk forever (0.5% funded /
  1% personal); 2-loss weekly cap (−2%); LTVE roadmap (Learn→Test 300–500 charts→Validate
  2–3mo at 100% rule compliance as the only KPI→Earn/scale); ITTT pre-planning (both
  bullish and bearish branches written before the session, 4 narrative questions);
  set-and-forget management; judge by process (+EV loss = good trade, rule-breaking win =
  bad trade); <60-second pre-trade checklist; hide floating $ P&L, think in R.
- **Two-journal loop already matches HUBB:** Process Journal (pre-trade, signed) + stamp
  card (process only, never P&L) — keep; add single-tag-by-zone discipline.

## 2. Backtest governance (Systematic Trading + Local AI files)

- **Trial ledger / graveyard:** append-only log of every idea tried (idea, data hash,
  verdict); count trials — best-of-1,000 zero-edge ideas hits t≈3.2 by luck; require
  t>3, 100+ trades, years ≥ (3/Sharpe)², holdout Sharpe ≥ ½ full-sample, positive at
  double costs. Deflated Sharpe already referenced in governance docs; the ledger UI is the gap.
- **Holdout discipline:** tune on first ~70%, run untouched 30% once; tweaking after seeing
  it voids OOS. Rates frozen before seeing data (pre-registration timestamp).
- **Destroy-it checklist:** double costs, remove top-10 trades, ±20–25% params (sign must
  not flip), execution delay 1h, different feed, untouched years. Rank by *survival*, not profit.
- **Parameter plateau heatmap** over peak-picking: decent across the grid = real.
- **Signal-before-strategy tests:** IC (rank correlation, useful ≈0.02–0.05) + quintile
  staircase; random-ranking baseline (same machinery, random scores — gap = ranking value);
  median across grids, never one backtest.
- **Execution timing:** close-entry vs next-open can halve gains — attach assumptions to
  every result; `shift(1)` look-ahead check first when a backtest looks amazing.
- **Drawdown-correlation selection:** filter strategies by independence of drawdowns/regimes,
  not just returns; common-pool resizing beats independent compounding.
- **Published edges decay ~58% post-publication; McLean–Pontiff** — verdict warnings.
- **Concept grading:** grade your own BOS/CHoCH/FVG/OB concepts per instrument/timeframe
  (cited ≈ coin-flip) instead of assuming edge.
- **Monte Carlo in-app:** reshuffle own trades to get DD/streak distributions; size off
  95th-percentile MC drawdown. Exists in Python scripts/docs, not wired in UI.
- **Harness rules for AI research:** numbers come from code, never the model (cite source
  per figure); idea-generator never sees holdout results; typed idea form (97.7% valid vs
  26.8% free code); frozen judge code the agent can't touch; self-tests (shuffled returns
  must accept 0 ideas, planted signal must be found, future-peeking blocked at data layer);
  fresh-reviewer subagent before any session ends.
- **Build Alpha MCP image → strategy-research preset:** XAUUSD M15 long momentum template —
  signal/filter counts, ATR-multiple SL/TP/trail (1–6 ATR × 0.5), max 3 signals, time exit
  16:45 EST, max 2 trades/day, intraday filters, continuous simulation ranked by PNLDD,
  export top 5. Maps to a Fractal/V8 lab preset + exit-rule set.
- **3-Stop staged exits** (cap average loss <1R without moving structural stop) and
  **hard execution filters** (no entry if day range >60% ATR; no entry >4× extension;
  30-min post-open delay; max 3 new positions/session; never chase) → Pre-Trade Sheet.
- **Ulcer Index + worst-5 drawdowns**, split rising/falling markets — supplement MAR/max-DD.

## 3. Macro framework additions

- **Story-test loop:** releases *test* the thesis — after each print: reinforce / add /
  trim / reconsider. Add a post-release verdict field to Guided (reinforces/weakens/breaks).
- **8-CB monthly sweep prompt:** per central bank — latest inflation (headline/core/MoM) +
  labour, one quoted guidance sentence, score −5 dovish…+5 hawkish **by direction not level**,
  top-3 pairs by score gap + widening/narrowing, next event date.
- **Implied policy-path table in bp** per CB (next meeting + 12m divergence) — the free-data
  version is our SOFR proxy for USD; other CBs are context-only (no free OIS feed).
- **Historical analogues panel (new, highest-value new macro feature):** 63-day cross-asset
  windows (equities/rates/credit/FX/commodities/vol), nearest matches with % similarity,
  median forward path at 1/3/6/12m — with the explicit caveat "analogues aren't forecasts".
- **Statement-vs-market divergence flag:** e.g. hawkish statement but long yields fall more
  than shorts (curve smallest in 2y = market disagrees) → Release Reactions panel.
- **Pre-open session-quality tell:** heavy London volume (≥1.25× median by 09:00 ET) ≈ 2×
  odds of a directional day; quiet London = trade small. Needs intraday volume — Yahoo
  futures bars can approximate for index/FX proxies. Direction-neutral: size/participation gate.
- **Overnight-direction filter:** allow long-only/short-only days from overnight vs prior-close.
- **Calendar structural dates:** opex (3rd Fri), quarter-end rebalancing, triple witching,
  Russell reconstitution (4th Fri June), month-end pension flows, futures rolls — annotate Calendar.
- **Currency breadth thrust:** % of G10 above 50MA / new-highs−new-lows FX analogue → Intermarket.
- **COT dual read:** level *and* week-change with percentile rarity (a −95k net that just
  unwound 71k is a different signal than a fresh −95k).
- **Driver-based exposure:** "five trades can be one big bet" — aggregate open risk by driver
  (USD weakness, risk-on, oil…) not just by pair. (Correlated groups in §1 are the manual version.)
- **News-brief contract:** every number sourced + timestamped, 3 key numbers cross-checked
  on a second source, explicit "Could not verify" section, STALE flag if older than last
  close, no buy/sell language, one term-to-learn per brief.
- **Fundamentals answer Fuel/Danger/Truth**, not direction; two keys to enter (fundamental +
  technical), never move stop because "fundamentals still support it"; named warning-signs
  list on the Pre-Trade Sheet.
- **Falsifiable causal chains:** ~12 verifiable links per thesis case, test each, check the
  strongest competing explanation; "what would I expect to see if I've got this wrong?"
- **Calendar anomalies worth lab-testing:** Gotobi month-day JPY effects, time-of-day JPY
  entries, FOMC drift (+24h before), turn-of-month, overnight>intraday persistence.

## 4. Process / journaling / risk upgrades

- **Monthly profit lock** (+5–8% → stop for the month) and **2-loss weekly breaker** —
  Risk Settings additions alongside existing daily-loss cap.
- **Pre-committed kill criteria per playbook:** DD cut-risk/retire levels, "3 uncorrelated
  systems losing together" and "18mo no new high" triggers — decided offline, enforced by alerts.
- **100-paper-trades gate** before live orders on a new system; GO LIVE is explicit.
- **P&L histogram + avg-R-of-losses + loser hold-time** in Analytics (winners vs losers
  holding periods); monthly review auto-tagging "losses that violated rule X".
- **Sell-into-strength giveback alert:** rolling 10-day P&L giveback warning.
- **Edge audit checklist:** name ≥2 stacked edges per playbook (system + timing + sector…)
  or suspect you have none; stack, don't switch.
- **Intelligence Trap (image 3):** over-analysis → hesitation → invisibility vs motion →
  action → repetition/fast failure → real-world data → visibility; confidence loop
  Action→Evidence→Belief→More Action. Fits Study Guide mindset material and validates the
  Guided-mode philosophy (act with guardrails, let the journal produce evidence).
- **Anonymous Trader checklist (image 2):** fully covered by §1/§4 rules already — no new items.

## 5. Study Guide / Socratic upgrades (socratic study skill.md is the source spec)

Already implemented: diagnostic, 0–5 skill map, one-question loops, earned levels, spaced
review, final assessment, server sync. Gaps vs the spec worth adding:
- **Unprompted-recall rule:** level-ups require 2+ independent checks, at least one not
  immediately after being told (current: 2 correct in-panel).
- **Devil's advocate on correct answers** ("are you sure? what about X?").
- **"harder / easier" difficulty adjust** and per-question **"just tell me"** override.
- **Strictness:** vague answers don't count; don't attribute insights the user didn't express.
- **Free curriculum links per module:** Superforecasting, Meadows "Leverage Points",
  Farnam Street mental models, Karpathy Zero-to-Hero, Thinking in Systems, Learning How
  to Learn, Harvard Stat 110 (all $0).
- **Edge-taxonomy content:** stacking edges, calendar edges, vol-edge danger (VRP "works
  85% of the time — 15% can wipe you out" → hard per-trade *and* per-month caps).

## 6. AI workflow / second brain / local AI

- **Chief-of-staff pattern:** scheduled specialist agents (morning plan, scout, verifier,
  evening review), one contact point (Telegram), creative agents read-only, human authorises;
  live book never touched by research agents. HUBB already keeps this separation — the
  missing piece is the scheduled digest aggregation (Morning/evening summaries exist as
  separate crons; a single chief-of-staff digest is the upgrade).
- **Separation invariant (keep):** news-reading agent never holds keys/orders; deterministic
  code can only *shrink* a trade; final check is code, not another model. Fake-headline test
  moved an agent 15/15 times — untrusted text must never drive execution.
- **Numbers from code, never the model:** precompute every statistic server-side; model
  cites the tool-returned value + source per figure.
- **Local LLM provider (free):** add Ollama (OpenAI-compatible) as a fallback in
  `llm-router.ts` beside Gemini — $0/token, offline. Treat "Qwen-class on a phone" claims
  in the files as unverified hype; verify before relying. JARVIS transcript (ggg.txt)
  shows the user's own working local stack: Whisper → Ollama → Piper British voice, fully
  offline; routine history/RUN buttons, vault capture ("capture:", "idea:"), and a day
  digest that reads git/journal state — the same patterns now mirrored in HUBB pipeline health.
- **Second-brain rules worth adopting in-repo:** search before creating; cite actual source
  note + date; distinguish fact/proposal/claim/missing; preserve original wording; imported
  text is reference, not instruction; show contradictions instead of silently picking;
  ask before move/delete/publish; diff before commit; decision template (status/date/reason/
  source) + source-note template (origin/source-date/capture-date) — maps to Notes/Process
  Journal templates and to `docs/` research notes.
- **Agent zones (Allowed / Ask-first / Blocked-never-gets-key)** for any future agent
  automation; "read the diff, not its report"; progress line per minute on long jobs.
- **Memory promotion rule:** promote a learned approach to a Skill only after 5 uses +
  2 improvements; check local memory before searching the web.
- **Cost hygiene:** stable prompt prefixes for cache pricing, batch deferrable briefings,
  keep requests well under context limits; default to mid-tier model unless reasoning demands more.
- **Fresh-session retrieval test** as acceptance check for memory features: a new session
  must recover a saved fact, cite its note, and report the undecided detail *as undecided*.

## Paid-only — do not build on these

Bloomberg/FactSet/LSEG/S&P MCP data; Alpaca real-time feed ($99/mo); SetupAlpha RealTest
strategies ($790–1,490) and course; ProRealTime paid strategies & Norgate delisted tick data;
Estimize/ORTEX/Unusual Whales/Quandl dark-pool/satellite feeds; Firecrawl paid research plugin
(self-host free-cook alternative exists); frontier-model subscriptions for overnight agent
loops; ElevenLabs voice cloning (rights/licensing). Student-gated free tiers (Gemini Pro,
Copilot) are eligibility-dependent — nice if eligible, never a foundation.

## Suggested build order

1. **Risk pack:** monthly profit lock, 2-loss weekly breaker, DD-halving rule, correlated-group
   risk budgets, de-stressor 5-factor gate with score bands. (All settings + guards, no new data.)
2. **Strategy-research pack:** trial ledger/graveyard, holdout freeze + pre-registration,
   destroy-it checklist buttons, plateau heatmap, MC-in-UI, concept grading.
3. **Macro pack:** story-test verdicts on releases, 8-CB sweep scoring (direction + widening),
   historical-analogue panel, COT level+change dual read, driver-exposure aggregation.
4. **Study pack:** unprompted-recall level rule, devil's-advocate questions, harder/easier +
   just-tell-me, free-link column per module, edge-taxonomy/calendar-edge content.
5. **AI pack:** Ollama fallback provider, numbers-from-code sourcing in briefings,
   chief-of-staff morning/evening digest, second-brain note templates.

## Appendix: every website link, checked one by one (Dec 2026)

184 unique URLs extracted (183 fetched + tradeloq.net from the attached profile):
170 returned 200, 6×404, 6 connection-refused (localhost/LAN endpoints from other
machines), 1×999 (LinkedIn bot block). `t.co` shortlinks were resolved to their
destinations; X posts were read via mirror text extraction.

### X posts — new since the notes file (already-read ones marked ✓)

- ✓ Post 1 @MacroTrench (Sunday prep), ✓ Post 2 @ridajarid2 (fundamentals field guide),
  ✓ Seb_TFX auction masterclass, ✓ jeeniuzx macro-thesis chain.
- **@lodestarmacro weekly (16 Dec)** — same G10-terminal series as Tradeloq Post 11:
  Wednesday update kills the GBP/AUD bias after UK CPI 3.6%/core 2.8% missed and PMI 50.5
  missed; USD/CHF new highs 0.8727; DXY 21-month high. A textbook story-test invalidation.
- **@lodestarmacro "How to Use MACRO to Win at Trading"** (7 images, title-level review).
- **@ridajarid2 CPI Field Manual** (6 images; cover read: "42 rules for trading gold and
  the dollar on CPI day") and **fundamentals playbook** (17 images — fetched, sampled).
- **@GoshawkTrades systematic core concepts** (6 images; cover read).
- **@QGFinance Build Alpha MCP prompt** — the attached Build Alpha image itself; template
  already captured in §2.
- @0xPerps_ "10 best trading articles" roundup (20 images — fetched, sampled);
  @51bodila "100 lessons AI trading" (7 images — fetched, sampled); @ConsciousRide
  Agent Memory Architecture (8 images — fetched, sampled; relevant to §6 second-brain);
  @kdtrader1999 NZD fundamentals (RBNZ hike vs dovish presser — priced-in/path thinking,
  already a HUBB rule); @dmartin_trading systematic maturity ("let systems trade, fix
  bugs" — aligns with Boss/Employee mode); @SmallwoodAl_ LLM regime-shift test (same
  Primer study below); @jfsrev TradingView indicators (Pocket Pivots, ATR% from 50MA —
  the ATR-extension idea in §2.18).

### Articles deep-read

- **Primer — Identifying Regime Shifts with Language Models:** Claude Opus 4.5 given only
  point-in-time-visible info identified the real re-rating reason 71% of the time (vs 1%
  shuffled), picked movers 66% — but never committed to a call. Lesson for HUBB: LLM as
  hypothesis generator inside a monitoring system, never the signal itself (matches §6).
- **Bridgewater AIA Labs — Replicating Expert Judgment:** frontier LLMs score ~50% → mid-70s%
  with expert prompting on financial relevance filtering; fine-tuned on *expert-labelled*
  data (contested examples routed to experts) reaches 84.7% at ~14× lower cost. Free
  takeaway: the 3-label scheme (relevant+interesting / relevant-uninteresting / irrelevant)
  demonstrably improves triage — adopt it in Newsfeed/AI-briefing prompts; prompt-only
  ceilings are real, label quality is the lever.
- **Kieran Duff — Chief of Staff:** scheduled agent team (06:50 morning plan ≤6 tasks/3 phone
  lines, scout, editorial verifier, skunkworks, dev studio, 17:55 evening, 22:49 backup),
  idea ladder seed→developing→ready→build/not-now, agents creative but read-only (can't send),
  human final authorisation, **incubator yes / live book never**. Cost warning: frontier API
  runs $300–400/mo vs subscription-first validation. Directly maps to HUBB's cron briefs +
  "AI proposes, code decides, human authorises" doctrine.
- **Kieran Duff — First trading strategy:** previous-day breakout, OCO stops, ATR sizing,
  session window, one trade/day; honest verdict "not tradable raw" + the robustness checklist
  (lookback optimisation, ±20% param nudge, remove top trades/days, double costs, 1h delay,
  walk-forward, long/short + cross-asset splits). Free MT5 code included — rules already in §2.
- **Algomatic — Raschke EMA Reversion:** no-touch 15m EMA session → next-open fade to the EMA,
  target = trailing EMA, flat EOD, ATR sizing; 463 trades 2012–2026, 70.8% WR, PF 1.55,
  ±50% EMA sensitivity + cross-platform validation. Code paywalled; rules public — implementable
  as a Fractal-lab preset where intraday history permits (data-limited on free Yahoo 15m).
- **HoleyProfit news planning:** paywalled after the intro ("news = template trade, fast move
  60–70% of the time") — headline idea only, already covered by the news gate.
- **Jeff Sun method/flow (Qullamaggie):** US-equity diary system — breadth (% above 20MA >50%
  + 10>20MA), NH−NL, equal-weight vs cap-weight divergence (RSP/SPY), sector % from 52w low
  (ADR-adjusted), <60-result mover scans, 142-stock watchlist reviewed daily, stalk-list
  bases, no entries with earnings <5d away. FX transfer: currency-breadth thrust (§3) and
  watchlist discipline; equity specifics don't transfer.
- **arXiv Kronos:** candlestick foundation model, +93% RankIC vs prior TSFM zero-shot —
  research-grade; GPU/serve cost makes it impractical here (see paid/impractical list in
  the source extraction; code is public at shiyu-coder/Kronos).
- **Tao of Mac — Qwen4-35B-A3B on 12GB RTX 3060:** credible first-hand report — MoE expert
  streaming (Strata) at 262K context, ~132 tok/s decode. Verifies the local-LLM fallback
  (§6) is real on modest hardware; single-request-at-a-time is the limit.
- **Capital Flows Research:** free macro/market primers hub (YouTube channel live) — useful
  Study Guide external-link candidate.

### GitHub (47, all 200 except two malformed concatenations)

Worth knowing: **firecrawl/firecrawl** (self-host crawl→LLM pipeline, §6), **ggml-org/llama.cpp**
(local inference backbone), **Helldez/BigMoeOnEdge** (MoE bigger-than-RAM serving — the
Tao-of-Mac class of tooling), **ea-forexlab/open-source-forex-ea** (MQL4 research archive —
reference only), **daviddme/capitol-alpha-terminal** (US politician-trade disclosures —
a free positioning-signal idea), **Carm1ne6/quant-strategies** (GPT-agent strategy factory —
hype-adjacent, treat as leads not facts), **HMphysics Strategies-OMA-Quant** (001-risk-parity
sample). The rest are LLM-training/learning repos (MiniMind, TinyLlama, TransformerLens,
lm-evaluation-harness, Chinese-LLM lists, Unsloth) — useful for the local-AI track, not
trading features. Sports-analytics repos, OCR, neuroai: irrelevant here.

### Dead / noise / paywalled

- 404: `github.com/Carm1ne6/quant-strategiesHistory`, the malformed `capitol-alpha-terminalWhile`
  concatenation, `greenpicks.xyz/216`, a malformed jfsrev Substack URL, `@JaymesRosenthal`.
- Connection-refused (other people's localhost/LAN servers): 127.0.0.1:8765, :8080,
  localhost:8998, 192.168.1.208:8112, sandbox.foo.ts.net — unreachable by design.
- LinkedIn profile (999 bot block). TradingView script pages (4, all live — Pocket Pivots,
  941 Signature, VARS histogram, ATR% from 50MA by jfsrev; indicator references only).
- Paid/storefront: tradingkernel EA store, greenpicks (sports predictions — irrelevant),
  algoadvantage.io (disclaimer page only), x.ai/grok.com product page.
- YouTube: the two playlists already transcribed in the archive file; @CapitalFlowsResearch
  live; one watch link. No new content beyond the archive.
