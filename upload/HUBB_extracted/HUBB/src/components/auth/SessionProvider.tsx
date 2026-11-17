"use client";

import { SessionProvider as NextAuthSessionProvider } from "next-auth/react";
import { Component, type ReactNode } from "react";

/**
 * Client-side wrapper around NextAuth v4's `<SessionProvider>`.
 *
 * Mounted once at the root layout so `useSession()` works anywhere in the
 * tree. Refetches the session periodically (NextAuth default) so a login /
 * sign-out in one tab propagates to others.
 *
 * Wrapped in an error boundary so a failed session fetch (e.g. server not
 * yet compiled, network blip) never crashes the entire page — children
 * render regardless and `useSession()` simply reports unauthenticated.
 */
class SessionErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    return this.props.children;
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  return (
    <SessionErrorBoundary>
      <NextAuthSessionProvider>{children}</NextAuthSessionProvider>
    </SessionErrorBoundary>
  );
}
