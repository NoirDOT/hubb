// ─────────────────────────────────────────────────────────────────────────────
// In-memory sliding-window rate limiter.
//
// Used by expensive POST API routes (crawls, LLM calls, backtests, full
// pipelines) to cap per-IP / per-key request rates. The Map stores an array
// of timestamps for each key; we keep only the timestamps within the last
// 60 seconds (the sliding window) and prune stale keys opportunistically to
// avoid memory leaks.
//
// This is intentionally process-local: in a single-process Next.js server
// (the current sandbox + most self-hosted deploys) it works as expected.
// In a multi-instance deploy you'd swap this for a Redis-backed limiter —
// the function signature is the same so route handlers don't change.
//
// Public API:
//   rateLimit(key, maxPerMinute) → { ok: boolean; retryAfterMs: number }
//
//   • ok=true     → request allowed; the timestamp has been recorded.
//   • ok=false    → request denied; retryAfterMs is how long the caller
//                   should wait before retrying (ms until the oldest
//                   in-window request falls out of the window).
//
// The key is whatever string the caller wants to bucket by — typically
// `post:<ip>` for per-IP POST limiting, or `admin:<sessionId>` for
// per-admin limiting. Keep the key prefix descriptive so different routes
// don't share buckets (e.g. `post:1.2.3.4` vs `crawl:1.2.3.4`).
// ─────────────────────────────────────────────────────────────────────────────

const WINDOW_MS = 60_000; // 1 minute sliding window

type Bucket = {
  // Sorted (ascending) timestamps of allowed requests within the window.
  hits: number[];
  // Last time we touched this bucket (ms since epoch). Used by the prune
  // pass to evict idle keys without iterating the whole Map on every call.
  lastTouched: number;
};

const buckets = new Map<string, Bucket>();

// Evict any bucket that hasn't been touched in the last `WINDOW_MS * 2`.
// We run this opportunistically — every Nth call — rather than on every
// call, to keep the hot path cheap. A simple counter suffices.
let pruneCounter = 0;
const PRUNE_EVERY = 64;

function pruneStale(now: number): void {
  const cutoff = now - WINDOW_MS * 2;
  for (const [k, b] of buckets) {
    if (b.lastTouched < cutoff) {
      buckets.delete(k);
    }
  }
}

/**
 * Sliding-window rate limit check. Records the request timestamp on success.
 *
 * @param key           Bucket key (e.g. `post:1.2.3.4`).
 * @param maxPerMinute  Max allowed requests within the 60s window.
 * @returns             `{ ok: true }` when allowed; `{ ok: false, retryAfterMs }`
 *                      when the limit has been hit. `retryAfterMs` is the
 *                      number of ms until the oldest in-window request would
 *                      fall out of the window (i.e. the soonest the caller
 *                      could retry with a chance of success).
 */
export function rateLimit(
  key: string,
  maxPerMinute: number
): { ok: boolean; retryAfterMs: number } {
  const now = Date.now();

  // Opportunistic pruning — keeps the Map from growing unboundedly under
  // churn (every unique IP that ever hits a route would otherwise stay
  // resident forever).
  if (++pruneCounter >= PRUNE_EVERY) {
    pruneCounter = 0;
    pruneStale(now);
  }

  const bucket = buckets.get(key);
  const windowStart = now - WINDOW_MS;

  // Trim any timestamps older than the window. (Array is kept sorted
  // ascending on insert, so we can slice from the front.)
  let hits: number[] = [];
  if (bucket) {
    const idx = bucket.hits.findIndex((t) => t > windowStart);
    hits = idx === -1 ? [] : bucket.hits.slice(idx);
  }

  if (hits.length >= maxPerMinute) {
    // Denied. The soonest the caller can succeed is one window-step after
    // the oldest currently-in-window hit falls out of the window.
    const oldest = hits[0];
    const retryAfterMs = Math.max(0, oldest + WINDOW_MS - now);
    // Update lastTouched so this key survives the prune pass even though
    // we didn't add a hit.
    if (bucket) bucket.lastTouched = now;
    return { ok: false, retryAfterMs: Math.max(retryAfterMs, 1) };
  }

  // Allowed — record this hit.
  hits.push(now);
  buckets.set(key, { hits, lastTouched: now });
  return { ok: true, retryAfterMs: 0 };
}

/**
 * Test/utility helper: clears all buckets. Only used by tests or by an
 * admin "reset rate limits" button if one ever exists. Not currently
 * wired to any endpoint.
 */
export function resetRateLimiter(): void {
  buckets.clear();
}
