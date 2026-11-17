"use client";

// ─────────────────────────────────────────────────────────────────────────────
// useRealtimeClient
//
// One hook per browser tab. Generates a per-tab clientId (uuid v4) stored in
// sessionStorage so a refresh reuses the same id (and the server's per-room
// event ring buffer survives across reloads). Returns the clientId, the
// socket.io client (connected via the gateway to port 3030), and an
// `isConnected` flag for status UI.
//
// Usage:
//   const { clientId, isConnected } = useRealtimeClient();
//   // pass clientId to the API route via the `x-qm-client-id` header so
//   // the server knows which room to broadcast progress events to.
//   // then elsewhere:
//   const events = useRealtimeProgress(clientId, ["briefing:stage", ...]);
//
// Lifecycle:
//   • First mount: generates clientId (or loads from sessionStorage), then
//     calls getRealtimeSocket(clientId) which lazily connects.
//   • Unmount: disconnects the socket AND removes it from the cache so a
//     subsequent mount gets a fresh socket (the prior one was forcibly
//     closed). This is the only place we tear down the socket —
//     useRealtimeProgress only adds/removes its own listeners.
// ─────────────────────────────────────────────────────────────────────────────

import { useEffect, useState } from "react";
import { v4 as uuidv4 } from "uuid";
import {
  getRealtimeSocket,
  disposeRealtimeSocket,
} from "@/lib/quant-mind/realtime-client";
import type { Socket } from "socket.io-client";

const STORAGE_KEY = "qm-realtime-client-id";

function loadOrCreateClientId(): string {
  // sessionStorage is per-tab — multiple tabs each get their own clientId,
  // so each tab's progress events are isolated to its own socket.io room.
  // A tab refresh reuses the same id (so the server-side ring buffer can
  // replay any events that fired during the reload).
  try {
    const existing = sessionStorage.getItem(STORAGE_KEY);
    if (existing && existing.length >= 8) return existing;
    const fresh = uuidv4();
    sessionStorage.setItem(STORAGE_KEY, fresh);
    return fresh;
  } catch {
    // sessionStorage can throw in private browsing modes / sandboxed
    // iframes — fall back to an in-memory id.
    return uuidv4();
  }
}

export interface UseRealtimeClientResult {
  clientId: string | null;
  socket: Socket | null;
  isConnected: boolean;
}

export function useRealtimeClient(): UseRealtimeClientResult {
  const [clientId, setClientId] = useState<string | null>(null);
  const [socket, setSocket] = useState<Socket | null>(null);
  const [isConnected, setIsConnected] = useState(false);

  // Generate / load the clientId once on mount. We do this in an effect
  // rather than in useState's initializer so SSR doesn't try to touch
  // sessionStorage (which only exists in the browser).
   
  useEffect(() => {
    const id = loadOrCreateClientId();
    setClientId(id);
    const sock = getRealtimeSocket(id);
    setSocket(sock);

    const onConnect = () => setIsConnected(true);
    const onDisconnect = () => setIsConnected(false);
    sock.on("connect", onConnect);
    sock.on("disconnect", onDisconnect);

    // If the socket is already connected (e.g. cached from a prior mount),
    // sync the initial state immediately.
    if (sock.connected) setIsConnected(true);

    return () => {
      sock.off("connect", onConnect);
      sock.off("disconnect", onDisconnect);
      // Tear down the cached socket on unmount so a subsequent mount
      // (e.g. navigating away and back) gets a fresh connection.
      disposeRealtimeSocket(id);
      setSocket(null);
      setIsConnected(false);
    };
  }, []);
   

  return { clientId, socket, isConnected };
}
