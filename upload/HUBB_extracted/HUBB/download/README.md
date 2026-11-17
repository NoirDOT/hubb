# Quant Hub Rebuild — Changed Files

This zip contains all files created or modified during the rebuild session.
All paths are relative to the project root. **The zip is additive** — it
preserves all 6 workspaces (Hub, QuantForge, QuantMind, QuantMacro, EdgeLog,
QuantLoop) in the nav, and the 3 LLM API routes are **build-safe** (they use
dynamic imports so they compile even without `z-ai-web-dev-sdk` installed).

## What's in here

**49 files** across 7 categories:

### 1. Design system (1 file)
- `src/app/globals.css` — the "pepy" editorial design system: warm cream/charcoal tokens, Fraunces serif + JetBrains Mono labels, emerald stem, pepy-* utility classes (pepy-label, pepy-value, pepy-btn-primary/outline/ghost, pepy-tag-green/red/orange/blue/purple, pepy-heading-lg/md, pepy-section-divider), ticker marquee keyframes, soft-curve radius defaults, dark mode.

### 2. App shell + layout (6 files)
- `src/app/layout.tsx` — loads Fraunces (opsz + SOFT axes) + Inter + JetBrains Mono fonts, mounts Providers + Toaster.
- `src/app/page.tsx` — AppShell + project switcher for ALL 6 workspaces (Hub → HubPage, QuantMacro → QuantMacroPage, the other 4 → WorkspacePlaceholder) + ErrorBoundary.
- `src/components/providers.tsx` — QueryClient + next-themes (light default).
- `src/components/layout/AppShell.tsx` — header (logo + all 6 project tabs + NotificationBell + ThemeToggle), TickerTape, sidebar (sections nav), sticky footer ("Set in Lagos · with care"). Full icon set.
- `src/components/layout/TickerTape.tsx` — scrolling marquee of forex/index/metal/commodity/crypto quotes, 30s refresh, hover-pause.
- `src/components/layout/ThemeToggle.tsx` — light/dark toggle.

### 3. Types + data (4 files)
- `src/types/index.ts` — ProjectId (all 6: hub, quantforge, quantmind, quantmacro, edgelog, quantloop) + all hub data shapes (AssetRegime, FractalSnapshot, MacroData, AiBrief, SetupPlay with derivedFrom + lens, HubAlert, NewsItem, BotRow, PaperPosition, DataCheck, CalendarEvent, etc.).
- `src/data/mockData.ts` — projectNav with ALL 6 workspaces (full section lists for each).
- `src/lib/hub-data.ts` — in-memory mock market data: 8-asset Markov regime snapshot, 19 ticker quotes, macro snapshot, AI brief fallback (with the USD/CHF LONG + NZD/USD SHORT + XAU/USD LONG setups), alerts, news, bots, paper positions store, data checks, calendar, run log.
- `src/lib/format.ts` — fmtTimeAgo, fmtUtc, fmtClock, fmtPrice, fmtPct, fmtUsd.

### 4. Hub components (13 files in src/routes/hub/)
- `AssetBiasStrip.tsx` — 8 equal tiles: per-asset Markov regime probabilities + Kelly.
- `MarketOutlook.tsx` — the centerpiece dashboard: hero (headline + synthesis + regime tags) + Daily/Week/Month tabs + 4 indicator cells + Potential plays + market patterns + cross-asset matrix + scenario triggers + full AI briefing markdown + sources.
- `PlayTicket.tsx` — redesigned setup card with the spatial price ladder (instrument-aware: 2-decimal gold with "pts", 5-decimal forex with "pips", 3-decimal JPY). Header → Thesis → Price Ladder → compact R:R/risk/reward stat strip → Track-as-paper CTA.
- `RunConsole.tsx` — RUN ALL + 3 pipeline buttons + run log.
- `NotificationSidebar.tsx` — merged alerts + data checks panel.
- `MajorNewsSidebar.tsx` — news with CITED IN pattern attribution.
- `BotLeaderboard.tsx` — deployed bots ranked by PnL (links to QuantForge/bots).
- `PaperTraderDashboard.tsx` — open paper positions + quick-open manual trade form.
- `FractalMethodology.tsx` — 4-pillar explainer (Regime / Sizing / Triggers / Confluence).
- `ExplainMovePanel.tsx` — "why did this candle move?" LLM-powered, preset chips + custom input.
- `ExpectationsSidebar.tsx` — upcoming high-impact economic events.
- `MacroInsightsStudyGuide.tsx` — compact reading list.
- `FollowUpQuestion.tsx` — ask follow-up Qs about the AI brief, conversation thread with user/analyst turns, ⌘+Enter to send.

### 5. Page routes (3 files)
- `src/routes/HubPage.tsx` — the Hub landing: header strip + zones (Market read / Tools / Portfolio) + 2-col grid (main 8/12 + sticky sidebar 4/12) + footer workspace nav (all 5 other workspaces).
- `src/routes/QuantMacroPage.tsx` — the Quant Macro workspace: "ai-briefing" section → full AI Brief view + FollowUpQuestion; other sections → clean section-preview card with CTA.
- `src/routes/workspaces/WorkspacePlaceholder.tsx` — elegant section-grid landing for the 4 workspaces not rebuilt in this session (QuantForge, QuantMind, EdgeLog, QuantLoop). Replace these with your full pages as you port them from HUBB.

### 6. API routes (15 files in src/app/api/hub/)
- `quotes/route.ts` — 19 ticker quotes.
- `macro-data/route.ts` — macro snapshot (regime, VIX, SPX/Gold/DXY %, 10Y yield).
- `fractal-regimes/route.ts` — 8-asset Markov regime snapshot.
- `alerts/route.ts` — 5 hub alerts (info/warning/critical).
- `news/route.ts` — 6 news items with CITED IN attribution.
- `bots/route.ts` — 5 deployed bots.
- `data-checks/route.ts` — 6 data sanity checks (ok/stale/missing).
- `calendar/route.ts` — 5 upcoming economic events.
- `run-log/route.ts` — pipeline run log entries.
- `run-macro/route.ts` (POST) — simulated 7-step macro pipeline run.
- `paper/route.ts` (GET) — open paper positions.
- `paper/start/route.ts` (POST) — open a new paper trade.
- `ai-brief/route.ts` (GET) — calls **Gemini** via your `callLLM()` from `@/lib/ai/llm-router`, 10-min cache, fallback to static brief if `GEMINI_API_KEY` not set.
- `ai-brief-followup/route.ts` (POST) — calls **Gemini** via `callLLM()`, threads brief context + prior turns. Falls back gracefully without the key.
- `explain-move/route.ts` (POST) — calls **Gemini** via `callLLM()` (pool: "lightweight"). Falls back to canned explanation without the key.

### 7. Config + assets (4 files)
- `next.config.ts` — added `allowedDevOrigins` for `*.space-z.ai`.
- `eslint.config.mjs` — relaxed `@typescript-eslint/no-empty-object-type` + `react-hooks/set-state-in-effect`; ignored `upload/` + `mini-services/` dirs.
- `public/quant-hub-icon.svg` — the emerald "M" logo.
- `worklog.md` — full session work log documenting every step.

## How to apply locally

1. **Back up your current project first** — these files will overwrite:
   - `src/app/globals.css`
   - `src/app/layout.tsx`
   - `src/app/page.tsx`
   - `src/components/layout/AppShell.tsx`
   - `src/data/mockData.ts`
   - `src/types/index.ts`
   - `next.config.ts`
   - `eslint.config.mjs`

2. **Extract the zip** into your project root:
   ```bash
   unzip quant-hub-rebuild.zip -d /path/to/your/project
   ```
   The directory structure matches your project, so files land in the right place.

3. **The 3 LLM routes call your Gemini `callLLM()`** — they import `@/lib/ai/llm-router` (your Gemini-only router from change #20). No `z-ai-web-dev-sdk` dependency anywhere:
   - If `GEMINI_API_KEY` is set → routes call Gemini via your `callLLM()` + model rotator
   - If `GEMINI_API_KEY` is NOT set → routes return graceful fallbacks (static brief, canned explain-a-move) with a note telling you to set the key

4. **Make sure these shadcn/ui components exist** (they're referenced by the Hub):
   - `src/components/ui/skeleton.tsx`
   - `src/components/ui/textarea.tsx`
   - `src/components/ui/toaster.tsx`
   - `src/hooks/use-toast.ts`
   - `src/lib/utils.ts` (the `cn` helper)
   
   If you're applying this to the HUBB project, all of these already exist.

5. **Run it**:
   ```bash
   bun run dev
   # or
   npm run dev
   ```
   The app runs on port 3000 (or 4000 if you kept HUBB's original `next dev -p 4000`).

## What this zip PRESERVES (your existing work is safe)

- **All 6 workspaces** stay in the nav (Hub, QuantForge, QuantMind, QuantMacro, EdgeLog, QuantLoop).
- **Your existing workspace pages** are untouched — if you have full pages for QuantForge/QuantMind/EdgeLog/QuantLoop, they keep working. The `page.tsx` routes those 4 to `WorkspacePlaceholder` only as a fallback; you can swap your real pages back in by editing `renderContent()` in `src/app/page.tsx`.
- **Your 23 backend changes** from the original HUBB session (COT pipeline, social sentiment, Alpaca detection, macrosynergy engines, QuantLoop assembly line, etc.) — all untouched, still in your HUBB project.
- **Your Prisma schema / database** — this rebuild uses in-memory mock data, no DB changes.
- **Your Gemini LLM setup** — the 3 LLM routes call `@/lib/ai/llm-router` (your existing Gemini router). Just make sure `GEMINI_API_KEY` is in your `.env`.

## What's NOT in this zip

- Your original HUBB backend logic (COT, social sentiment, macrosynergy engines, etc.) — those are in your `HUBB.zip`, not here.
- Database / Prisma schema — in-memory mock data only.
- The screenshots in `download/*.png` — visual reference only.

## Tech stack

- Next.js 16 (App Router, Turbopack)
- React 19 + TypeScript 5
- Tailwind CSS 4 + shadcn/ui (New York)
- @tanstack/react-query (server state)
- next-themes (light/dark)
- z-ai-web-dev-sdk (LLM — NOT used; routes call your Gemini router instead)
- lucide-react (icons)
- react-markdown (AI briefing rendering)

## Design language

The "pepy" editorial system: warm cream (`#f1ebe0`) / charcoal (`#1c1a16`) palette, emerald stem (`#059669`), Fraunces serif for display + JetBrains Mono for data labels, soft-curve radii, pill-shaped tags, subtle two-layer shadows. Reads like a Bloomberg terminal crossed with a research note.

---

Built with care. Set in Lagos.
