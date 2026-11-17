import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";
import { isAuthEnabled, getAuthSecret } from "@/lib/auth-env";

/**
 * Opt-in middleware gate.
 *
 * When auth is DISABLED (no ADMIN_PASSWORD_HASH env var), this is a pure
 * no-op — `NextResponse.next()` for every request, preserving the existing
 * "everything open" sandbox behaviour.
 *
 * When auth is ENABLED:
 *   - `/api/auth/*` (the NextAuth endpoints themselves) always passes.
 *   - Other `/api/*` routes require a valid session JWT cookie. Unauthenticated
 *     requests are rejected with 401 JSON. (Browser navigation to `/`
 *     is allowed — the only user-visible route — and the LoginDialog mounted
 *     in AppShell handles credential entry.)
 *
 * Minimal by design: just `getToken()` against the cookie, no DB lookup.
 *
 * IMPORTANT: only import from `@/lib/auth-env` here (Edge-safe helpers). Do
 * NOT import from `@/lib/auth` — that pulls the full `next-auth` package
 * (and transitively `openid-client`) into the Edge bundle, which crashes
 * with "Cannot read properties of undefined (reading 'custom')" on
 * Next.js 16 + Turbopack.
 */

export async function proxy(req: NextRequest) {
  // No-op when auth layer is disabled.
  if (!isAuthEnabled()) {
    return NextResponse.next();
  }

  const { pathname } = req.nextUrl;

  // Allow the NextAuth endpoints themselves (signin, signout, session, csrf,
  // providers, ...). Without this the login flow would deadlock.
  if (pathname.startsWith("/api/auth/")) {
    return NextResponse.next();
  }

  // Gate every other API route on a valid session cookie.
  if (pathname.startsWith("/api/")) {
    const token = await getToken({ req, secret: getAuthSecret() });
    if (!token) {
      // For API calls (fetch from the SPA), 401 JSON is the right signal —
      // the client can decide whether to surface a login prompt. Page-level
      // browser navigation isn't part of the matcher below, so there's no
      // need to redirect here. If/when a protected page is added, the
      // matcher can be expanded and a 307 → /?login=1 redirect issued.
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  }

  return NextResponse.next();
}

// Only run middleware against /api/* paths. Static assets, the root page,
// and Next internals are untouched — keeps the gate cheap and avoids
// interfering with hot-reload / image optimization.
export const config = {
  matcher: ["/api/:path*"],
};
