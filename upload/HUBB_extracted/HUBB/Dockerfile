# ─── Next.js frontend (Quant Hub) ─────────────────────────────────────────────
# Multi-stage build: deps → build → runner. Final image ~150MB.
#
# FIX: Stage 1 uses Node.js + npm install instead of Bun for dependency
# installation. Bun's HTTP client has a known issue with Docker Desktop for
# Windows where it gets ConnectionRefused after long hangs (438s+) because
# it can't reach registry.npmjs.org inside the WSL2 container. npm handles
# Docker DNS/network flaps gracefully. The bun.lock is still used as a hint
# for npm via --install-strategy=shallow.
#
# Stage 2 still uses Bun for the build (bun run build) which works fine
# since dependencies are already installed. Final runtime is Node.js slim.

# ─── Stage 1: install deps (Node.js + npm for Docker reliability) ──────────
FROM node:20-slim AS deps
WORKDIR /app

# Install Bun in the deps stage too (needed for prisma generate later)
RUN curl -fsSL https://bun.sh/install | bash -l
ENV PATH="/root/.bun/bin:$PATH"

COPY package.json bun.lock* bun.lockb* package-lock.json* ./
# Next.js needs the prisma schema + lib/db at build time for static analysis
COPY prisma ./prisma
COPY src/lib/db.ts ./src/lib/db.ts

# Use npm install for Docker reliability (Bun gets ConnectionRefused in Docker)
# --legacy-peer-deps handles any peer dep conflicts
# After npm install, we also generate Prisma client
# Drop `2>/dev/null` error suppression — a real npm error (peer dep conflict,
# registry outage, broken transitive dep) should surface, not get silently
# masked by the fallback chain. Caught in the third audit pass.
RUN npm install --legacy-peer-deps || \
    (echo "Retrying npm install with clean cache..." && \
     npm cache clean --force && \
     npm install --legacy-peer-deps)

# Generate Prisma client (must happen after npm install)
RUN npx prisma generate

# ─── Stage 2: build ──────────────────────────────────────────────────────────
FROM node:20-slim AS builder
WORKDIR /app

# Install Bun for the build step
RUN curl -fsSL https://bun.sh/install | bash -l
ENV PATH="/root/.bun/bin:$PATH"

COPY --from=deps /app/node_modules ./node_modules
COPY . .

# ─── FIX: ensure src/pages/ NEVER exists — Next.js 16 scans it as the legacy ─
#     Pages Router and refuses to build because the component files use named
#     exports (export function HubPage) instead of default exports.
#     This runs INSIDE the container so it works regardless of your local state.
#
#     Logic:
#       1. If src/pages exists but src/routes doesn't → rename src/pages → src/routes
#       2. If BOTH exist → delete src/pages (src/routes is the correct one)
#       3. If only src/routes exists → nothing to do
#       4. Rewrite any @/pages/ imports → @/routes/ in all source files
#       5. Fix tailwind.config.ts content glob
RUN if [ -d "src/pages" ]; then \
      if [ ! -d "src/routes" ]; then \
        mv src/pages src/routes; \
        echo "[Dockerfile] Renamed src/pages → src/routes"; \
      else \
        rm -rf src/pages; \
        echo "[Dockerfile] Deleted duplicate src/pages (src/routes already exists)"; \
      fi; \
      sed -i 's|@/pages/|@/routes/|g' src/app/page.tsx 2>/dev/null || true; \
      find src/routes -type f \( -name '*.tsx' -o -name '*.ts' \) -exec sed -i 's|@/pages/|@/routes/|g' {} + 2>/dev/null || true; \
      sed -i 's|\./pages/\*\*|./src/routes/**|g' tailwind.config.ts 2>/dev/null || true; \
      echo "[Dockerfile] Rewrote @/pages/ → @/routes/ in all source files"; \
    else \
      echo "[Dockerfile] src/pages not found — nothing to fix"; \
    fi

# Ensure Prisma client is available for the build
RUN npx prisma generate

# Build the Next.js standalone output
ENV NEXT_TELEMETRY_DISABLED=1
RUN npx next build

# Copy static assets to standalone output (Next.js standalone doesn't include them)
RUN cp -r .next/static .next/standalone/.next/static && \
    cp -r public .next/standalone/public

# ─── Stage 3: runner (production image) ─────────────────────────────────────
FROM node:20-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
ENV NEXT_TELEMETRY_DISABLED=1

# Minimal runtime deps: openssl for Prisma, curl for healthcheck
RUN apt-get update && apt-get install -y --no-install-recommends openssl curl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Non-root user for safety
RUN addgroup --system --gid 1001 nodejs \
    && adduser --system --uid 1001 nextjs

# Copy the standalone Next.js output (.next/standalone already bundles node_modules)
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/public ./public

# Prisma needs the schema + migrations to push at boot
COPY --from=builder --chown=nextjs:nodejs /app/prisma ./prisma
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/@prisma ./node_modules/@prisma

# Volume for SQLite database (so it survives container rebuilds). Path
# matches DATABASE_URL=file:/app/prisma/db/custom.db used by both
# docker-compose.yml (host ./prisma/db → /app/prisma/db) and standalone
# `docker run`. The previous declaration was `VOLUME ["/app/db"]`, which
# created an anonymous volume at a path nothing reads from under compose,
# and would have caused standalone `docker run` to silently use an empty
# DB at /app/db while prisma wrote to /app/prisma/db. Caught in the third
# audit pass.
RUN mkdir -p /app/prisma/db && chown -R nextjs:nodejs /app/prisma/db
VOLUME ["/app/prisma/db"]

# Install Prisma CLI globally and give nextjs user permission to download engines
RUN npm install -g prisma@6.19.2 && \
    chown -R nextjs:nodejs /usr/local/lib/node_modules/prisma

USER nextjs
EXPOSE 3000

# Push prisma schema on boot using the global binary, then start the server
# Push prisma schema on boot using the global binary, then start the server.
# Use `prisma db push` WITHOUT `--accept-data-loss` — the previous version
# silently dropped columns/tables when the schema changed shape, with no
# backup and no warning. For production use, switch to `prisma migrate deploy`
# which uses versioned migrations and never drops data implicitly. Caught
# in the third audit pass.
CMD ["sh", "-c", "prisma db push && node server.js"]
