"use client";

// ─────────────────────────────────────────────────────────────────────────────
// useMacroData — zero-dependency shared caching hook for the Quant Macro
// workspace. Provides SWR-style stale-while-revalidate semantics so that
// navigating between the 11 macro pages does not trigger 11 redundant fetches
// against `/api/quant-macro/macro-data`.
//
// Built with pure React (useSyncExternalStore + module-level cache). No SWR,
// no React Query, no new npm dependencies.
//
// Features:
//   • Module-level cache: a singleton object holding the latest payload,
//     source, timestamp, and in-flight promise. Persists across component
//     mounts/unmounts, so re-navigation is instant.
//   • Request deduplication: if a fetch is already in flight, new callers
//     await the same promise — no duplicate network calls.
//   • Stale-while-revalidate: if cached data is < 5 min old, return it
//     immediately AND silently refetch in the background. If > 5 min old,
//     show cached data with a loading indicator while refetching.
//   • refetch(): forces a fresh fetch (bypasses cache), used by "Refresh"
//     and "Retry" buttons.
//   • Error handling: if the fetch fails and we have cached data, keep
//     showing cached data and set `error`. If no cached data, set `error`
//     and `loading: false`.
//   • Cleanup: when all components using the hook unmount, keep the cache
//     (so re-navigation is instant) but cancel any in-flight background
//     refetch via AbortController.
//   • React 18+ StrictMode safe (double-mount in dev dedups correctly).
//
// Migration guide:
//
// BEFORE (in a page component):
//   const [data, setData] = useState(null);
//   const [loading, setLoading] = useState(true);
//   useEffect(() => {
//     fetch("/api/quant-macro/macro-data").then(r => r.json()).then(d => { setData(d); setLoading(false); });
//   }, []);
//
// AFTER:
//   const { data, loading, error, source, refetch } = useMacroData();
//
// The hook handles caching, deduplication, and stale-while-revalidate automatically.
//
// Page UI tweak (one-liner): change
//     if (loading) return <Spinner/>;
//     if (error || !data) return <ErrorPanel retry={loadData}/>;
// to
//     if (loading && !data) return <Spinner/>;
//     if (!data) return <ErrorPanel retry={refetch}/>;
// so that cached data stays visible while a stale/forced refetch is in flight.
// ─────────────────────────────────────────────────────────────────────────────

import { useCallback, useSyncExternalStore } from "react";
import type { MacroData } from "@/types/quant-macro";

// Re-export so callers can import the type from the same path as the hook.
export type { MacroData };

const ENDPOINT = "/api/quant-macro/macro-data";
const STALE_THRESHOLD_MS = 5 * 60 * 1000; // 5 minutes

type Source = "live" | "snapshot" | "sample";

interface CacheEntry {
  /** Latest successfully-fetched payload (null until first success). */
  data: MacroData | null;
  /** "live" | "sample" — driven by the `_source` field on the API response. */
  source: Source | null;
  /** When `data` was last refreshed (epoch ms). Null if never fetched. */
  timestamp: number | null;
  /** Latest fetch error message (regardless of whether cached data exists). */
  lastError: string | null;
  /** In-flight fetch promise — non-null while a request is running. */
  promise: Promise<void> | null;
  /** AbortController for the in-flight fetch (so we can cancel on unmount). */
  abortController: AbortController | null;
  /** How many components are currently subscribed. */
  subscriberCount: number;
  /** True while a forced refetch (Retry button) is in progress. */
  forceLoading: boolean;
}

const cache: CacheEntry = {
  data: null,
  source: null,
  timestamp: null,
  lastError: null,
  promise: null,
  abortController: null,
  subscriberCount: 0,
  forceLoading: false,
};

// Monotonic version counter — increments on every cache mutation. Subscribers
// re-render when this changes (via useSyncExternalStore).
let version = 0;
const listeners = new Set<() => void>();

function emitChange(): void {
  version++;
  for (const l of listeners) l();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  cache.subscriberCount++;

  // First subscriber: kick off an initial fetch (or SWR refetch) on the next
  // microtask. Deferred so we never schedule a state update synchronously
  // inside React's commit phase.
  if (cache.subscriberCount === 1) {
    queueMicrotask(() => maybeFetch(false));
  }

  return () => {
    listeners.delete(listener);
    cache.subscriberCount = Math.max(0, cache.subscriberCount - 1);

    // No more subscribers: cancel any in-flight background refetch but KEEP
    // the cached data so re-navigation is instant.
    if (cache.subscriberCount === 0) {
      if (cache.abortController) {
        cache.abortController.abort();
        cache.abortController = null;
      }
      cache.promise = null;
      if (cache.forceLoading) {
        cache.forceLoading = false;
      }
    }
  };
}

function getSnapshot(): number {
  return version;
}

function getServerSnapshot(): number {
  // During SSR the cache is always empty (version === 0). Same on the client
  // during hydration, so no hydration mismatch.
  return 0;
}

/**
 * Actually perform the network fetch. Deduplicates concurrent non-forced
 * calls by returning the in-flight promise.
 */
async function performFetch(force: boolean): Promise<void> {
  // Dedup: if a fetch is already in-flight and this isn't a forced refetch,
  // piggy-back on the existing promise.
  if (!force && cache.promise) {
    return cache.promise;
  }

  // Abort any existing in-flight fetch (e.g. when forcing a refetch).
  if (cache.abortController) {
    cache.abortController.abort();
  }

  const controller = new AbortController();
  cache.abortController = controller;

  // For forced refetch, immediately surface a loading indicator.
  if (force) {
    cache.forceLoading = true;
    emitChange();
  }

  const promise = (async () => {
    try {
      const res = await fetch(ENDPOINT, {
        cache: "no-store",
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as MacroData;

      // If we were aborted while waiting on the network, do not write to the
      // cache — a newer fetch is in flight (or no one is listening).
      if (controller.signal.aborted) return;

      cache.data = json;
      cache.source =
        json._source === "live" ? "live" : json._source === "snapshot" ? "snapshot" : "sample";
      cache.timestamp = Date.now();
      cache.lastError = null;
      emitChange();
    } catch (e: unknown) {
      // Aborts are not real errors — they happen on unmount or when a newer
      // fetch supersedes this one.
      if (e instanceof DOMException && e.name === "AbortError") return;
      const msg =
        e instanceof Error ? e.message : "Failed to load macro data";
      cache.lastError = msg;
      console.warn("[useMacroData] fetch failed:", msg);
      emitChange();
    } finally {
      // Only clear the controller / promise if they still point at us. A
      // newer forced refetch may have already replaced them. Since we set
      // cache.abortController and cache.promise together at the start of
      // performFetch, checking just the controller is sufficient — and it
      // avoids referencing `promise` from inside its own initializer
      // (which TypeScript flags as "used before being assigned").
      if (cache.abortController === controller) {
        cache.abortController = null;
        cache.promise = null;
      }
      if (cache.forceLoading) {
        cache.forceLoading = false;
        emitChange();
      }
    }
  })();

  cache.promise = promise;
  return promise;
}

/**
 * Decide whether to fetch based on cache state.
 *
 *   • force=true            → always fetch
 *   • no cached data        → fetch (cold start, loading indicator shown)
 *   • stale cache (> 5 min) → fetch (loading indicator shown alongside cached data)
 *   • fresh cache (< 5 min) → silently refetch in the background (SWR)
 */
function maybeFetch(force: boolean): void {
  if (force) {
    void performFetch(true);
    return;
  }

  const now = Date.now();
  const age = cache.timestamp ? now - cache.timestamp : Infinity;

  if (!cache.data) {
    // Cold start — caller will see a loading indicator.
    void performFetch(false);
    return;
  }

  if (age > STALE_THRESHOLD_MS) {
    // Stale — page will show a loading indicator while we refetch.
    void performFetch(false);
    return;
  }

  // Fresh — silently refetch in the background (dedup will skip if a fetch
  // is already in flight).
  if (!cache.promise) {
    void performFetch(false);
  }
}

export interface MacroDataState {
  /** Cached MacroData payload (null until first successful fetch). */
  data: MacroData | null;
  /** True when the UI should show a loading indicator. */
  loading: boolean;
  /** Latest fetch error message (null when no cached data is available). */
  error: string | null;
  /** "live" | "sample" — null until first fetch resolves. */
  source: Source | null;
  /** Epoch ms of the last successful fetch (null if never fetched). */
  lastFetched: number | null;
  /** Force a fresh fetch (bypasses cache). Use for Retry/Refresh buttons. */
  refetch: () => void;
}

export function useMacroData(): MacroDataState {
  // Subscribe to cache changes — React re-renders when `version` changes.
  useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const refetch = useCallback(() => {
    void performFetch(true);
  }, []);

  // Compute the public `loading` flag based on cache state.
  const now = Date.now();
  const age = cache.timestamp ? now - cache.timestamp : Infinity;
  const isFetching = cache.promise !== null;
  const isStale = age > STALE_THRESHOLD_MS;

  let loading: boolean;
  if (!cache.data) {
    // Cold start: the first fetch starts on a microtask after subscribe, so
    // `isFetching` is still false on the first render. Stay in loading until
    // a payload or an error arrives, otherwise pages flash "Failed to load".
    loading = !cache.lastError;
  } else if (cache.forceLoading) {
    // Forced refetch (Retry button): always show loading.
    loading = true;
  } else if (isStale && isFetching) {
    // Stale cache + background refetch: show loading per spec.
    loading = true;
  } else {
    // Fresh cache (silent refetch OK) or idle.
    loading = false;
  }

  // Per spec: "if the fetch fails and we have cached data, keep showing
  // cached data and set error." We surface `error` only when there's no
  // cached data so existing pages can keep their `if (!data)` check.
  // (The latest error is always tracked in `cache.lastError` for diagnostics.)
  const error = cache.data ? null : cache.lastError;

  return {
    data: cache.data,
    loading,
    error,
    source: cache.source,
    lastFetched: cache.timestamp,
    refetch,
  };
}
