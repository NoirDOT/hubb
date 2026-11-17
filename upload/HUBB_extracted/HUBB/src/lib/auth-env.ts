/**
 * Edge-runtime-safe auth env helpers.
 *
 * This module MUST stay free of any `next-auth` / `bcryptjs` imports so it
 * can be safely imported from `middleware.ts` (which Next.js 16 compiles
 * to the Edge runtime). Importing the full `next-auth` package from the
 * middleware drags in `openid-client`, which uses Node-only APIs and
 * crashes the Edge bundle with "Cannot read properties of undefined
 * (reading 'custom')".
 *
 * The richer `authOptions` / `requireAdmin` / etc. live in `./auth.ts`
 * and are only imported from Node-runtime contexts (route handlers,
 * server components, `getServerSession`).
 */

const ADMIN_PASSWORD_HASH = process.env.ADMIN_PASSWORD_HASH || "";

/**
 * Returns true iff the auth layer is active (ADMIN_PASSWORD_HASH env set).
 * Pure env-var check — safe to call from the Edge middleware.
 */
export function isAuthEnabled(): boolean {
  return Boolean(
    ADMIN_PASSWORD_HASH && ADMIN_PASSWORD_HASH.trim().length > 0
  );
}

/** The configured admin username (default "admin"). */
export function getAdminUsername(): string {
  return process.env.ADMIN_USERNAME || "admin";
}

/** The raw bcrypt hash from the env (empty string when auth is disabled). */
export function getAdminPasswordHash(): string {
  return ADMIN_PASSWORD_HASH;
}

/**
 * JWT secret used by NextAuth. Prefer NEXTAUTH_SECRET; fall back to the
 * admin hash so things still work without a dedicated secret; final
 * fallback is a dev-only constant (NOT for production).
 */
export function getAuthSecret(): string {
  return (
    process.env.NEXTAUTH_SECRET ||
    ADMIN_PASSWORD_HASH ||
    "quant-hub-dev-fallback-secret-not-for-production"
  );
}
