# Macro Advisor: Build Plan (free data, no scalping)

2026-12-20 draft. Builds on HUBB (hubb @ d9ef1f1) and the v1.1 wiring audit. Nothing here is built yet.

## Principles
1. **Context and gate, not scalping.** Smallest horizon is +30m. Entries wait out a no-trade window after each release (set it to your prop rule; default 15 min).
2. **Free data only.** Where free data is thin, every output says so: sample size shown, `consensus` vs `proxy` labels never mixed.
3. **Log what can't be rebuilt:** forecasts, headlines, rate-path odds. Everything else is backfilled.
4. **The engine makes every number.** The LLM tags, summarises and explains. A number guard rejects any note with a number not in its input.
5. **Headlines and geopolitics change alerts and the gate, never place trades.**

## Free data stack
| Need | Source | Note |
|---|---|---|
| US actuals, first release + revisions | FRED/ALFRED (free key) | `fred-vintage.ts` exists |
| Consensus | ForexFactory weekly JSON (in `calendar.ts`) | Forward only; unofficial; store raw |
| Expectation for history | Naive forecast from first-release series (rolling mean / AR) | Labelled `proxy` |
| Prices | Yahoo via yfinance: EURUSD=X, GBPUSD=X, AUDCHF=X, ^N225, plus ^VIX, DX-Y.NYB, GC=F, CL=F, ES=F, ^TNX | ~15 min delayed; hourly history limited to about 2 years (verify limits) |
| Deep FX history | One-time MT5 export; Dukascopy as fallback | For pre-2025 reactions |
| Rates | SOFR-implied path (exists), FRED DGS2 / DFII10 daily, ^TNX intraday proxy | No free intraday 2Y |
| Positioning | CFTC COT (exists) | Weekly |
| Headlines | Existing 12 RSS + Fed / ECB / BoE press RSS | Poll every 30 min, store `first_seen_at` |
| Geopolitics | GDELT (free, ~15 min updates: theme volume and tone) + keyword hits | Noisy; confirmed by price before it counts |
| Scheduler | GitHub Actions cron (free on public repos, best effort, can lag); Vercel cron stays daily | If the repo goes private, cap at ~2,000 min/month |
| LLM | Gemini free tier on triggers only; local LM Studio model for tagging if rules fall short | CPU-only laptop, so batch |

## Cadence
- Daily 06:00 UTC: full pipeline (exists).
- Every 30 min: headlines, prices, trigger check.
- Tier-1 event days, T-3h to T+6h: calendar snapshot every 15 min.
- Weekly: COT, regime refit.

## Phases

### Phase 0: this weekend, no new data
- Row-count `qm_macro_snapshot_history` (how much consensus you already hold).
- Apply `hubb-utc-fix.patch` plus two fixes: build the week window from UTC instants (so Monday AU/NZ events survive), and make `eventGuards()` compare instants within the window instead of date strings.
- **Done when:** AU/NZ Monday events appear, and the gate gives the same output under UTC, Lagos and New York.

### Phase 1: logging layer (start collecting)
- `QmEvent`: currency, event_code, release_ts_utc, forecast first/last seen, previous, actual, `surprise_kind`, first/last seen. Backfill from snapshot history.
- `QmHeadline`: source, title, url, published_at, first_seen_at, hash, tags (filled in Phase 3).
- `QmPriceBar`: hourly and 15m bars for the instruments and proxies.
- `QmRatePath` (daily): FRED DGS2, DFII10 and the SOFR-implied path; add the ECB/BoE/BoJ equivalents where free series exist. Logged daily so the change in the expectation path after each event can be measured.
- `QmDirectionState` (see Phase 4): one row per currency per change, with date and evidence.
- Actions workflow with `CRON_SECRET`; gap alerts to Discord.
- **Done when:** 2 weeks of unbroken logs, gaps alerted, UTC check passes.

### Phase 2: reaction study (free-data version)
- Horizons +30m, +1h, +4h, EOD, +1d, **+3d, +5d, +10d**. Short horizons are measured after the no-trade window; multi-day horizons from the digested close (EOD of the release day), reported as drift against the pre-event trend, not raw moves.
- **Expectation-path response:** change in the 2Y yield and the implied path over 1-5 days after each Tier-1 event. For FX this is the direction signal, because rate events matter through repricing of the path.
- **Importance ranking, per pair x event, measured not assumed.** Three metrics: (1) whipsaw: first 30m-1h range and reversal frequency; (2) digested drift: post-blackout to EOD and +1d, with sign consistency; (3) persistence: whether the direction still holds at +3d/+5d. Output classes: **Direction-setters** (rate decisions, CPI, NFP), **Day-shifters** (PPI, PMI, retail sales, claims: can flip the intraday bias, not the larger trend), **Noise** (logged only, no gate effect). Always shown with n; shrunk toward the event family where n is small.
- Surprise: real consensus where logged; proxy for history, reported separately.
- Regime v2: rolling-refit filtered HMM, plus policy-stance labels from vintage data.
- Tables: surprise bucket x regime, with n and shrinkage toward pooled families (inflation: CPI/PCE/PPI; labour: NFP/claims). Baselines: do nothing, trade the headline direction, random. Walk-forward only.
- **Done when:** tables exist for the Tier-1 events with n visible. A model ships only if it beats baselines out of sample after costs; otherwise tables plus gate only.

### Phase 3: live layer (news, geopolitics, adapting to the market)
- **Headline tagger:** rules first (assets, theme, impact); a small LLM only for ambiguous or high-impact items.
- **Headline reaction log:** price at +15m / +1h / +4h after each tagged headline, so you learn which headline types move which instruments.
- **Situation tracker:** 5-6 configured situations (Middle East and oil, US trade and tariffs, Russia-Ukraine and energy, China-Taiwan, plus one you pick). Each has a state (calm / elevated / escalating) from GDELT tone and volume, keyword hits, and market confirmation (oil, gold, VIX, JPY).
- **Triggers:** thresholds on VIX, ^TNX, DXY, gold, oil, or a high-impact tagged headline. A trigger re-runs regime, bias and gate, sends a Discord alert, and makes one LLM call for "what changed". A cooldown (one alert per trigger type per 2h) stops spam.
- **Done when:** 4 weeks of alerts, each logged with its price outcome, and the false-alarm rate reviewed.

### Phase 4: advisor and gate
- Implications map: 10-15 structured entries plus the geopolitics situations, versioned JSON, no dated anecdotes.
- Event notes through the existing `ai-briefing.ts` Pass 1 (event snapshot + map entry), with the number guard.
- `playbook.ts`: replace the keyword table with the gate JSON (`TRADE` / `REDUCE_SIZE` / `STAND_ASIDE` + `event_risk_windows_utc`) for your EAs.
- **Per-currency direction state** (hawkish / neutral / dovish; inflation trend; labour trend), updated only by Direction-setters and central-bank communication, each change stored with date and evidence line. A single Day-shifter cannot flip it. Your post-digestion entries are tagged "with" or "against" the state. Rules plus context, not a fitted model (FOMC is 8 meetings a year, too few for a per-bank statistical edge at +5d).
- **Day-shifter handling:** one-line note, bias nudge that expires after about a day, no state change.
- Weekly rhythm: Monday brief, notes at T-24h / T-1h / T+30m, daily digest, Friday scorecard. Delivered to Discord, a HUBB page and the EA JSON.
- **Done when:** every note passes the guard, and you've reviewed 3 notes a week for 4 weeks.

### Phase 5: scoring
- `QmEventCall` plus alert grading. Rolling quarterly Brier score and EV of the gate. Weekly 10-minute review.

### Track B: investing view (light, parallel)
Monthly regime memo: growth x inflation from vintage data, checked against HY OAS and the 2s10s curve, mapped to asset tilts by rules. A risk lens, not alpha. No ML.

## Additional items (things the plan was missing)
1. **Digested-entry rules.** Define "digested" per event class: blackout over, spread back to normal, first post-event 1h range resolved. The gate shows a state (`DIGESTING` / `DIGESTED`) so the signal for your range-break setups comes only after it.
2. **Event clustering.** Same-day and same-week overlaps (FOMC then CPI, NFP plus a central bank speaker) are scored as a cluster. Reaction tables are tagged with what else was in the window, so a CPI reaction is not blamed for an FOMC effect.
3. **Central bank communication beyond decisions:** statements, minutes, press conferences and scheduled speakers. Statement-wording diffs (the change versus the previous statement) feed the direction state. These are the main inputs for rate-driven direction.
4. **Cross-asset confirmation.** A post-event bias counts only if yields, DXY and the relevant risk proxy agree. Disagreement lowers the gate to REDUCE_SIZE.
5. **Pair-specific mapping.** Each pair gets a driver map (rate differential, risk sentiment, commodity link). AUDCHF is risk and China-linked; JP225 depends on USDJPY, yields and risk; EURUSD and GBPUSD share USD exposure.
6. **Correlated exposure.** The gate reports combined USD exposure across open EURUSD and GBPUSD positions before an event, not each in isolation.
7. **Liquidity calendar.** Holidays, month-end and quarter-end flows, thin Asian sessions, Tokyo and London holiday gaps. Reactions in thin conditions are tagged and kept out of the main tables.
8. **Prop-firm compliance.** Your firm's news-trading rules (blackout windows, restricted instruments) are stored as config; the gate JSON includes `prop_blackout_active`.
9. **Revisions.** Revisions to NFP and similar series can change the story days later. A revision log (already supported by vintage data) raises a Day-shifter alert when the revision is large.
10. **Kill criteria.** For each model or class: the out-of-sample condition at which it is retired (e.g. worse than the do-nothing baseline over two consecutive quarters).
11. **Elections and scheduled political risk** (votes, budget dates, trade deadlines) are added to the situation tracker as dated events.

## Honest expectations
- **No free deep consensus history.** Logged consensus gives about 12 samples a year for NFP or CPI, so 30 clean samples takes years. Expect gate, tables and explainers first. Weekly claims and pooled families validate first; proxy-surprise history (2011 onward) carries the early statistics.
- **Yahoo hourly history is short** (about 2 years). Deeper reactions need the one-time MT5 or Dukascopy pull.
- **Free headlines lag licensed wires.** Minute-level context is realistic; seconds are not, and not needed.

## Decisions (defaults in brackets)
1. Instruments: EURUSD, GBPUSD, AUDCHF, JP225 plus gold, oil, VIX, DXY, 10Y as context [yes].
2. Your prop firm's blackout length [15 min until you say].
3. Deep history source [MT5 export of 1h/15m bars from 2011].
4. Alerts channel [new #macro Discord channel].
5. Repo stays public so Actions stays free [yes].

## Not building
Scalping-grade data, squawk or voice, a Cognito terminal clone, headline-triggered auto trades, paid feeds (revisit only if logs show the consensus gap is the bottleneck), LoRA or a 2-3B model (revisit after ~1,500 reviewed notes).

## First session
Phase 0 fixes, the three Phase 1 tables, and the Actions workflow skeleton. I can't push to your repo from here, so changes arrive as patch files.

Limits: small models stumble on conflicting signals (hot CPI + weak jobs) and novel regimes. Have the engine compute the net stance and the model explain it, and escalate ambiguous high-stakes events to a bigger model.

Verdict: good local report writer, not the brain.
