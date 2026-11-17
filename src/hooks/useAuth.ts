"use client";

import { useCallback, useEffect, useState } from "react";
import {
  useSession,
  signOut as nextAuthSignOut,
} from "next-auth/react";

/**
 * Window event used to open the LoginDialog from anywhere in the tree
 * without needing a context provider or shared store. AppShell listens
 * for this event and toggles its local `<LoginDialog open=... />` state.
 */
const LOGIN_EVENT = "quant-hub:open-login";

export interface AuthUser {
  name: string;
  role: string;
}

export type AuthStatus =
  | "loading"
  | "authenticated"
  | "unauthenticated"
  | "disabled";

export interface UseAuthResult {
  status: AuthStatus;
  user: AuthUser | null;
  openLogin: () => void;
  signOut: () => void;
  isEnabled: boolean;
}

/**
 * Single-admin auth client hook.
 *
 * Wraps `useSession()` and layers on a "disabled" mode so the UI can hide
 * the login affordance entirely when `ADMIN_PASSWORD_HASH` is not set
 * (the default sandbox state).
 *
 * - `isEnabled` is fetched once on mount from `/api/auth/status` (a tiny
 *   public endpoint that just returns `{ enabled: boolean }`).
 * - `status` is "loading" until that fetch resolves; "disabled" when auth
 *   is off; otherwise mirrors `useSession()`'s status.
 * - `openLogin()` dispatches a window event that AppShell listens for and
 *   uses to open the `<LoginDialog>`. Any component can call this — the
 *   dialog state lives in AppShell.
 * - `signOut()` calls NextAuth's `signOut({ redirect: false })`; the caller
 *   can refresh the page afterwards if needed.
 */
export function useAuth(): UseAuthResult {
  const { data: session, status: sessionStatus } = useSession();
  const [isEnabled, setIsEnabled] = useState<boolean | null>(null);

  // Fetch the enabled flag once on mount.
  useEffect(() => {
    let cancelled = false;
    fetch("/api/auth/status")
      .then((r) => r.json())
      .then((d: { enabled?: boolean }) => {
        if (!cancelled) setIsEnabled(Boolean(d.enabled));
      })
      .catch(() => {
        // Fail closed: if the status endpoint is unreachable, treat auth
        // as disabled so we don't permanently block the UI with a spinner.
        if (!cancelled) setIsEnabled(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const openLogin = useCallback(() => {
    if (typeof window === "undefined") return;
    window.dispatchEvent(new CustomEvent(LOGIN_EVENT));
  }, []);

  const signOut = useCallback(() => {
    nextAuthSignOut({ callbackUrl: "/", redirect: false });
  }, []);

  let status: AuthStatus;
  if (isEnabled === null) {
    status = "loading";
  } else if (!isEnabled) {
    status = "disabled";
  } else {
    status = sessionStatus;
  }

  const user: AuthUser | null = session?.user
    ? {
        name: session.user.name ?? "Admin",
        role: session.user.role ?? "admin",
      }
    : null;

  return {
    status,
    user,
    openLogin,
    signOut,
    isEnabled: isEnabled === true,
  };
}
