// ─────────────────────────────────────────────────────────────────────────────
// realtime-client.ts
//
// Realtime progress helpers for the realtime-svc mini-service (port 3030).
//
// This file is server-safe — it contains NO React imports, so it can be
// imported from both API route handlers (server) and client components
// (browser). The React hook `useRealtimeProgress` lives in a separate
// file (`src/hooks/useRealtimeProgress.ts`) because Next.js 16 forbids
// importing files that use React hooks from server-side code.
//
// Three exports:
//   1. getRealtimeSocket(clientId) — memoized socket.io client per clientId.
//      Browser-side only (socket.io-client expects a browser environment).
//   2. disposeRealtimeSocket(clientId) — tear down a cached socket.
//   3. emitProgress(clientId, event, data) — server-side helper used by
//      Next.js API routes to broadcast a progress event. POSTs to the
//      realtime-svc on port 3030 with the internal token header. NEVER
//      throws — wraps in try/catch so a broken realtime service can't
//      break the underlying feature.
//
// Gateway rule: every socket.io connection is RELATIVE —
//   io("/?XTransformPort=3030", { query: { clientId } })
// Caddy reads the XTransformPort query param and reverse-proxies to
// localhost:3030. NEVER use `io("http://localhost:3030")` — that bypasses
// the gateway and breaks in the sandbox preview.
// ─────────────────────────────────────────────────────────────────────────────

import { io, type Socket } from "socket.io-client";

// ── Constants ────────────────────────────────────────────────────────────────

const REALTIME_PORT = 3030;

/**
 * Internal token used to auth POST /emit calls.
 *
 * Server-side only — read from process.env so the Next.js server and the
 * realtime-svc mini-service share the same secret. Defaults to the dev
 * sentinel to match the service's default.
 */
const INTERNAL_TOKEN =
  (typeof process !== "undefined" &&
    (process as any).env?.REALTIME_INTERNAL_TOKEN) ||
  "dev-token-change-me";

// ── Shared types ─────────────────────────────────────────────────────────────

export interface RealtimeEvent {
  event: string;
  data: unknown;
  at: number; // epoch ms, client-side
}

export interface EmitProgressPayload {
  clientId: string;
  event: string;
  data?: unknown;
}

// ── 1. getRealtimeSocket(clientId) ──────────────────────────────────────────
//
// Returns a memoized socket.io client for the given clientId. The first call
// for a given clientId constructs + connects; subsequent calls return the
// same instance. The socket auto-reconnects (socket.io-client default) so a
// transient network blip won't lose events permanently — and the
// realtime-svc keeps a per-room ring buffer of the last 32 events so a
// late-reconnecting client can request a replay via `__realtime:replay`.
//
// Browser-side only — socket.io-client needs a DOM. Calling this from
// server-side code would throw at the io() call.

const socketCache = new Map<string, Socket>();

export function getRealtimeSocket(clientId: string): Socket {
  if (!clientId) {
    throw new Error("getRealtimeSocket: clientId is required");
  }
  const existing = socketCache.get(clientId);
  if (existing) return existing;

  // CRITICAL: connect via the gateway. The URL is RELATIVE so the browser
  // sends the request to its own origin; the `XTransformPort=3030` query
  // tells Caddy to reverse-proxy to localhost:3030.
  //
  // clientId is passed IN THE URL QUERY STRING (not via the `query`
  // option). socket.io-client v4 has a quirk: if the URL already contains
  // a query string (`?XTransformPort=3030`), the `query` option is NOT
  // merged into the handshake query — it gets dropped. Inlining the
  // clientId into the URL is the only reliable way to make it appear in
  // `socket.handshake.query.clientId` on the server side.
  //
  // encodeURIComponent keeps the clientId (a uuid v4, which is already
  // URL-safe) intact — but it's defensive in case a future caller passes
  // a non-uuid string.
  const url =
    "/?XTransformPort=" + REALTIME_PORT + "&clientId=" + encodeURIComponent(clientId);
  const sock = io(url, {
    transports: ["websocket", "polling"],
    reconnection: true,
    reconnectionAttempts: 10,
    reconnectionDelay: 800,
    reconnectionDelayMax: 4000,
    timeout: 10000,
    forceNew: false,
  });

  // On connect, ask the server for any buffered events we may have missed
  // while disconnected / before we joined. Best-effort — if the buffer is
  // empty (server just started, no events yet for this room), the result is
  // an empty array.
  sock.on("connect", () => {
    sock.emit("__realtime:replay", clientId);
  });

  socketCache.set(clientId, sock);
  return sock;
}

/**
 * Force-disconnect + drop a cached socket. Useful for tests and for the
 * rare case where a tab wants to "re-join" with a fresh clientId.
 */
export function disposeRealtimeSocket(clientId: string) {
  const sock = socketCache.get(clientId);
  if (sock) {
    sock.disconnect();
    socketCache.delete(clientId);
  }
}

// ── 2. emitProgress (server-side helper) ────────────────────────────────────
//
// Used by Next.js API routes (server-side only) to broadcast a progress
// event to the room matching `clientId`. NEVER throws — wraps in try/catch
// so a broken realtime service can't break the underlying feature
// (e.g. the AI briefing pipeline must still complete even if the progress
// broadcaster is down).
//
// Implementation: server-to-server direct HTTP POST to
// `http://localhost:3030/emit`. We use an absolute localhost URL (NOT a
// relative path) because server-side fetch in Next.js needs an absolute
// URL — there is no "current origin" on the server. The Caddy gateway is
// for browser requests only; server-to-server calls bypass it.

export async function emitProgress(
  clientId: string,
  event: string,
  data?: unknown
): Promise<void> {
  if (!clientId || !event) return;
  try {
    const res = await fetch(`http://localhost:${REALTIME_PORT}/emit`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-internal-token": INTERNAL_TOKEN,
      },
      body: JSON.stringify({
        clientId,
        event,
        data: data ?? null,
      } satisfies EmitProgressPayload),
      // Don't let a hung realtime service block the API route for long.
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) {
      // Log but do not throw — realtime is best-effort.
      if (process.env.NODE_ENV !== "production") {
        console.warn(
          `[realtime] emitProgress ${event} -> ${clientId} non-OK: HTTP ${res.status}`
        );
      }
    }
  } catch (e: unknown) {
    // Best-effort: never break the caller.
    if (process.env.NODE_ENV !== "production") {
      console.warn(
        `[realtime] emitProgress ${event} -> ${clientId} failed:`,
        e instanceof Error ? e.message : String(e)
      );
    }
  }
}
