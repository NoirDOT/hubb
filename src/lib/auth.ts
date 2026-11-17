import type { NextAuthOptions } from "next-auth";
import { getServerSession } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import {
  isAuthEnabled,
  getAdminUsername,
  getAdminPasswordHash,
  getAuthSecret,
} from "@/lib/auth-env";

/**
 * Opt-in single-admin auth layer.
 *
 * Auth is DISABLED by default. It activates the moment the
 * `ADMIN_PASSWORD_HASH` env var is set (a bcrypt-style hash of the admin
 * password). Until then, every route remains open and the current "no auth"
 * behaviour of the sandbox is preserved.
 *
 * Optional env vars:
 *   ADMIN_PASSWORD_HASH  bcrypt hash of the admin password (REQUIRED to enable)
 *   ADMIN_USERNAME       username to match against (default "admin")
 *   NEXTAUTH_SECRET      JWT secret. Falls back to ADMIN_PASSWORD_HASH, then
 *                        to a dev-only constant (NOT for production).
 *
 * The Edge-safe env helpers (`isAuthEnabled`, `getAuthSecret`, ...) live in
 * `./auth-env.ts` so the middleware can import them without dragging the
 * full `next-auth` package into the Edge bundle. They're re-exported here
 * for convenience so Node-runtime consumers can import everything from one
 * place.
 */

export { isAuthEnabled, getAdminUsername, getAdminPasswordHash, getAuthSecret };

/**
 * Augment the NextAuth types so the `role` claim flows through the JWT and
 * session objects with proper typing.
 */
declare module "next-auth" {
  interface User {
    id?: string;
    role?: string;
  }
  interface Session {
    user: {
      name?: string | null;
      email?: string | null;
      image?: string | null;
      id?: string;
      role?: string;
    };
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    id?: string;
    role?: string;
  }
}

export const authOptions: NextAuthOptions = {
  session: { strategy: "jwt" },
  secret: getAuthSecret(),
  providers: [
    CredentialsProvider({
      name: "Admin Credentials",
      credentials: {
        username: {
          label: "Username",
          type: "text",
          placeholder: "admin",
        },
        password: {
          label: "Password",
          type: "password",
        },
      },
      async authorize(credentials) {
        // If the env var isn't set, auth is disabled — refuse all logins.
        if (!isAuthEnabled()) return null;
        if (!credentials) return null;

        const { username, password } = credentials as {
          username?: string;
          password?: string;
        };
        if (!username || !password) return null;
        if (username !== getAdminUsername()) return null;

        const hash = getAdminPasswordHash();
        try {
          const ok = await bcrypt.compare(password, hash);
          if (!ok) return null;
        } catch {
          // Malformed hash or bcrypt failure — treat as auth failure.
          return null;
        }

        return { id: "admin", name: "Admin", role: "admin" };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id = user.id;
        token.role = user.role;
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        session.user.id = token.id;
        session.user.role = token.role;
      }
      return session;
    },
  },
  pages: {
    // We don't have a dedicated sign-in page; the LoginDialog mounted in
    // AppShell handles credential entry. This keeps NextAuth from trying
    // to render its own /api/auth/signin page on unauthorized access.
    signIn: "/",
  },
};

/**
 * Error thrown by requireAdmin() when the caller is unauthenticated and
 * the auth layer is enabled. Carries a 401-shaped status code so route
 * handlers can catch it uniformly.
 */
export class UnauthorizedError extends Error {
  readonly statusCode: number;
  constructor(message = "Authentication required") {
    super(message);
    this.name = "UnauthorizedError";
    this.statusCode = 401;
  }
}

/**
 * Server-side gate for API route handlers.
 *
 * - If auth is disabled (no ADMIN_PASSWORD_HASH env var) → returns void
 *   immediately. The route proceeds as before.
 * - If auth is enabled and the request has a valid admin session → returns
 *   void.
 * - If auth is enabled but no session → throws UnauthorizedError.
 *
 * Usage in a Route Handler:
 *
 *     import { requireAdmin } from "@/lib/auth";
 *     export async function POST(req: Request) {
 *       try {
 *         await requireAdmin();
 *       } catch (e) {
 *         if (e instanceof UnauthorizedError) {
 *           return NextResponse.json({ error: e.message }, { status: e.statusCode });
 *         }
 *         throw e;
 *       }
 *       // ... route logic ...
 *     }
 */
export async function requireAdmin(): Promise<void> {
  if (!isAuthEnabled()) return;
  const session = await getServerSession(authOptions);
  if (!session) {
    throw new UnauthorizedError("Authentication required");
  }
}

/**
 * Returns the active admin session, or null when auth is disabled or no
 * session is present. Useful for routes that want to *optionally* surface
 * admin context (e.g. logging) without hard-gating.
 */
export async function getAdminSession() {
  if (!isAuthEnabled()) return null;
  return getServerSession(authOptions);
}
