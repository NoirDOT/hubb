#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# Vercel build hook — the app uses PostgreSQL only (see prisma/schema.prisma).
#
#   • Vercel     → Postgres: DATABASE_URL (pooled) + DIRECT_URL (direct).
#                  BOTH must be set in the Vercel project env — the schema
#                  references env("DIRECT_URL"), and prisma validate/client
#                  construction fails (P1012) when it is missing at runtime.
#   • local dev  → the same two connection strings in .env.local (both may
#                  point at one local Postgres — see README-LOCAL.md).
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

if [ -z "${DATABASE_URL:-}" ]; then
  echo "[vercel:setup] No DATABASE_URL — generating the client only."
  bunx prisma generate
  exit 0
fi

# Always generate the Prisma client (the Next.js build needs it).
echo "[vercel:setup] generating Prisma client..."
bunx prisma generate

# prisma db push creates the tables — Postgres URLs only. A non-Postgres
# DATABASE_URL (e.g. CI's placeholder) means "generate only": attempting a
# push against it just adds a slow failure + warning to every build.
if [[ "$DATABASE_URL" != postgres* && "$DATABASE_URL" != postgresql* ]]; then
  echo "[vercel:setup] Non-Postgres DATABASE_URL — client generated, skipping db push."
  exit 0
fi

# Prefer an explicitly configured DIRECT_URL; otherwise derive the direct
# variant from a pooled (-pooler) DATABASE_URL by stripping "-pooler".
PUSH_URL="${DIRECT_URL:-$DATABASE_URL}"
if [[ "$PUSH_URL" == *-pooler.* ]]; then
  PUSH_URL="${PUSH_URL//-pooler./.}"
  echo "[vercel:setup] detected pooled connection — using direct URL for db push."
fi

echo "[vercel:setup] pushing schema to Postgres..."
DATABASE_URL="$PUSH_URL" DIRECT_URL="$PUSH_URL" bunx prisma db push --accept-data-loss || {
  echo "[vercel:setup] ⚠ prisma db push failed (tables may already exist or DB unreachable)."
  echo "[vercel:setup]   Build will continue. If the app errors at runtime, run:"
  echo "[vercel:setup]     curl -X POST <your-url>/api/edgelog/seed-process"
  echo "[vercel:setup]     curl -X POST <your-url>/api/quant-macro/seed-macro"
}
