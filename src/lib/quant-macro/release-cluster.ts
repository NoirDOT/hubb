// ─── Release cluster detector ──────────────────────────────────────────────
// Detects when many macro releases land in a short window (e.g., 48 hours).
// High density → higher uncertainty → reduce position size automatically.
//
// Input: array of { release_ts_utc: string, event_code: string, currency: string }.
// Output: cluster flag and recommended size multiplier.

export interface ReleaseEvent {
  release_ts_utc: string;
  event_code: string;
  currency: string;
}

export interface ClusterResult {
  has_cluster: boolean;
  cluster_window_minutes: number;
  events_in_cluster: number;
  recommended_size_multiplier: number; // 0.5–1.0
  note: string;
}

/** Check if a set of releases form a high‑density cluster within `windowMinutes`. */
export function detectReleaseCluster(
  events: ReleaseEvent[],
  windowMinutes = 48 * 60
): ClusterResult {
  if (events.length < 2) {
    return {
      has_cluster: false,
      cluster_window_minutes: 0,
      events_in_cluster: 0,
      recommended_size_multiplier: 1.0,
      note: "Fewer than 2 releases — no cluster risk.",
    };
  }

  // Sort by timestamp.
  const sorted = events
    .map((e) => ({
      ...e,
      ts: new Date(e.release_ts_utc).getTime(),
    }))
    .sort((a, b) => a.ts - b.ts);

  let bestWindow = 0;
  let bestCount = 0;
  let bestStart = 0;

  // Sliding‑window two‑pointer.
  let left = 0;
  for (let right = 0; right < sorted.length; right++) {
    while (sorted[right].ts - sorted[left].ts > windowMinutes) {
      left++;
    }
    const count = right - left + 1;
    if (count > bestCount) {
      bestCount = count;
      bestWindow = sorted[right].ts - sorted[left].ts;
      bestStart = left;
    }
  }

  const hasCluster = bestCount >= 3; // 3+ releases in 48h = high density
  const eventsInCluster = bestCount;
  const clusterWindowMinutes = Math.round(bestWindow / 60000);

  // Recommended size multiplier: 1.0 if no cluster, 0.7 if cluster, 0.5 if very dense.
  let multiplier = 1.0;
  if (hasCluster) {
    if (eventsInCluster >= 5) multiplier = 0.5;
    else if (eventsInCluster >= 3) multiplier = 0.7;
  }

  const note = hasCluster
    ? `${eventsInCluster} releases in ${clusterWindowMinutes} min → reduce size ×${multiplier}`
    : "No high‑density cluster detected.";

  return {
    has_cluster: hasCluster,
    cluster_window_minutes: clusterWindowMinutes,
    events_in_cluster: eventsInCluster,
    recommended_size_multiplier: multiplier,
    note,
  };
}