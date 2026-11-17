#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# Vercel build hook — swaps Prisma provider to postgresql when a Postgres
# DATABASE_URL is present, so the same repo works on both:
#   • local dev  → SQLite  (DATABASE_URL=file:./prisma/db/custom.db)
#   • Vercel     → Postgres (DATABASE_URL=postgres://...)
#
# Vercel runs this automatically as the first build step (see package.json
# "build" script → "bun run vercel:setup && next build").
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

SCHEMA="prisma/schema.prisma"

if [ -z "${DATABASE_URL:-}" ]; then
  echo "[vercel:setup] No DATABASE_URL — skipping (local dev, SQLite)."
  exit 0
fi

if [[ "$DATABASE_URL" == postgres* ]] || [[ "$DATABASE_URL" == postgresql* ]]; then
  echo "[vercel:setup] Postgres DATABASE_URL detected — swapping provider to postgresql."
  # Swap sqlite → postgresql in the schema
  sed -i 's/provider = "sqlite"/provider = "postgresql"/' "$SCHEMA"
  # Generate the client against Postgres
  bunx prisma generate
  # Push the schema to the Postgres DB (creates tables if missing)
  bunx prisma db push --accept-data-loss
else
  echo "[vercel:setup] SQLite DATABASE_URL — keeping sqlite provider."
fi
