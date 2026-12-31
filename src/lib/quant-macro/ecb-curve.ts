// ─── ECB euro-area AAA spot curve (official ECB SDMX, free, no key) ──────────
//
// Dataset YC (euro area yield curves), series
// B.U2.EUR.4F.G_N_A.SV_C_YM.SR_<tenor>: AAA-rated central-government nominal
// spot rates. This is a government spot curve — a proxy for the €STR OIS
// path, not the OIS itself (labelled as such everywhere it is shown).
// Curve-implied change at tenor T ≈ spot(T) − spot(3M), in bp.

const ECB_BASE = "https://data-api.ecb.europa.eu/service/data/YC";
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export interface EcbCurveRead {
  asof: string | null;
  spotPct: { m3: number | null; m6: number | null; y1: number | null; y2: number | null; y5: number | null; y10: number | null };
  /** Spot(T) − spot(3M) in bp: curve-implied expected change proxy. */
  impliedChgBp: { m6: number | null; y1: number | null; y2: number | null };
  source: string;
}

interface EcbJsonData {
  dataSets?: Array<{ series?: Record<string, { observations?: Record<string, [number]> }> }>;
  structure?: {
    dimensions?: {
      time?: Array<{ values?: Array<{ id: string }> }>;
      observation?: Array<{ values?: Array<{ id: string }> }>;
    };
  };
}

/** Pure: latest observation from an ECB jsondata payload (single series). */
export function parseEcbLatest(payload: unknown): { date: string; value: number } | null {
  const d = payload as EcbJsonData;
  const series = d?.dataSets?.[0]?.series;
  // jsondata puts TIME_PERIOD under dimensions.observation (older fixtures used .time).
  const times = d?.structure?.dimensions?.observation?.[0]?.values ?? d?.structure?.dimensions?.time?.[0]?.values;
  if (!series || !times?.length) return null;
  const first = Object.values(series)[0];
  const obs = first?.observations;
  if (!obs) return null;
  const idxs = Object.keys(obs).map(Number).sort((a, b) => a - b);
  const last = idxs[idxs.length - 1];
  const val = obs[String(last)]?.[0];
  const date = times[last]?.id;
  return date && typeof val === "number" && Number.isFinite(val) ? { date, value: val } : null;
}

const TENORS = [
  { key: "m3", code: "SR_3M" },
  { key: "m6", code: "SR_6M" },
  { key: "y1", code: "SR_1Y" },
  { key: "y2", code: "SR_2Y" },
  { key: "y5", code: "SR_5Y" },
  { key: "y10", code: "SR_10Y" },
] as const;

let cache: { at: number; value: EcbCurveRead } | null = null;

async function fetchTenor(code: string): Promise<{ date: string; value: number } | null> {
  const url = `${ECB_BASE}/B.U2.EUR.4F.G_N_A.SV_C_YM.${code}?lastNObservations=1`;
  const res = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(30000),
    cache: "no-store",
  });
  if (!res.ok) return null;
  return parseEcbLatest(await res.json());
}

export async function getEcbCurve(): Promise<EcbCurveRead> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.value;
  const settled = await Promise.all(TENORS.map((t) => fetchTenor(t.code).catch(() => null)));
  const byKey = Object.fromEntries(TENORS.map((t, i) => [t.key, settled[i]])) as Record<string, { date: string; value: number } | null>;
  const spot = (k: string) => byKey[k]?.value ?? null;
  const base = spot("m3");
  const delta = (k: string): number | null => {
    const v = spot(k);
    return v != null && base != null ? Math.round((v - base) * 100) : null;
  };
  const read: EcbCurveRead = {
    asof: byKey.y2?.date ?? byKey.m3?.date ?? null,
    spotPct: { m3: spot("m3"), m6: spot("m6"), y1: spot("y1"), y2: spot("y2"), y5: spot("y5"), y10: spot("y10") },
    impliedChgBp: { m6: delta("m6"), y1: delta("y1"), y2: delta("y2") },
    source: "ECB euro-area AAA spot curve (official SDMX YC, govt-spot proxy for €STR OIS — not OIS itself)",
  };
  cache = { at: Date.now(), value: read };
  return read;
}
