# Quant Hub — Complete Project (Oct 2026)

This is the full project with all fixes applied. Extract and run locally.

## Setup (PostgreSQL only)

The schema targets PostgreSQL (`prisma/schema.prisma` requires **both**
`DATABASE_URL` and `DIRECT_URL` — pooled runtime + direct migration URLs;
a missing `DIRECT_URL` fails `prisma validate` with P1012). Copy
`.env.example` to `.env.local` and fill it in. For a throwaway local
Postgres:

```bash
docker run --name hubb-pg -e POSTGRES_USER=hubb -e POSTGRES_PASSWORD=hubb \
  -e POSTGRES_DB=hubb -p 5432:5432 -d postgres:16-alpine
# then in .env.local:
# DATABASE_URL=postgresql://hubb:hubb@localhost:5432/hubb
# DIRECT_URL=postgresql://hubb:hubb@localhost:5432/hubb
```

```bash
# 1. Install deps
bun install  # or npm install

# 2. Configure .env.local from .env.example
#    (GEMINI_API_KEY=..., FRED_API_KEY=..., NEXTAUTH_SECRET=...,
#     ADMIN_PASSWORD_HASH=... — without the hash the journal is read-only)

# 3. Generate the client and push the schema
bunx prisma generate
bunx prisma db push

# 4. Run it (the package.json dev script is Unix-style; on Windows PowerShell use:)
bunx next dev -p 3000
```

### Vercel checklist
- Set **both** `DATABASE_URL` (pooled) and `DIRECT_URL` (direct) in
  Project → Settings → Environment Variables, plus `NEXTAUTH_SECRET`,
  `ADMIN_PASSWORD_HASH`, `CRON_SECRET`, and any API keys you use.
- The build hook (`scripts/vercel-setup.sh`) generates the client and
  pushes the schema with the direct URL; runtime queries use the pooled URL.
- First sign-in after deploy: seed from the app once if tables are empty
  (`POST /api/edgelog/seed-process`, `POST /api/quant-macro/seed-macro`).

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
