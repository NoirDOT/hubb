// ─── UK GDP nowcast (UCL MacroMonitor, free public JSON) ─────────────────────
//
// MacroMonitor (UCL Economics) publishes a weekly UK GDP nowcast from a
// dynamic-factor model, as static JSON under /data/nowcast/. latest_index.json
// names the default quarter; latest_<quarter>.json carries the estimate,
// confidence bands and vintage date. Numbers arrive as strings — parsed
// defensively, nulls stay null. Updated weekly (Mondays); cached in-memory.

const BASE = "https://www.macromonitor.org/data/nowcast";
const CACHE_TTL_MS = 12 * 60 * 60 * 1000;

export interface UkNowcast {
  quarter: string;
  /** Quarter-on-quarter GDP growth estimate, percent. */
  estimatePct: number;
  /** 90% confidence band [low, high] in percent, when published. */
  band90: [number, number] | null;
  vintageDate: string | null;
}

function num(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

/** Pure parser for latest_<quarter>.json payloads. */
export function parseUkNowcast(payload: unknown): UkNowcast | null {
  if (!payload || typeof payload !== "object") return null;
  const root = payload as Record<string, unknown>;
  const nowcast = (root.nowcast ?? root) as Record<string, unknown>;
  const quarter = typeof nowcast.quarter === "string" ? nowcast.quarter : null;
  const estimate = num(nowcast.estimate);
  if (!quarter || estimate == null) return null;
  const conf = (nowcast.confidence ?? {}) as Record<string, unknown>;
  const b90 = Array.isArray(conf.level90) ? conf.level90 : null;
  const lo = b90 ? num(b90[0]) : null;
  const hi = b90 ? num(b90[1]) : null;
  const vintage =
    typeof root.vintageDate === "string" ? root.vintageDate : typeof root.vintageDateFormatted === "string" ? root.vintageDateFormatted : null;
  return {
    quarter,
    estimatePct: estimate,
    band90: lo != null && hi != null ? [lo, hi] : null,
    vintageDate: vintage,
  };
}

let cache: { at: number; value: UkNowcast | null } | null = null;

async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url, { signal: AbortSignal.timeout(20000), cache: "no-store" });
  if (!res.ok) throw new Error(`MacroMonitor ${res.status} for ${url}`);
  return res.json();
}

export async function getUkNowcast(): Promise<UkNowcast | null> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.value;
  let value: UkNowcast | null = null;
  try {
    const index = (await fetchJson(`${BASE}/latest_index.json`)) as Record<string, unknown>;
    const quarter = typeof index.defaultQuarter === "string" ? index.defaultQuarter : null;
    if (quarter) {
      const payload = await fetchJson(`${BASE}/latest_${quarter.replace(" ", "_")}.json`);
      value = parseUkNowcast(payload);
    }
  } catch (e: unknown) {
    console.warn(`  [UK-NOWCAST] fetch failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  cache = { at: Date.now(), value };
  return value;
}
