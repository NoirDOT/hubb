"use client";

// ─────────────────────────────────────────────────────────────────────────────
// useRealtimeProgress
//
// React hook that subscribes to events for the given clientId and returns
// the latest events array. Lives in a separate file from
// `realtime-client.ts` because Next.js 16 forbids importing files that use
// React hooks from server-side code (e.g. API route handlers). The pure
// helpers (getRealtimeSocket, emitProgress) live in realtime-client.ts and
// are safe for both server + client import.
//
// Usage:
//   const events = useRealtimeProgress(clientId, ["briefing:stage", ...]);
//
// Behavior:
//   • Lazily connects via getRealtimeSocket() on mount.
//   • Cleans up the event listeners (but NOT the socket itself) on unmount
//     — the socket is shared across components via the cache and is meant
//     to live for the tab's lifetime. useRealtimeClient() owns the
//     lifecycle and disconnects on unmount.
//   • Returns events as a flat array ordered by arrival time. Each entry
//     has { event, data, at } where `at` is epoch ms.
//   • If `eventFilter` is provided, only events whose name is in the
//     filter list are kept; otherwise all events are kept.
//   • Handles the late-joiner replay: when the socket (re)connects, the
//     server sends any buffered events via __realtime:replay-result, which
//     we merge into the events array (deduped by event+at).
// ─────────────────────────────────────────────────────────────────────────────

import { useEffect, useMemo, useState } from "react";
import {
  getRealtimeSocket,
  type RealtimeEvent,
} from "@/lib/quant-mind/realtime-client";

export type { RealtimeEvent };

export function useRealtimeProgress(
  clientId: string | null | undefined,
  eventFilter?: string[]
): RealtimeEvent[] {
  const [events, setEvents] = useState<RealtimeEvent[]>([]);

  // Derive the filter set via useMemo so we never read/write a ref during render.
  const filterSet = useMemo<Set<string> | null>(() => {
    return eventFilter ? new Set(eventFilter) : null;
  }, [eventFilter]);

  useEffect(() => {
    if (!clientId) return;
    const sock = getRealtimeSocket(clientId);

    // Capture the current filterSet at effect-setup time. If the filter
    // changes, this effect re-runs (filterSet is in the dep array below),
    // re-creating the handlers with the fresh value.
    const currentFilter = filterSet;

    const push = (event: string, data: unknown) => {
      if (currentFilter && !currentFilter.has(event)) return;
      setEvents((prev) => [
        ...prev,
        { event, data, at: Date.now() },
      ]);
    };

    // Catch-all listener: socket.io-client supports a `*` wildcard via
    // onAny, which fires for every incoming event. We use this so a single
    // subscription handles all event names, then filter via `currentFilter`.
    const onAnyHandler = (event: string, ...args: unknown[]) => {
      // socket.io passes the event name as the first arg to onAny; the
      // event's data is the remaining args. If the emitter called
      // `io.to(room).emit(event, data)` with a single data arg, args[0]
      // is the data. If they emitted with no data, args is empty.
      const data = args.length === 1 ? args[0] : args.length > 1 ? args : null;
      push(event, data);
    };

    // Also handle the replay-result meta-event: when the server sends
    // buffered events for late-joiners, prepend them to the events array
    // (deduped by event+at signature since the server's `at` is the
    // original emit time, not the replay time).
    const replayHandler = (payload: {
      clientId: string;
      events: Array<{ event: string; data: unknown; at: number }>;
    }) => {
      if (!payload || payload.clientId !== clientId) return;
      const filtered = currentFilter
        ? payload.events.filter((e) => currentFilter.has(e.event))
        : payload.events;
      if (filtered.length === 0) return;
      setEvents((prev) => {
        // Merge: avoid duplicates by checking both event name + server at.
        const seen = new Set(prev.map((e) => `${e.event}@${e.at}`));
        const merged = [...prev];
        for (const e of filtered) {
          const key = `${e.event}@${e.at}`;
          if (!seen.has(key)) {
            seen.add(key);
            merged.push({ event: e.event, data: e.data, at: e.at });
          }
        }
        // Re-sort by at asc to keep arrival order stable.
        merged.sort((a, b) => a.at - b.at);
        return merged;
      });
    };

    sock.onAny(onAnyHandler);
    sock.on("__realtime:replay-result", replayHandler);

    return () => {
      sock.offAny(onAnyHandler);
      sock.off("__realtime:replay-result", replayHandler);
    };
  }, [clientId, filterSet]);

  return events;
}
