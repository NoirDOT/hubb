import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";
import { isAuthEnabled, getAuthSecret } from "@/lib/auth-env";

/**
 * The API gate.
 *
 * Auth is ON when `ADMIN_PASSWORD_HASH` is set.
 *
 * Auth ON:
 *   - `/api/auth/*` always passes, or the login could not complete.
 *   - `/api/*` needs a session token. No token gives 401 JSON.
 *
 * Auth OFF (no hash set):
 *   - Reads pass. The app can still show the journal.
 *   - Writes to `/api/edgelog/*` and `/api/quant-macro/direction-state` are
 *     refused with 401 and a hint that names the env var. They are NOT allowed
 *     "because auth is off" — that was the hole that let anyone change the
 *     journal or the direction state.
 *
 * Three routes never need a login:
 *   - `/api/edgelog/telegram` — Telegram cannot sign in. It answers one chat
 *     only (the chat lock in the route), so a stranger cannot use it.
 *   - `/api/edgelog/trade-image` — it serves a picture by a long random id
 *     that only the journal prints.
 *   - `/api/market/quotes` — public prices only, no journal data. It must be
 *     public so the Vercel CDN can keep the answer. A 401 from this gate
 *     removes the cache header, and then every ticker poll runs a function.
 *
 * Cron routes (`/api/cron/*`) pass only with a valid `CRON_SECRET` bearer
 * token (Vercel Cron sends one; the route re-checks it). Without a
 * configured secret they stay behind the normal sign-in gate — previously
 * every cron was 401'd here when auth was on, secret or not.
 *
 * IMPORTANT: only import from `@/lib/auth-env` here (Edge-safe helpers). Do
 * NOT import from `@/lib/auth` — it pulls `openid-client` into the Edge
 * bundle and crashes Next.js 16 + Turbopack.
 */

const PUBLIC_PREFIXES = [
  "/api/edgelog/telegram",
  "/api/edgelog/trade-image",
  "/api/market/quotes",
  "/api/quant-macro/sector-rotation",
  "/api/quant-macro/sector-backtest",
  "/api/quant-macro/projections",
];

const LOCKED_HELP =
  "The journal is read-only. Set ADMIN_PASSWORD_HASH (and NEXTAUTH_SECRET) " +
  "on the host, redeploy, then sign in.";

const LOCKED_WRITE_PREFIXES = [
  "/api/edgelog/",
  "/api/quant-macro/direction-state",
];

function isPublic(pathname: string): boolean {
  return PUBLIC_PREFIXES.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`)
  );
}

function isLockedWrite(pathname: string): boolean {
  return LOCKED_WRITE_PREFIXES.some((p) =>
    p.endsWith("/")
      ? pathname.startsWith(p)
      : pathname === p || pathname.startsWith(`${p}/`)
  );
}

function lockedHelp(pathname: string): string {
  if (pathname.startsWith("/api/edgelog/")) return LOCKED_HELP;
  return (
    "The direction state is read-only. Set ADMIN_PASSWORD_HASH " +
    "(and NEXTAUTH_SECRET) on the host, redeploy, then sign in."
  );
}

function isRead(method: string): boolean {
  return method === "GET" || method === "HEAD" || method === "OPTIONS";
}

function hasValidCronSecret(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const auth = req.headers.get("authorization") || "";
  return auth.replace(/^Bearer\s+/i, "") === secret;
}

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;

  if (pathname.startsWith("/api/auth/")) {
    return NextResponse.next();
  }
  if (isPublic(pathname)) {
    return NextResponse.next();
  }
  if (pathname.startsWith("/api/cron/") && hasValidCronSecret(req)) {
    return NextResponse.next();
  }

  if (!isAuthEnabled()) {
    // No hash → the login cannot run. Reads stay up, writes stay shut.
    if (isLockedWrite(pathname) && !isRead(req.method)) {
      return NextResponse.json(
        { error: lockedHelp(pathname), code: "JOURNAL_LOCKED" },
        { status: 401 }
      );
    }
    return NextResponse.next();
  }

  if (pathname.startsWith("/api/")) {
    const token = await getToken({ req, secret: getAuthSecret() });
    if (!token) {
      return NextResponse.json(
        { error: "Sign in to change the journal.", code: "SIGN_IN_REQUIRED" },
        { status: 401 }
      );
    }
  }

  return NextResponse.next();
}

// Only run against /api/*. Static assets and pages are untouched.
export const config = {
  matcher: ["/api/:path*"],
};
