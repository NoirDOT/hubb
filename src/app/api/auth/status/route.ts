import { NextResponse } from "next/server";
import { isAuthEnabled } from "@/lib/auth";

/**
 * Tiny endpoint the client polls once on mount to learn whether the auth
 * layer is active. Used by useAuth() to surface a "disabled" status when
 * ADMIN_PASSWORD_HASH is unset (so the AppShell hides the login UI).
 *
 * Always public — the middleware explicitly exempts /api/auth/* from
 * session gating.
 */
export async function GET() {
  return NextResponse.json({ enabled: isAuthEnabled() });
}
