#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# Vercel build hook — swaps Prisma provider to postgresql when a Postgres
# DATABASE_URL is present, so the same repo works on both:
#   • local dev  → SQLite  (DATABASE_URL=file:./prisma/db/custom.db)
#   • Vercel     → Postgres (DATABASE_URL=postgres://...)
#
# Vercel runs this automatically as the first build step (see package.json
# "build" script → "bash scripts/vercel-setup.sh && next build").
#
# Robustness notes:
#   • Neon/Vercel Postgres ship TWO connection strings: a pooled one
#     (-pooler, for runtime queries) and a direct one (for migrations).
#     prisma db push needs the DIRECT url. We detect a pooled URL and
#     swap to the direct variant by stripping "-pooler" from the host.
#   • We always run `prisma generate` (build needs the client) but make
#     `db push` non-fatal — if it fails, the app still builds and the
#     missing-tables error surfaces as a clear API message at runtime,
#     which the user can fix by running the seed routes once.
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

SCHEMA="prisma/schema.prisma"

if [ -z "${DATABASE_URL:-}" ]; then
  echo "[vercel:setup] No DATABASE_URL — skipping (local dev, SQLite)."
  exit 0
fi

if [[ "$DATABASE_URL" == postgres* ]] || [[ "$DATABASE_URL" == postgresql* ]]; then
  echo "[vercel:setup] Postgres DATABASE_URL detected — swapping provider to postgresql."
  sed -i 's/provider = "sqlite"/provider = "postgresql"/' "$SCHEMA"

  # Always generate the Prisma client (the Next.js build needs it).
  echo "[vercel:setup] generating Prisma client..."
  bunx prisma generate

  # prisma db push creates the tables. Pooled URLs (Neon -pooler) don't
  # support DDL, so strip "-pooler" to get the direct connection.
  PUSH_URL="$DATABASE_URL"
  if [[ "$PUSH_URL" == *-pooler.* ]]; then
    PUSH_URL="${PUSH_URL//-pooler./.}"
    echo "[vercel:setup] detected pooled connection — using direct URL for db push."
  fi

  echo "[vercel:setup] pushing schema to Postgres..."
  DATABASE_URL="$PUSH_URL" bunx prisma db push --accept-data-loss || {
    echo "[vercel:setup] ⚠ prisma db push failed (tables may already exist or DB unreachable)."
    echo "[vercel:setup]   Build will continue. If the app errors at runtime, run:"
    echo "[vercel:setup]     curl -X POST <your-url>/api/edgelog/seed-process"
    echo "[vercel:setup]     curl -X POST <your-url>/api/quant-macro/seed-macro"
  }
else
  echo "[vercel:setup] SQLite DATABASE_URL — keeping sqlite provider."
fi
