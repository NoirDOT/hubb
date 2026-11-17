# Quant Hub — Complete Project (Oct 2026)

This is the full project with all fixes applied. Extract and run locally.

## Setup
```bash
# 1. Install deps
bun install  # or npm install

# 2. Set your Gemini API key in .env
echo 'GEMINI_API_KEY=AQ.YourKeyHere' >> .env

# 3. Push the database schema
bun run db:push

# 4. Run it
bun run dev
```

## What's been fixed (all changes applied)
- Logo: uses /quant-hub-icon.svg (emerald M), not Z.ai Z logo
- Model slugs: updated to gemini-3.8-flash + gemini-3.5-flash-lite (old slugs deprecated)
- Key format: AQ. keys accepted (not just AIzaSy)
- PlayTicket: redesigned setup cards with instrument-aware price ladder
- Section header: "QUANT MACRO" label + "Potential plays" title
- FollowUpQuestion: moved to BriefingsPage (Quant Macro → AI Briefing)
- Bot Leaderboard: moved to main column below Paper Trader
- Data Checks: moved to end of right sidebar
- KeyMissingBanner: collapsed by default
- MacroInsightsStudyGuide: dark mode fixed + "Open full study guide" link
- StudyGuidePage: dark mode fixed, full content (no truncation), macrosynergy insights
- Study Guide: dedicated page in Quant Macro sidebar (LEARN group)
- curator.ts: uses Gemini callLLM (was static z-ai import)
- gemini-client.ts: z-ai SDK transport removed, AQ. keys accepted
- Regime crash: String() guards on .replace() calls
- Chat pool: 5 models (3.8/3.7/3.6/3.5-flash + 3.5-flash-lite) = 80+500 RPD

## Gemini models in the rotator
| Pool | Models | Total RPD |
|------|--------|-----------|
| chat | gemini-3.8-flash → 3.7-flash → 3.6-flash → 3.5-flash → 3.5-flash-lite | 80+500 |
| extraction | gemini-3.5-flash-lite | 500 |
| lightweight | gemini-3.5-flash-lite | 500 |
