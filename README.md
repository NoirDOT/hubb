# Quant Hub (HUBB)

A free-data trading workspace for a discretionary macro/FX trader: a verified
trade journal (**EdgeLog**) and a live macroeconomic terminal with a rule-based
advisor (**Quant Macro**). Built for one user, on free public data only — no
paid feeds, no simulated prices.

Live site: `https://quanthub-orcin.vercel.app` · Repo: `NoirDOT/hubb`

---

## Principles

- **Live data or an honest “unavailable”.** Nothing on the trading surfaces is
  simulated. Stale fallbacks are labelled with their age; trade replay serves
  real candles or an explicit unavailable state, never invented ones.
- **The engine computes, the model explains.** Every number the advisor shows
  (gate decisions, drift, surprises, direction states) is computed by
  deterministic code from logged data. An LLM may phrase a briefing, but it
  never originates a number — notes pass a number guard before sending.
- **Context and gate, not signals.** The system tells you when *not* to trade
  (news blackouts, digesting markets), what usually happens after a release,
  and each currency's current lean. You still decide and place orders.
- **Free data, labelled honestly.** Where free data is a proxy (rolling-mean
  expectations instead of true consensus, delayed futures instead of OIS),
  the UI and the database say so — `consensus` and `proxy` measurements are
  stored separately and never pooled.

## What's inside

### EdgeLog — the journal

- Verified trade log (broker ticket fingerprinting; unverified trades can't
  count against a playbook), ideas, playbooks, account/risk presets
  (including Equity Edge / The5ers), analytics, and calendar views.
- **Trade Replay**: real Yahoo/Stooq candles around your fills, with MAE/MFE
  measured from the actual bars. Timeframe availability follows each source's
  retention window and greys out honestly.
- Discord/Telegram notifications with structured cards and delivery checks.

### Quant Macro — the macro terminal + advisor

- **Today's Guide** — the daily pseudo-Level-4 brief: one plain-English macro
  view (“this is the story, this pair, this level — or stand aside”), refreshed
  each morning, rechecked mid-afternoon on weekdays (speaks only on thesis
  change), with ticket-verified guided-trade logging and a Sunday scorecard.
- **Macro Advisor Gate** — the EA-facing gate JSON (`/api/quant-macro/gate`):
  per-currency TRADE / REDUCE_SIZE / STAND_ASIDE decisions, UTC event windows
  with prop-firm blackouts, digest state, direction states, and measured
  drift. The page shows the same state in plain English.
- **Measured reaction study** — how each pair actually moved after past
  releases (whipsaw, +1d/+5d drift, persistence), ranked into direction
  setters / day movers / background noise per pair, with sample sizes shown.
- **Direction states** — per-currency hawkish/neutral/dovish lean updated only
  by direction-setting prints (rate decisions, CPI/PCE, jobs), each row with
  date, evidence, and which surprise bucket measured it.
- **Live layer** — headline logging + tagging, trigger alerts, a geopolitics
  situation tracker, release-cluster/scoring machinery. Every call is logged
  (`QmEventCall`) and scored later (Brier), including how your own trades did
  under each gate state (`scripts/gate-vs-trades.ts`).
- **Analogues panel** — the stored snapshots most similar to today (VIX, S&P
  momentum, credit, risk-off odds) with the actual +5d/+10d moves that followed
  them, measured from stored bars. Base rates before major events.
- **Pair leans** — each tracked pair's lean derived from its two currencies'
  direction states, with split/aligned flags (in the gate JSON for EAs).
- **MT5 gate export** — an hourly workflow commits `gate-export.json` (stable
  shape with epoch-ms windows) for EAs to read from the repo's raw URL.
- **Terminal pages** — regime & sentiment, currency strength, COT positioning,
  intermarket, newsfeed, economic calendar/data, central banks, pair analysis,
  feature backtests, fractal investment, AI briefing, on-chain, sentiment.
- **Macro Study Guide** — a Socratic, levelled curriculum (foundations →
  monetary policy → inflation/labour → risk → positioning → cross-asset →
  synthesis) with server-synced progress and a Monday review cron. This is the
  “learn macro properly” path the whole app assumes.

### Data logging (the moat)

Everything the advisor learns from is logged point-in-time, because free
history can't be bought back later:

- **Consensus ledger** (`QmEvent`): forecast first/last seen + actual per
  release, UTC-stamped, from the calendar feed — starting now, forward only.
- **Proxy events** (`fred-proxy-backfill.ts`): FRED/ALFRED first-release
  prints back to 2010 with rolling-mean expectations from *past prints only*.
  US series only by default — EUR/GBP/JPY OECD series are quarantined
  (`fred-proxy-unverified`) because their FRED dates are load dates, not
  release dates.
- **Price bars** (`QmPriceBar`), **rate path** (2Y/10Y/real yields + SOFR
  implied path), **headlines**, **regime v2 snapshots**, **direction states**.

## Data sources (all free)

| Need | Source |
|---|---|
| Macro series + vintages | FRED/ALFRED (`FRED_API_KEY`) |
| Economic calendar + consensus | ForexFactory weekly feed (logged live) |
| Prices (bars, quotes) | Yahoo Finance (delayed); Stooq/Frankfurter fallbacks |
| COT positioning | FuturesBench mirror CSVs, Alpha Vantage fallback |
| Headlines | RSS feeds (polled, stored with first-seen time) |
| Rate expectations | Yahoo SOFR futures proxy (USD); 2Y yields for direction |

Known ceilings of free data: true consensus history accumulates ~12 prints/year
per event; non-USD rate pricing is directional, not meeting-by-meeting; Yahoo
intraday history is shallow (1h ≈ 2 years). The system is designed around
those limits rather than pretending they don't exist.

## Scheduling

Two schedulers, both calling the same cron routes with `CRON_SECRET`:

- **Vercel Cron** (`vercel.json`, daily-max on Hobby): macro refresh 06:00 UTC,
  guided brief 06:30, guided recheck weekdays 14:45, health check 12:30,
  weekend review Fri 16:00, weekly recap Sun 18:00, study review Mon 07:00.
- **GitHub Actions** (`.github/workflows/macro-layer.yml`): every 30 min
  (headlines/triggers), every 15 min Mon–Fri 09–22 UTC (calendar actuals,
  notes, scoring), daily 06:10 (bars, reactions, backfills), Saturday 20:10
  (calendar sweep before the weekly feed rolls over + FRED proxy sync),
  Monday 06:20 (regime v2). The 15m job also cross-checks the calendar
  against a mirror feed and captures actuals from it if the primary fails.
- **GitHub Actions — gate export** (`.github/workflows/gate-export.yml`):
  hourly, commits `gate-export.json` for MT5 EAs.

> ⚠️ `CRON_SECRET` must be **identical** in Vercel env vars and in the GitHub
> repo secret (`Settings → Secrets and variables → Actions`) — a mismatch
> means every GitHub-scheduled job 401s. It's the only secret GitHub needs;
> everything else lives in Vercel. The health-check cron dead-mans both
> schedulers (macro-layer silent >3h or guided brief >36h → alert).

CI (`.github/workflows/ci.yml`) runs lint + typecheck + production build on
every push; `db-validate.yml` validates the Prisma schema.

## Stack

Next.js (App Router) · React · TypeScript · Tailwind CSS · Radix UI ·
Prisma + PostgreSQL (Neon) · Bun · deployed on Vercel (standalone output).

## Local development

Prereqs: [Bun](https://bun.sh), PostgreSQL (or Docker), Node 20+ for tooling.

```bash
bun install
cp .env.example .env.local   # fill in DATABASE_URL + DIRECT_URL at minimum
bun run db:push              # create/refresh tables from prisma/schema.prisma
bunx prisma generate
bun run dev                  # http://localhost:3000
```

Verify changes the same way CI does:

```bash
bunx tsc --noEmit
bunx eslint <files>
bun run scripts/check-quant-macro-v2.ts   # durable behaviour checks incl. flip tests
```

Useful one-off scripts (all need a real `.env.local` with DB + keys):

| Script | Purpose |
|---|---|
| `scripts/backfill-fred-proxy.ts` | Sync FRED proxy events (rolling-mean expectations) |
| `scripts/backfill-direction-states.ts` | Replay stored prints into direction states |
| `scripts/retag-unverified-proxy-events.ts` | Quarantine unverified-date non-US proxy rows |
| `scripts/backfill-macro-events.ts` | Backfill the event ledger from snapshot history |
| `scripts/reaction-study.ts` | Regenerate reaction tables from logged events + bars |
| `scripts/gate-vs-trades.ts` | How your closed trades did under each gate state |
| `scripts/run-macro-layer.ts` | Run a macro-layer job locally |

## Environment variables

See [`.env.example`](.env.example) for the full annotated template. In short:

- **Required:** `DATABASE_URL`, `DIRECT_URL` (Postgres; schema fails without both)
- **Auth:** `ADMIN_PASSWORD_HASH`, `ADMIN_USERNAME`, `NEXTAUTH_SECRET`
  (journal writes stay locked until the hash is set)
- **Cron:** `CRON_SECRET` — synced between Vercel and GitHub Actions (above)
- **Optional (graceful degradation):** `FRED_API_KEY`, `GEMINI_API_KEY`,
  `ALPACA_API_KEY/SECRET`, `ALPHA_VANTAGE_KEY`, `APIFY_API_TOKEN`,
  `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `DISCORD_WEBHOOK_URL`

Never commit `.env.local`.

## Repository layout

```
src/app/api/        Route handlers: quant-macro, edgelog, cron, market, telegram…
src/lib/quant-macro/ Engine: gate, direction-state, event-reactions, fred-*, macro-layer…
src/routes/         Page components (quantmacro/, edgelog/, hub/)
src/components/     Shared UI
prisma/schema.prisma  All tables (QmEvent, QmEventReaction, QmDirectionState, …)
scripts/            Backfills, studies, and the check suite
docs/               Build blueprints, audits, and source notes
.github/workflows/  Macro-layer scheduler, CI, DB validate
vercel.json         Vercel cron schedules
```

## Docs worth reading

- `docs/macro-advisor-blueprint.md` — the corrected build order for the advisor
- `docs/useful-info-from-attached-files.md` — synthesis of research inputs + link appendix
- `docs/x-posts-notes.md` — trading rules distilled from followed macro posts

---

Built with care. Set in Lagos.
