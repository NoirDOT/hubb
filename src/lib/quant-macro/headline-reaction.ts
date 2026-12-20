// ─── Phase 3: headline reaction log ──────────────────────────────────────────
//
// Price at +15m / +1h / +4h after each tagged headline, measured from the last
// close at or before the time we first saw it. This tells us which kinds of
// headline move which instruments. Stored in QmHeadline.reactionJson.

import { db } from "@/lib/db";
import { getPriceBars, type Bar } from "./price-bars";

export interface HeadlineReaction {
  symbol: string;
  base: number | null;
  pct15m: number | null;
  pct1h: number | null;
  pct4h: number | null;
}

const ASSET_SYMBOL: Record<string, string> = {
  USD: "DX-Y.NYB",
  EUR: "EURUSD=X",
  GBP: "GBPUSD=X",
  AUD: "AUDCHF=X",
  JPY: "^N225",
  OIL: "CL=F",
  GOLD: "GC=F",
  CHF: "AUDCHF=X",
  CAD: "CL=F",
  NZD: "AUDCHF=X",
  CNY: "AUDCHF=X",
};

export function defaultSymbolForAssets(assets: string[]): string {
  for (const a of assets) {
    const s = ASSET_SYMBOL[a];
    if (s) return s;
  }
  return "DX-Y.NYB";
}

/** Pure: measure returns from the last bar at or before `seenMs`. */
export function measureHeadlineReaction(
  bars: Bar[],
  seenMs: number,
  symbol: string
): HeadlineReaction {
  let base: number | null = null;
  for (const b of bars) {
    if (b.tsUtc <= seenMs) base = b.close;
    else break;
  }
  const closeAt = (ms: number): number | null => {
    let c: number | null = null;
    for (const b of bars) {
      if (b.tsUtc <= ms) c = b.close;
      else break;
    }
    return c;
  };
  const pct = (ms: number): number | null => {
    if (base == null || base <= 0) return null;
    const c = closeAt(ms);
    return c == null ? null : Math.round((c / base - 1) * 10000) / 100;
  };
  return {
    symbol,
    base,
    pct15m: pct(seenMs + 15 * 60000),
    pct1h: pct(seenMs + 60 * 60000),
    pct4h: pct(seenMs + 240 * 60000),
  };
}

/** Score stored headlines that are at least 4 hours old and have no reaction yet. */
export async function scoreRecentHeadlines(limit = 40): Promise<{ scored: number; skipped: number }> {
  let scored = 0;
  let skipped = 0;
  try {
    const rows = await db.qmHeadline.findMany({
      where: {
        reactionJson: null,
        firstSeenAt: { lte: new Date(Date.now() - 4 * 3600 * 1000) },
      },
      orderBy: { firstSeenAt: "desc" },
      take: limit,
    });

    for (const h of rows) {
      let assets: string[] = [];
      try {
        const tags = h.tagsJson ? JSON.parse(h.tagsJson) : null;
        assets = Array.isArray(tags?.assets) ? tags.assets : [];
      } catch {
        /* ignore */
      }
      const symbol = defaultSymbolForAssets(assets);
      const from = new Date(h.firstSeenAt.getTime() - 6 * 3600 * 1000);
      const to = new Date(h.firstSeenAt.getTime() + 5 * 3600 * 1000);
      const bars = await getPriceBars(symbol, "15m", from, to, 800);
      if (bars.length === 0) {
        skipped++;
        continue;
      }
      const reaction = measureHeadlineReaction(bars, h.firstSeenAt.getTime(), symbol);
      if (reaction.base == null) {
        skipped++;
        continue;
      }
      try {
        await db.qmHeadline.update({
          where: { id: h.id },
          data: { reactionJson: JSON.stringify(reaction) },
        });
        scored++;
      } catch {
        skipped++;
      }
    }
  } catch (e: unknown) {
    console.warn(
      `  [HEADLINE-REACTION] failed: ${e instanceof Error ? e.message : String(e)}`
    );
  }
  return { scored, skipped };
}
